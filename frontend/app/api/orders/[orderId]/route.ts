import { NextResponse } from "next/server";
import { applyOrderAction, OrderActionError, roleOf, type OrderAction } from "@/lib/orderActions";
import { escrowEvents } from "@/lib/server/chainData";
import { readEscrow } from "@/lib/server/evm";
import { HttpError, rateLimit, readBody, requireSession, route } from "@/lib/server/http";
import { orderFor, patchOrder } from "@/lib/server/orderStore";

export const runtime = "nodejs";

/**
 * PATCH { action, ... }: one allowed step by one of the two parties (see lib/orderActions).
 * PATCH { action: "sync" }: after a claim or refund transaction, copies the outcome from the contract.
 */
export const PATCH = route(async (req, ctx: { params: Promise<{ orderId: string }> }) => {
  const me = await requireSession();
  rateLimit(req, "orders", 30, me);
  const { orderId } = await ctx.params;
  await orderFor(orderId, me);
  const body = await readBody<OrderAction>(req);

  if ((body.action as string) === "sync") {
    const [{ state }, events] = await Promise.all([readEscrow(orderId), escrowEvents()]);
    const txHash = events.find((e) => e.type === "EscrowReleased" && e.orderId === orderId)?.txHash;
    return NextResponse.json(
      await patchOrder(orderId, (o) =>
        state === "Released" && o.status.type !== "Settled"
          ? { ...o, status: { type: "Settled", txHash } }
          : state === "Refunded"
          ? { ...o, status: { type: "Refunded" } }
          : o
      )
    );
  }
  try {
    return NextResponse.json(await patchOrder(orderId, (o) => applyOrderAction(o, body as OrderAction, roleOf(o, me)!)));
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    if (e instanceof OrderActionError) throw new HttpError(409, e.message);
    throw new HttpError(400, e?.message || "That change is not possible.");
  }
});
