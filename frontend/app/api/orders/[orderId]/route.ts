import { NextResponse } from "next/server";
import type { Order } from "@/lib/icp-agent";
import { applyOrderAction, OrderActionError, roleOf, type OrderAction } from "@/lib/orderActions";
import { HttpError, rateLimit, readBody, requireSession, route } from "@/lib/server/http";
import { orderFor, patchOrder } from "@/lib/server/orderStore";
import { syncOrder } from "@/lib/server/orderSync";
import { isBeingChecked } from "@/lib/server/settlement";

export const runtime = "nodejs";

/**
 * PATCH { action, ... }: one allowed step by a party, or a statement by a party or the arbiter (see lib/orderActions).
 * PATCH { action: "sync" }: after a payout, refund or dispute transaction, copies the outcome from the contract.
 */
export const PATCH = route(async (req, ctx: { params: Promise<{ orderId: string }> }) => {
  const me = await requireSession();
  rateLimit(req, "orders", 30, me);
  const { orderId } = await ctx.params;
  const { order } = await orderFor(orderId, me);
  const body = await readBody<OrderAction>(req);

  if ((body.action as string) === "sync") return NextResponse.json(await syncOrder(order));
  const change = (o: Order) => {
    // The check works with the order as it was when it started, so nothing may change until it is done.
    if (isBeingChecked(orderId)) throw new HttpError(409, "The views are being checked right now. Try again in a moment.");
    return applyOrderAction(o, body as OrderAction, roleOf(o, me)!);
  };
  try {
    return NextResponse.json(await patchOrder(orderId, change));
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    if (e instanceof OrderActionError) throw new HttpError(409, e.message);
    throw new HttpError(400, e?.message || "That change is not possible.");
  }
});
