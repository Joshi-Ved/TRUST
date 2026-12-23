import { Contract, Interface, decodeBytes32String, formatEther, formatUnits, type EventLog } from "ethers";
import { CHAIN } from "@/lib/chain";
import { ERC20_ABI, TRUST_ESCROW_ABI } from "@/lib/contracts";
import { evmProvider } from "./evm";

/** Read-only views of the chain for the explorer and the data lake. Everything here is public on-chain data. */

export interface EscrowEvent {
  type: "EscrowFunded" | "EscrowReleased" | "EscrowRefunded";
  txHash: string;
  blockNumber: number;
  at: number; // ms
  orderId: string;
  advertiser: string | null;
  creator: string | null;
  amountUsdc: number;
}

const LOG_CHUNK = 5_000; // public providers cap how many blocks one log query may cover
const START = CHAIN.deploymentBlock ?? 0;

// Logs already read, so each request only asks for new blocks. `anchor` notices a restarted local chain.
let seen: { anchor: string; upTo: number; events: EscrowEvent[] } | null = null;
let running: Promise<EscrowEvent[]> | null = null;

export const escrowEvents = () => (running ??= scan().finally(() => (running = null)));

async function scan(): Promise<EscrowEvent[]> {
  const provider = evmProvider();
  const [latest, first] = await Promise.all([provider.getBlockNumber(), provider.getBlock(START)]);
  const anchor = first?.hash ?? "";
  const state = seen && seen.anchor === anchor && seen.upTo <= latest ? seen : { anchor, upTo: START - 1, events: [] };

  const escrow = new Contract(CHAIN.escrow, TRUST_ESCROW_ABI, provider);
  const events = [...state.events];
  const parties = new Map(events.filter((e) => e.type === "EscrowFunded").map((e) => [e.orderId, e]));
  const times = new Map<number, number>();
  for (let from = state.upTo + 1; from <= latest; from += LOG_CHUNK) {
    const logs = (await escrow.queryFilter("*", from, Math.min(from + LOG_CHUNK - 1, latest))) as EventLog[];
    for (const log of logs) {
      if (!["EscrowFunded", "EscrowReleased", "EscrowRefunded"].includes(log.eventName)) continue;
      if (!times.has(log.blockNumber)) times.set(log.blockNumber, ((await provider.getBlock(log.blockNumber))?.timestamp ?? 0) * 1000);
      const orderId = readableId(log.args.orderId);
      const funded = parties.get(orderId);
      const event: EscrowEvent = {
        type: log.eventName as EscrowEvent["type"],
        txHash: log.transactionHash,
        blockNumber: log.blockNumber,
        at: times.get(log.blockNumber)!,
        orderId,
        advertiser: log.eventName === "EscrowReleased" ? funded?.advertiser ?? null : log.args.advertiser,
        creator: log.eventName === "EscrowRefunded" ? funded?.creator ?? null : log.args.influencer,
        amountUsdc: Number(formatUnits(log.args.amount, 6)),
      };
      if (event.type === "EscrowFunded") parties.set(orderId, event);
      events.push(event);
    }
  }
  seen = { anchor, upTo: latest, events };
  return events;
}

function readableId(bytes32: string): string {
  try {
    return decodeBytes32String(bytes32);
  } catch {
    return bytes32;
  }
}

const INTERFACES = new Map([
  [CHAIN.escrow.toLowerCase(), new Interface(TRUST_ESCROW_ABI)],
  [CHAIN.usdc.toLowerCase(), new Interface(ERC20_ABI)],
]);

const RECENT_BLOCKS = 10;
const MAX_TXS = 30;

export async function chainOverview() {
  const provider = evmProvider();
  const latest = await provider.getBlockNumber();
  const numbers = Array.from({ length: Math.min(latest + 1, RECENT_BLOCKS) }, (_, i) => latest - i);
  const [blocks, events, balance] = await Promise.all([
    Promise.all(numbers.map((n) => provider.getBlock(n, true))),
    escrowEvents(),
    new Contract(CHAIN.usdc, ERC20_ABI, provider).balanceOf(CHAIN.escrow) as Promise<bigint>,
  ]);

  // On a public network a block holds hundreds of unrelated transactions: show only those that touch our contracts.
  const txs = blocks
    .flatMap((b) => b?.prefetchedTransactions ?? [])
    .filter((tx) => CHAIN.chainId === 31337 || INTERFACES.has(tx.to?.toLowerCase() ?? ""))
    .slice(0, MAX_TXS);
  const receipts = await Promise.all(txs.map((tx) => provider.getTransactionReceipt(tx.hash)));

  const vaults = new Map<string, { orderId: string; advertiser: string | null; creator: string | null; amountUsdc: number; lockedAt: number; status: string }>();
  for (const e of events) {
    if (e.type === "EscrowFunded") vaults.set(e.orderId, { orderId: e.orderId, advertiser: e.advertiser, creator: e.creator, amountUsdc: e.amountUsdc, lockedAt: e.at, status: "Funded" });
    else if (vaults.has(e.orderId)) vaults.get(e.orderId)!.status = e.type === "EscrowReleased" ? "Released" : "Refunded";
  }

  return {
    network: { name: CHAIN.chainId === 31337 ? "Hardhat local" : CHAIN.network, chainId: CHAIN.chainId, latestBlock: latest },
    contracts: { escrow: CHAIN.escrow, usdc: CHAIN.usdc, icpSigner: CHAIN.icpSigner, escrowUsdcBalance: Number(formatUnits(balance, 6)) },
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
