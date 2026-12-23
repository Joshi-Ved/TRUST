import { Contract, JsonRpcProvider } from "ethers";
import { CHAIN, IS_LOCAL_CHAIN, PROVIDER_OPTIONS, PUBLIC_RPC_URL, toOrderIdBytes32 } from "@/lib/chain";
import { TRUST_ESCROW_ABI } from "@/lib/contracts";

/** Node the server talks to. Set RPC_URL to use a private provider; its key never reaches the browser. */
export const rpcUrl = () => process.env.RPC_URL || PUBLIC_RPC_URL;

let cached: JsonRpcProvider | null = null;
export const evmProvider = () => (cached ??= new JsonRpcProvider(rpcUrl(), CHAIN.chainId, PROVIDER_OPTIONS));

/** Local Hardhat chain in development. Demo creators and test funds exist only here. */
export const isLocalDemo = () => IS_LOCAL_CHAIN && process.env.NODE_ENV !== "production";

export type EscrowState = "None" | "Funded" | "Released" | "Refunded";
const STATES: EscrowState[] = ["None", "Funded", "Released", "Refunded"];

export interface EscrowRecord {
  state: EscrowState;
  advertiser: string;
  influencer: string;
  amount: bigint;
  lockedAt: number; // ms
  timeoutSeconds: number;
}

/** The deposit as TrustEscrow holds it: the source of truth for who pays, who is paid, how much and since when. */
export async function readEscrow(orderId: string): Promise<EscrowRecord> {
  const escrow = new Contract(CHAIN.escrow, TRUST_ESCROW_ABI, evmProvider());
  const d = await escrow.getEscrowDetails(toOrderIdBytes32(orderId));
  return {
    state: STATES[Number(d.status)] ?? "None",
    advertiser: d.advertiser,
    influencer: d.influencer,
    amount: BigInt(d.amount),
    lockedAt: Number(d.lockTimestamp) * 1000,
    timeoutSeconds: Number(d.timeoutDuration),
  };
}
