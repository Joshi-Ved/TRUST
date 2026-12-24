import { Wallet } from "ethers";
import { CHAIN, IS_LOCAL_CHAIN } from "@/lib/chain";
import type { Order, SignedBy } from "@/lib/icp-agent";
import { canisterEnabled, settleViaCanister } from "./canisterBridge";

/**
 * Issues the EIP-712 `ReleasePayout` voucher that TrustEscrow.sol verifies. Only /api/verify-release calls this,
 * after the campaign outcome has been proven.
 *
 * - "icp-canister": the order is mirrored into the canister, which signs with its threshold ECDSA key. The only
 *   mode allowed in production, selected whenever ICP_CANISTER_ID and ICP_OPERATOR_SEED_HEX are set.
 * - "dev-wallet": a local wallet stands in for the canister key. Refused in production and never chosen when the
 *   canister is configured, unless SETTLEMENT_SIGNER=dev is set explicitly (e.g. a local chain the canister cannot reach).
 */
export interface Settlement {
  signature: string;
  nonce: number;
  signedBy: SignedBy;
}

const DEV_ICP_SIGNER_KEY =
  process.env.ICP_DEV_SIGNER_KEY || "0xdf57089febbacf7ba0bc227dafbffa9fc08a93fdc68e1e42411a14efcf23656e";
const DEV_NONCE = 1; // one release per order; the contract also refuses a second release of the same deposit

export interface ReleaseRequest {
  order: Order;
  orderIdBytes32: string;
  /** The contract that holds the deposit, and the signer it stored with it. */
  escrow: string;
  signer: string;
  amount: bigint;
  proofUrl: string;
  platform: string;
}

/** Signs the payout for an order that has been proven, with the canister or, on the local chain, the development key. */
export async function issueSettlement(req: ReleaseRequest): Promise<Settlement> {
  const forced = process.env.SETTLEMENT_SIGNER;
  const production = process.env.NODE_ENV === "production";
  const useCanister = forced === "canister" || (forced !== "dev" && canisterEnabled());
  // The fallback dev key is public, so it may only ever sign for the local chain.
  if (!useCanister && (production || !IS_LOCAL_CHAIN)) {
    throw new Error("Settlement signer unavailable: configure ICP_CANISTER_ID and ICP_OPERATOR_SEED_HEX (the dev signer only works on the local chain).");
  }
  if (useCanister) {
    const res = await settleViaCanister(req.order, req.escrow, req.amount, req.proofUrl, req.platform);
    if (res.signerAddress.toLowerCase() !== req.signer.toLowerCase()) {
      throw new Error(
        `The canister signs as ${res.signerAddress} but this deposit trusts ${req.signer}. New deposits work once the escrow's signer is changed; this one can only be settled by a dispute.`
      );
    }
    return { signature: res.signature, nonce: res.nonce, signedBy: "icp-canister" };
  }
  const signature = await signWithDevWallet(req, DEV_NONCE);
  return { signature, nonce: DEV_NONCE, signedBy: "dev-wallet" };
}

async function signWithDevWallet({ order, orderIdBytes32, escrow, signer, amount }: ReleaseRequest, nonce: number): Promise<string> {
  const wallet = new Wallet(DEV_ICP_SIGNER_KEY);
  if (wallet.address.toLowerCase() !== signer.toLowerCase()) {
    throw new Error("Dev signer does not match the signer set on the deployed contract");
  }
  return wallet.signTypedData(
    { name: "TRUST_ESCROW", version: "1.0.0", chainId: CHAIN.chainId, verifyingContract: escrow },
    {
      ReleasePayout: [
        { name: "orderId", type: "bytes32" },
        { name: "influencer", type: "address" },
        { name: "amount", type: "uint256" },
        { name: "nonce", type: "uint256" },
      ],
    },
    { orderId: orderIdBytes32, influencer: order.influencerAddress, amount, nonce: BigInt(nonce) }
  );
}
