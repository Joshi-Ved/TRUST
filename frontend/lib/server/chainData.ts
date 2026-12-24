import { Contract, Interface, decodeBytes32String, formatEther, formatUnits } from "ethers";
import { CHAIN, DEPLOYMENTS } from "@/lib/chain";
import { ERC20_ABI, TRUST_ESCROW_ABI } from "@/lib/contracts";
import { evmProvider } from "./evm";

/** Read-only views of the chain for the explorer and the data lake. Everything here is public on-chain data. */

export interface EscrowEvent {
  type: "EscrowFunded" | "EscrowReleased" | "EscrowRefunded" | "DisputeOpened" | "DisputeWithdrawn" | "DisputeResolved";
  /** The contract it happened in. */
  escrow: string;
  txHash: string;
  blockNumber: number;
  at: number; // ms
  orderId: string;
  advertiser: string | null;
  creator: string | null;
  amountUsdc: number;
}

const LOG_CHUNK = 5_000; // public providers cap how many blocks one log query may cover
const START = Math.min(...DEPLOYMENTS.map((d) => d.deploymentBlock ?? 0));
const REORG_BLOCKS = 12; // the newest blocks can still be replaced, so their logs are read again every time

// Logs already read, so each request only asks for new blocks. `anchor` notices a restarted local chain.
let seen: { anchor: string; upTo: number; events: EscrowEvent[] } | null = null;
let running: Promise<EscrowEvent[]> | null = null;

const ESCROW = new Interface(TRUST_ESCROW_ABI);
const vaultKey = (e: { escrow: string; orderId: string }) => `${e.escrow}:${e.orderId}`;

/** Every escrow event so far, of all contracts, oldest first. Callers that arrive during a scan share its result. */
export const escrowEvents = () => (running ??= scan().finally(() => (running = null)));

/** Hash of the transaction that funded an order in the given contract, or null. */
export async function fundingTx(orderId: string, contract = CHAIN.escrow): Promise<string | null> {
  const find = async () => (await escrowEvents()).find((e) => e.type === "EscrowFunded" && e.orderId === orderId && e.escrow === contract)?.txHash;
  // The first call may join a scan that started before the deposit was mined; the second one is certainly newer.
  return (await find()) ?? (await find()) ?? null;
}

async function scan(): Promise<EscrowEvent[]> {
  const provider = evmProvider();
  const [latest, first] = await Promise.all([provider.getBlockNumber(), provider.getBlock(START)]);
  const anchor = first?.hash ?? "";
  const state = seen && seen.anchor === anchor && seen.upTo <= latest ? seen : { anchor, upTo: START - 1, events: [] };

  const address = DEPLOYMENTS.map((d) => d.escrow);
  const events = [...state.events];
  const parties = new Map(events.filter((e) => e.type === "EscrowFunded").map((e) => [vaultKey(e), e]));
  const times = new Map<number, number>();
  for (let from = state.upTo + 1; from <= latest; from += LOG_CHUNK) {
    for (const log of await provider.getLogs({ address, fromBlock: from, toBlock: Math.min(from + LOG_CHUNK - 1, latest) })) {
      const parsed = ESCROW.parseLog(log); // null for events the app has no use for
      if (!parsed) continue;
      if (!times.has(log.blockNumber)) times.set(log.blockNumber, ((await provider.getBlock(log.blockNumber))?.timestamp ?? 0) * 1000);
      const orderId = readableId(parsed.args.orderId);
      const funded = parties.get(vaultKey({ escrow: log.address, orderId }));
      const event: EscrowEvent = {
        type: parsed.name as EscrowEvent["type"],
        escrow: log.address,
        txHash: log.transactionHash,
        blockNumber: log.blockNumber,
        at: times.get(log.blockNumber)!,
        orderId,
        advertiser: parsed.name === "EscrowFunded" ? parsed.args.advertiser : funded?.advertiser ?? null,
        creator: parsed.name === "EscrowFunded" ? parsed.args.influencer : funded?.creator ?? null,
        amountUsdc: parsed.name.startsWith("Escrow") ? Number(formatUnits(parsed.args.amount, 6)) : funded?.amountUsdc ?? 0,
      };
      if (event.type === "EscrowFunded") parties.set(vaultKey(event), event);
      events.push(event);
    }
  }
  const settled = Math.max(START - 1, latest - REORG_BLOCKS);
  seen = { anchor, upTo: settled, events: events.filter((e) => e.blockNumber <= settled) };
  return events;
}

function readableId(bytes32: string): string {
  try {
    return decodeBytes32String(bytes32);
  } catch {
    return bytes32;
  }
}

const USDC = new Interface(ERC20_ABI);
const INTERFACES = new Map(DEPLOYMENTS.flatMap((d) => [[d.escrow.toLowerCase(), ESCROW], [d.usdc.toLowerCase(), USDC]] as const));

/** How a vault stands after each event. A resolved dispute also emits the payout or refund. */
const VAULT_STATUS = { EscrowReleased: "Released", EscrowRefunded: "Refunded", DisputeOpened: "Disputed", DisputeWithdrawn: "Funded", EscrowFunded: null, DisputeResolved: null };

const RECENT_BLOCKS = 10;
const MAX_TXS = 30;

/** Recent blocks, transactions, escrow events and vaults, for the explorer page. */
export async function chainOverview() {
  const provider = evmProvider();
  const latest = await provider.getBlockNumber();
  const numbers = Array.from({ length: Math.min(latest + 1, RECENT_BLOCKS) }, (_, i) => latest - i);
  const [blocks, events, balances] = await Promise.all([
    Promise.all(numbers.map((n) => provider.getBlock(n, true))),
    escrowEvents(),
    Promise.all(DEPLOYMENTS.map((d) => new Contract(d.usdc, ERC20_ABI, provider).balanceOf(d.escrow) as Promise<bigint>)),
  ]);

  // On a public network a block holds hundreds of unrelated transactions: show only those that touch our contracts.
  const txs = blocks
    .flatMap((b) => b?.prefetchedTransactions ?? [])
    .filter((tx) => CHAIN.chainId === 31337 || INTERFACES.has(tx.to?.toLowerCase() ?? ""))
    .slice(0, MAX_TXS);
  const receipts = await Promise.all(txs.map((tx) => provider.getTransactionReceipt(tx.hash)));

  const vaults = new Map<string, { orderId: string; advertiser: string | null; creator: string | null; amountUsdc: number; lockedAt: number; status: string }>();
  for (const e of events) {
    const status = VAULT_STATUS[e.type];
    const vault = vaults.get(vaultKey(e));
    if (e.type === "EscrowFunded") vaults.set(vaultKey(e), { orderId: e.orderId, advertiser: e.advertiser, creator: e.creator, amountUsdc: e.amountUsdc, lockedAt: e.at, status: "Funded" });
    else if (vault && status) vault.status = status;
  }

  return {
    network: { name: CHAIN.chainId === 31337 ? "Hardhat local" : CHAIN.network, chainId: CHAIN.chainId, latestBlock: latest },
    contracts: { escrow: CHAIN.escrow, usdc: CHAIN.usdc, icpSigner: CHAIN.icpSigner, escrowUsdcBalance: Number(formatUnits(balances.reduce((a, b) => a + b, BigInt(0)), 6)) },
    blocks: blocks.flatMap((b) => (b ? [{ number: b.number, hash: b.hash, at: b.timestamp * 1000, txCount: b.transactions.length, gasUsed: Number(b.gasUsed), gasLimit: Number(b.gasLimit) }] : [])),
    transactions: txs.map((tx, i) => ({
      hash: tx.hash,
      blockNumber: tx.blockNumber,
      from: tx.from,
      to: tx.to,
      valueEth: Number(formatEther(tx.value)),
      method: !tx.to ? "Contract creation" : INTERFACES.get(tx.to.toLowerCase())?.parseTransaction(tx)?.name ?? (tx.data === "0x" ? "ETH transfer" : tx.data.slice(0, 10)),
      ok: receipts[i]?.status === 1,
    })),
    events: [...events].reverse().slice(0, 50),
    vaults: [...vaults.values()].reverse().slice(0, 50),
  };
}
