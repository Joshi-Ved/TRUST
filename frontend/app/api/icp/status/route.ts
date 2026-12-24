import { NextResponse } from "next/server";
import { canisterStatus } from "@/lib/server/canisterBridge";
import { rateLimit, route } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Asking the canister for its address is an update call: slow, and paid for in cycles. Visitors share one answer.
const FRESH_MS = 60_000;
let cached: { at: number; status: ReturnType<typeof canisterStatus> } | null = null;

/** GET: whether payouts are signed by the ICP canister or the local dev signer, and whether its key matches the escrow. */
export const GET = route(async (req) => {
  rateLimit(req, "icp-status", 20);
  if (!cached || Date.now() - cached.at > FRESH_MS) cached = { at: Date.now(), status: canisterStatus() };
  const status = await cached.status;
  const forced = process.env.SETTLEMENT_SIGNER;
  const signer = forced === "canister" || (forced !== "dev" && status.configured) ? "icp-canister" : "dev-wallet";
  if ("error" in status) console.error("[icp status]", status.error);
  return NextResponse.json({
    signer,
    canister: { configured: status.configured, reachable: status.configured && !("error" in status), matchesEscrowSigner: "matchesEscrowSigner" in status ? status.matchesEscrowSigner : null },
  });
});
