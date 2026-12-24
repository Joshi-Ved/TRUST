import { Contract, FetchRequest, JsonRpcProvider } from "ethers";
import { ARBITRATION_DAYS, CHAIN, DEPLOYMENTS, IS_LOCAL_CHAIN, PROVIDER_OPTIONS, PUBLIC_RPC_URL, toOrderIdBytes32, type Deployment } from "@/lib/chain";
import { TRUST_ESCROW_ABI } from "@/lib/contracts";

/** Node the server talks to. Set RPC_URL to use a private provider; its key never reaches the browser. */
export const rpcUrl = () => process.env.RPC_URL || PUBLIC_RPC_URL;

const RPC_TIMEOUT_MS = 15_000; // ethers waits 5 minutes by default, which would hold a request open behind a hung node

function connect() {
  const request = new FetchRequest(rpcUrl());
  request.timeout = RPC_TIMEOUT_MS;
  return new JsonRpcProvider(request, CHAIN.chainId, PROVIDER_OPTIONS);
}

let cached: JsonRpcProvider | null = null;
/** The server's one connection to the chain. */
export const evmProvider = () => (cached ??= connect());

/** Local Hardhat chain in development. Demo creators and test funds exist only here. */
export const isLocalDemo = () => IS_LOCAL_CHAIN && process.env.NODE_ENV !== "production";

export type EscrowState = "None" | "Funded" | "Released" | "Refunded" | "Disputed";
const STATES: EscrowState[] = ["None", "Funded", "Released", "Refunded", "Disputed"];

export interface EscrowRecord {
  state: EscrowState;
  advertiser: string;
  influencer: string;
  amount: bigint;
  lockedAt: number; // ms
  timeoutSeconds: number;
  /** Whose signature pays this deposit, and who decides a dispute about it. Fixed when it was made. */
  signer: string;
  arbiter: string;
  refundableAt: number; // ms
  /** The latest dispute, also after it ended. */
  dispute: { openedBy: string; openedAt: number; decideBy: number } | null;
}

/**
 * The deposit as TrustEscrow holds it: the source of truth for who pays, who is paid, how much and since when. `contract` is
 * the address of the version the order was made with.
 */
export async function readEscrow(orderId: string, contract = CHAIN.escrow): Promise<EscrowRecord> {
  const escrow = new Contract(contract, TRUST_ESCROW_ABI, evmProvider());
  const d = await escrow.getEscrowDetails(toOrderIdBytes32(orderId));
  return {
    state: STATES[Number(d.status)] ?? "None",
    advertiser: d.advertiser,
    influencer: d.influencer,
    amount: BigInt(d.amount),
    lockedAt: Number(d.lockTimestamp) * 1000,
    timeoutSeconds: Number(d.timeoutDuration),
    signer: d.signer,
    arbiter: d.arbiter,
    refundableAt: Number(d.refundableAt) * 1000,
    dispute: d.disputedAt > BigInt(0) ? { openedBy: d.disputedBy, openedAt: Number(d.disputedAt) * 1000, decideBy: (Number(d.disputedAt) + ARBITRATION_DAYS * 86_400) * 1000 } : null,
  };
}

/**
 * Finds the deposit for an order that is not recorded yet. It is normally in the current contract, but can be in an earlier
 * one if a new version was put in use between the deposit and now.
 */
export async function findDeposit(orderId: string): Promise<{ contract: Deployment; deposit: EscrowRecord }> {
  const found = await Promise.all(DEPLOYMENTS.map(async (contract) => ({ contract, deposit: await readEscrow(orderId, contract.escrow) })));
  return found.find((f) => f.deposit.state !== "None") ?? found[0];
}
