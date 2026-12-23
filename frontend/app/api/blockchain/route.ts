import { NextResponse } from "next/server";
import { chainOverview } from "@/lib/server/chainData";
import { HttpError, rateLimit, route } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FRESH_MS = 3_000;
let cached: { at: number; data: ReturnType<typeof chainOverview> } | null = null;

/** GET: recent blocks, transactions, escrow events and vaults. Chain data only: nothing from the order database. */
export const GET = route(async (req) => {
  rateLimit(req, "blockchain", 60);
  // Everyone sees the same chain, so all viewers share one set of node calls.
  if (!cached || Date.now() - cached.at > FRESH_MS) cached = { at: Date.now(), data: chainOverview() };
  try {
    return NextResponse.json(await cached.data);
  } catch (e: any) {
    cached = null;
    console.error("[blockchain]", e?.shortMessage || e?.message);
    throw new HttpError(502, "The blockchain node is not responding, or the contracts are not deployed on it.", "node_down");
  }
});
