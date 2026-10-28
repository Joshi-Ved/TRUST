import { NextResponse } from "next/server";
import { canisterStatus } from "@/lib/server/canisterBridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: whether releases are signed by the ICP canister or the local dev signer, and whether the canister's key matches the escrow. */
export async function GET() {
  const canister = await canisterStatus();
  const forced = process.env.SETTLEMENT_SIGNER;
  const signer = forced === "canister" || (forced !== "dev" && canister.configured) ? "icp-canister" : "dev-wallet";
  return NextResponse.json({ signer, canister });
}
