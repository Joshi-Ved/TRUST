import { Actor, HttpAgent } from "@dfinity/agent";
import { Ed25519KeyIdentity } from "@dfinity/identity";
import { CHAIN } from "@/lib/chain";
import type { InfluencerProfile, Order } from "@/lib/icp-agent";
import { idlFactory } from "@/src/declarations/trust_order_engine/trust_order_engine.did.js";
import type { _SERVICE } from "@/src/declarations/trust_order_engine/trust_order_engine.did.js";

/**
 * Server-side bridge to the TRUST order-engine canister. Server routes only: it reads a private seed.
 *
 * The app mirrors each order into the canister (initiate -> verify_payment -> accept -> submit_proof) and asks it
 * for the t-ECDSA EIP-712 release voucher. The server signs calls as an *operator* principal derived from
 * ICP_OPERATOR_SEED_HEX; the canister admin authorises it once with `set_operator` (see README).
 *
 * Env: ICP_CANISTER_ID, ICP_HOST (default https://icp0.io), ICP_OPERATOR_SEED_HEX (32-byte hex).
 */

export interface CanisterConfig {
  canisterId: string;
  host: string;
  seedHex: string;
}

/** Canister settings from the environment, or null if the canister is not set up. */
export function canisterConfig(): CanisterConfig | null {
  const canisterId = process.env.ICP_CANISTER_ID;
  const seedHex = process.env.ICP_OPERATOR_SEED_HEX;
  if (!canisterId || !seedHex) return null;
  return { canisterId, seedHex, host: process.env.ICP_HOST || "https://icp0.io" };
}

/** Whether payouts can be signed by the canister. */
export const canisterEnabled = () => canisterConfig() !== null;

let cached: { key: string; client: Promise<{ actor: _SERVICE; principal: string }> } | null = null;

function connect(cfg: CanisterConfig) {
  const key = `${cfg.canisterId}|${cfg.host}|${cfg.seedHex}`;
  if (cached?.key === key) return cached.client;
  const seed = Uint8Array.from(Buffer.from(cfg.seedHex.replace(/^0x/, ""), "hex"));
  if (seed.length !== 32) throw new Error("ICP_OPERATOR_SEED_HEX must be 32 bytes of hex");
  const identity = Ed25519KeyIdentity.generate(seed);
  const client = (async () => {
    const agent = new HttpAgent({ host: cfg.host, identity });
    if (/127\.0\.0\.1|localhost/.test(cfg.host)) await agent.fetchRootKey();
    return {
      actor: Actor.createActor<_SERVICE>(idlFactory, { agent, canisterId: cfg.canisterId }),
      principal: identity.getPrincipal().toText(),
    };
  })();
  client.catch(() => {
    cached = null;
  });
  cached = { key, client };
  return client;
}

async function client() {
  const cfg = canisterConfig();
  if (!cfg) throw new Error("ICP canister is not configured (ICP_CANISTER_ID / ICP_OPERATOR_SEED_HEX)");
  return connect(cfg);
}

function unwrap<T>(res: { Ok: T } | { Err: string }, what: string): T {
  if ("Err" in res) throw new Error(`Canister ${what}: ${res.Err}`);
  return res.Ok;
}

const statusKey = (s: object): string => Object.keys(s)[0];

export interface CanisterSettlement {
  signature: string;
  nonce: number;
  /** Ethereum address of the canister's t-ECDSA key; must equal the signer stored with the deposit. */
  signerAddress: string;
}

/**
 * Brings the canister's copy of the order to ProofSubmitted, then has it sign the release.
 * `amount` and `proofUrl` come from the chain read and the audited post, not from the browser. `escrow` is the contract the
 * order was made with.
 */
export async function settleViaCanister(order: Order, escrow: string, amount: bigint, proofUrl: string, platform: string): Promise<CanisterSettlement> {
  const { actor } = await client();
  const id = order.orderId;

  let remote = (await actor.get_order(id))[0];
  if (!remote) {
    remote = unwrap(
      await actor.initiate_order({
        order_id: id,
        evm_tx_hash: order.evmTxHash,
        advertiser_address: order.advertiserAddress,
        influencer_address: order.influencerAddress,
        amount_usdc_raw: amount,
        escrow_address: [escrow],
      }),
      "initiate_order"
    );
  }
  if (statusKey(remote.status) === "Created") remote = unwrap(await actor.verify_payment(id), "verify_payment");
  if (statusKey(remote.status) === "PaymentVerified") remote = unwrap(await actor.accept_order(id, order.influencerAddress), "accept_order");
  if (statusKey(remote.status) === "Accepted") {
    remote = unwrap(await actor.submit_proof({ order_id: id, live_url: proofUrl, platform }, order.influencerAddress), "submit_proof");
  }
  // Approved: the canister already signed but the answer was lost. It returns the same voucher again.
  if (!["ProofSubmitted", "Approved"].includes(statusKey(remote.status))) {
    throw new Error(`Canister already holds this order as ${statusKey(remote.status)}; it cannot be released.`);
  }

  const res = unwrap(await actor.approve_and_release(id, order.advertiserAddress, BigInt(CHAIN.chainId), escrow), "approve_and_release");
  const signerAddress = unwrap(await actor.get_evm_signer_address(), "get_evm_signer_address");
  return { signature: res.signature_hex, nonce: Number(res.nonce), signerAddress };
}

/** Pushes a creator profile (registered through the web app) into the canister registry. */
export async function syncCreatorToCanister(inf: InfluencerProfile): Promise<void> {
  const { actor } = await client();
  unwrap(
    await actor.upsert_influencer(
      inf.evmAddress,
      inf.handle,
      inf.platform,
      BigInt(Math.round(inf.followers)),
      BigInt(Math.round(inf.avgViews)),
      Math.round(inf.engagementRateBps),
      Math.min(100, Math.round(inf.botScorePct))
    ),
    "upsert_influencer"
  );
}

/** Verified creator metrics as stored by the canister. */
export async function readCanisterCreators(): Promise<InfluencerProfile[]> {
  const { actor } = await client();
  return (await actor.list_influencers()).map((p) => ({
    principal: p.principal.toText(),
    evmAddress: p.evm_address,
    handle: p.handle,
    platform: p.platform,
    followers: Number(p.followers),
    avgViews: Number(p.avg_views),
    engagementRateBps: p.engagement_rate_bps,
    botScorePct: p.bot_score_pct,
  }));
}

/** Whether the canister answers, and whether the contract trusts its key. Never throws. */
export async function canisterStatus() {
  const cfg = canisterConfig();
  if (!cfg) return { configured: false as const };
  try {
    const { actor, principal } = await client();
    const signer = unwrap(await actor.get_evm_signer_address(), "get_evm_signer_address");
    return {
      configured: true as const,
      canisterId: cfg.canisterId,
      operatorPrincipal: principal,
      signerAddress: signer,
      matchesEscrowSigner: signer.toLowerCase() === CHAIN.icpSigner.toLowerCase(),
    };
  } catch (e: any) {
    return { configured: true as const, canisterId: cfg.canisterId, error: e?.message || String(e) };
  }
}
