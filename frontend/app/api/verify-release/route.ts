import { NextResponse } from "next/server";
import { rateLimit, readBody, requireSession, route } from "@/lib/server/http";
import { orderFor } from "@/lib/server/orderStore";
import { settleOrder } from "@/lib/server/settlement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { orderId }, by either party: the only way a payout signature is issued. Answers with the order, the outcome of the
 * check and the audit report behind it. See lib/server/settlement for the steps.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "verify", 10, me);
  const { orderId } = await readBody<{ orderId: string }>(req);
  const { order } = await orderFor(orderId, me);
  return NextResponse.json(await settleOrder(order));
});
