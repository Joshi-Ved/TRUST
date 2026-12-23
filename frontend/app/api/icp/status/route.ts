import { NextResponse } from "next/server";
import { canisterStatus } from "@/lib/server/canisterBridge";
import { rateLimit, route } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: whether payouts are signed by the ICP canister or the local dev signer, and whether its key matches the escrow. */
export const GET = route(async (req) => {
  rateLimit(req, "icp-status", 20);
  const status = await canisterStatus();
  const forced = process.env.SETTLEMENT_SIGNER;
  const signer = forced === "canister" || (forced !== "dev" && status.configured) ? "icp-canister" : "dev-wallet";
  if ("error" in status) console.error("[icp status]", status.error);
  return NextResponse.json({
    signer,
    canister: { configured: status.configured, reachable: status.configured && !("error" in status), matchesEscrowSigner: "matchesEscrowSigner" in status ? status.matchesEscrowSigner : null },
  });
});
