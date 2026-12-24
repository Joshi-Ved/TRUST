import { BrowserProvider, Contract, JsonRpcProvider, JsonRpcSigner, Signer, Wallet, encodeBytes32String, isHexString, parseUnits } from "ethers";
import { api } from "./api";
import { ERC20_ABI, TRUST_ESCROW_ABI } from "./contracts";
import deployment from "./deployment.json";
import type { Order } from "./icp-agent";

export type AnySigner = JsonRpcSigner | Wallet | Signer;

/** One version of the escrow contract and the addresses it was set up with. */
export interface Deployment {
  version: number;
  escrow: string;
  usdc: string;
  icpSigner: string;
  arbiter: string;
  deploymentBlock?: number;
}

/** The chain, and the contract that new orders are made with. */
export const CHAIN = deployment as Deployment & { network: string; chainId: number; deployer: string; previous?: Deployment[] };

/** Every contract that orders may belong to, the current one first. */
export const DEPLOYMENTS: Deployment[] = [CHAIN, ...(CHAIN.previous ?? [])];

/**
 * The contract an order was made with. An agreement keeps its contract until it is paid or refunded; a newer version only
 * ever applies to new agreements.
 */
export function deploymentOf(order: Pick<Order, "escrow">): Deployment {
  const found = order.escrow ? DEPLOYMENTS.find((d) => d.escrow.toLowerCase() === order.escrow!.toLowerCase()) : CHAIN;
  if (!found) throw new Error(`This order belongs to the contract ${order.escrow}, which this app no longer knows.`);
  return found;
}

export const IS_LOCAL_CHAIN = CHAIN.chainId === 31337;

const CHAIN_PARAMS: Record<number, { chainName: string; rpcUrls: string[]; nativeCurrency: { name: string; symbol: string; decimals: number } }> = {
  31337: { chainName: "Hardhat Local", rpcUrls: ["http://127.0.0.1:8545"], nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 } },
  11155111: { chainName: "Sepolia", rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"], nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 } },
};

/** Public endpoint of the configured chain: what MetaMask is given, and the server's default. */
export const PUBLIC_RPC_URL = CHAIN_PARAMS[CHAIN.chainId]?.rpcUrls[0] ?? "http://127.0.0.1:8545";

/** ethers repeats answers for 250 ms by default, so a deposit right after an approval would reuse its nonce and fail. */
export const PROVIDER_OPTIONS = { staticNetwork: true, cacheTimeout: -1 };

let reader: JsonRpcProvider | null = null;
/** Browser access to the chain, through this site's own /api/rpc so no cross-origin request is needed. */
export const browserProvider = () =>
  (reader ??= new JsonRpcProvider(`${window.location.origin}/api/rpc`, CHAIN.chainId, PROVIDER_OPTIONS));

export const EXPLORER_URL = CHAIN.chainId === 11155111 ? "https://sepolia.etherscan.io" : null;

export const ONE_DAY = 86_400;
/** TrustEscrow.CLAIM_GRACE: days after the delivery deadline in which only the creator can act. */
export const CLAIM_GRACE_DAYS = 3;
/** TrustEscrow.ARBITRATION_PERIOD: days the arbiter has to decide. */
export const ARBITRATION_DAYS = 14;

/** Matches the ICP canister's right-padded utf8 -> bytes32 conversion (max 31 chars). */
export const toOrderIdBytes32 = (orderId: string) => encodeBytes32String(orderId);

// EIP-6963: wallets announce themselves so we can pick MetaMask even when another
// extension (Phantom, Coinbase, Brave...) has hijacked window.ethereum.
const announced: any[] = [];
if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (e: any) => {
    if (e?.detail?.provider && !announced.some((d) => d.info?.uuid === e.detail.info?.uuid)) announced.push(e.detail);
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

/** The browser wallet to use, MetaMask first. Throws, with a message for the user, if there is none. */
export function getEthereum(): any {
  if (typeof window === "undefined") throw new Error("Wallet is only available in the browser");
  const metamask = announced.find((d) => d.info?.rdns === "io.metamask");
  if (metamask) return metamask.provider;
  const eth = (window as any).ethereum;
  const legacy = eth?.providers?.find((p: any) => p.isMetaMask);
  if (legacy) return legacy;
  if (eth) return eth;
  if (announced[0]) return announced[0].provider;
  throw new Error("No wallet found. Install the MetaMask extension and reload the page.");
}

const hexChainId = "0x" + CHAIN.chainId.toString(16);

async function localNodeReachable(): Promise<boolean> {
  try {
    await browserProvider().getBlockNumber();
    return true;
  } catch {
    return false;
  }
}

/** Moves the wallet to the app's network, adding the network first if the wallet does not know it. */
export async function ensureChain(eth: any) {
  if ((await eth.request({ method: "eth_chainId" })) === hexChainId) return;
  if (IS_LOCAL_CHAIN && !(await localNodeReachable())) {
    throw new Error("The local blockchain is not running. Start it with `npm run dev:chain`, then try again.");
  }
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexChainId }] });
  } catch (err: any) {
    if (err?.code !== 4902 && err?.data?.originalError?.code !== 4902) throw err;
    const p = CHAIN_PARAMS[CHAIN.chainId];
    if (!p) throw new Error(`Unknown chain ${CHAIN.chainId}`);
    await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hexChainId, ...p }] });
  }
}

/** Asks the person to connect a wallet and returns its signer on the app's network. */
export async function connectWallet(): Promise<JsonRpcSigner> {
  const eth = getEthereum();
  await eth.request({ method: "eth_requestAccounts" });
  await ensureChain(eth);
  return new BrowserProvider(eth).getSigner();
}

/** Reconnects without a popup if the site is still authorised in the wallet, whichever network it is on. */
export async function restoreWallet(): Promise<JsonRpcSigner | null> {
  const eth = getEthereum();
  const accounts: string[] = await eth.request({ method: "eth_accounts" });
  return accounts?.length ? new BrowserProvider(eth).getSigner() : null;
}

/** Puts a browser wallet back on the app's network before a transaction. Test accounts are always on it. */
export async function readySigner(signer: AnySigner): Promise<AnySigner> {
  if (signer instanceof Wallet) return signer;
  const eth = getEthereum();
  await ensureChain(eth);
  return new BrowserProvider(eth).getSigner(await signer.getAddress());
}

type OrderRef = Pick<Order, "orderId" | "escrow">;
const escrowOf = (s: AnySigner, order: Pick<Order, "escrow"> = {}) => new Contract(deploymentOf(order).escrow, TRUST_ESCROW_ABI, s as any);
const usdcOf = (s: AnySigner) => new Contract(CHAIN.usdc, ERC20_ABI, s as any);

/** "1.5" -> 1500000n. Throws on text that is not a number or has more than six decimals. */
export const toRawUsdc = (amount: string) => parseUnits(amount, 6);

const TEST_USDC_TARGET = BigInt(10_000) * BigInt(1_000_000);

/**
 * Test funds, only when the user asks. Local chain: the dev faucet. Sepolia: MockUSDC has an open mint, so the wallet
 * mints its own (gas ETH must come from a public faucet).
 */
export async function requestTestFunds(signer: AnySigner): Promise<void> {
  const address = await signer.getAddress();
  if (!IS_LOCAL_CHAIN) {
    const balance = await getUsdcBalance(address);
    if (balance >= TEST_USDC_TARGET) return;
    if ((await browserProvider().getBalance(address)) === BigInt(0)) {
      throw new Error("You have 0 Sepolia ETH for gas. Get some free at cloud.google.com/application/web3/faucet/ethereum/sepolia");
    }
    const usdc = new Contract(CHAIN.usdc, ["function mint(address,uint256)"], (await readySigner(signer)) as any);
    await (await usdc.mint(address, TEST_USDC_TARGET - balance)).wait();
    return;
  }
  await api("/api/dev/faucet", { method: "POST", body: { address } });
}

/** USDC balance in the token's smallest unit. */
export async function getUsdcBalance(address: string): Promise<bigint> {
  return new Contract(CHAIN.usdc, ERC20_ABI, browserProvider()).balanceOf(address);
}

/** Lets the escrow take `raw` USDC. Returns the transaction hash, or "" if it was already allowed to. */
export async function approveUsdc(signer: AnySigner, raw: bigint): Promise<string> {
  const owner = await signer.getAddress();
  const current: bigint = await usdcOf(signer).allowance(owner, CHAIN.escrow);
  if (current >= raw) return "";
  const nonce = await signer.getNonce("pending");
  const tx = await usdcOf(signer).approve(CHAIN.escrow, raw, { nonce });
  await tx.wait();
  return tx.hash;
}

/** Locks `raw` USDC for a creator and waits until it is mined. Returns the transaction hash. */
export async function depositToEscrow(
  signer: AnySigner,
  orderId: string,
  influencer: string,
  raw: bigint,
  timeoutSeconds = 7 * ONE_DAY
): Promise<string> {
  const nonce = await signer.getNonce("pending");
  const tx = await escrowOf(signer).depositFunds(toOrderIdBytes32(orderId), influencer, raw, timeoutSeconds, { nonce });
  await tx.wait();
  return tx.hash;
}

/** Collects a payout with the signature issued for the order. Returns the transaction hash. */
export async function releaseWithProof(signer: AnySigner, order: OrderRef, nonce: number | bigint, signature: string): Promise<string> {
  if (!isHexString(signature, 65)) throw new Error("Malformed settlement signature");
  const tx = await escrowOf(signer, order).releasePayoutWithIcpProof(toOrderIdBytes32(order.orderId), nonce, signature);
  await tx.wait();
  return tx.hash;
}

/** Hands an order to the arbiter. Either party can, once, until a refund is possible. Returns the transaction hash. */
export async function openDispute(signer: AnySigner, order: OrderRef): Promise<string> {
  const tx = await escrowOf(signer, order).openDispute(toOrderIdBytes32(order.orderId));
  await tx.wait();
  return tx.hash;
}

/** Takes a dispute back. Only the wallet that opened it can. Returns the transaction hash. */
export async function withdrawDispute(signer: AnySigner, order: OrderRef): Promise<string> {
  const tx = await escrowOf(signer, order).withdrawDispute(toOrderIdBytes32(order.orderId));
  await tx.wait();
  return tx.hash;
}

/** Decides a dispute: all the money to the creator, or back to the advertiser. Only the arbiter's wallet can. Final. */
export async function resolveDispute(signer: AnySigner, order: OrderRef, payCreator: boolean): Promise<string> {
  const tx = await escrowOf(signer, order).resolveDispute(toOrderIdBytes32(order.orderId), payCreator);
  await tx.wait();
  return tx.hash;
}

/** Takes an unpaid deposit back once its refund date is reached. Only the advertiser's wallet can. Returns the transaction hash. */
export async function claimRefund(signer: AnySigner, order: OrderRef): Promise<string> {
  const tx = await escrowOf(signer, order).claimRefundAfterTimeout(toOrderIdBytes32(order.orderId));
  await tx.wait();
  return tx.hash;
}

/** Sends USDC and waits until it is mined. Returns the transaction hash. */
export async function transferUsdc(signer: AnySigner, to: string, raw: bigint): Promise<string> {
  const tx = await usdcOf(signer).transfer(to, raw);
  await tx.wait();
  return tx.hash;
}

/** Sends ETH and waits until it is mined. Returns the transaction hash. */
export async function transferEth(signer: AnySigner, to: string, amountWei: bigint): Promise<string> {
  const tx = await (signer as any).sendTransaction({ to, value: amountWei });
  await tx.wait();
  return tx.hash;
}

/** Human-readable revert reason from an ethers error. */
export function errMessage(e: any): string {
  const code = e?.code ?? e?.info?.error?.code ?? e?.error?.code;
  if (code === 4001 || code === "ACTION_REJECTED") return "You cancelled the request in your wallet.";
  if (code === -32002) return "Your wallet already has a request waiting. Open it to continue.";
  if (code === "BAD_DATA" || /could not decode result data/i.test(e?.message ?? "")) {
    return `No contract at ${CHAIN.escrow} on this network. Deploy the contracts with \`npm run dev:deploy\`.`;
  }
  return e?.reason || e?.shortMessage || e?.info?.error?.message || e?.message || "Transaction failed";
}
