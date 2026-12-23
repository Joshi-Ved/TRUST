import { NextResponse } from "next/server";
import type { Order } from "@/lib/icp-agent";
import { CAMPAIGN_HASHTAG } from "@/lib/icp-agent";
import { roleOf } from "@/lib/orderActions";
import { escrowEvents } from "@/lib/server/chainData";
import { readEscrow } from "@/lib/server/evm";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress, text } from "@/lib/server/http";
import { readOrders, updateOrders } from "@/lib/server/orderStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: the signed-in wallet's own orders, as advertiser or creator. */
export const GET = route(async () => {
  const me = await requireSession();
  return NextResponse.json((await readOrders()).filter((o) => roleOf(o, me)));
});

interface CreateBody {
  orderId: string;
  targetViews: number;
  brief: { productName?: string; keyMessage?: string; link?: string; mention?: string };
}

/**
 * POST: records the campaign terms for a deposit the signed-in advertiser has already made. Amount, creator and lock
 * time are read from TrustEscrow, never taken from the browser.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "orders", 30, me);
  const body = await readBody<CreateBody>(req);
  const orderId = String(body.orderId ?? "");
  if (!/^[\w-]{4,31}$/.test(orderId)) throw new HttpError(400, "Invalid order id.");
  const targetViews = Math.floor(Number(body.targetViews));
  if (!(targetViews > 0) || targetViews > 1e12) throw new HttpError(400, "Enter the number of views the post must reach.");
  const link = text(body.brief?.link, 500);
  if (link && !/^https?:\/\//i.test(link)) throw new HttpError(400, "The link must start with http:// or https://.");
  const productName = text(body.brief?.productName, 120);

  let deposit, funding;
  try {
    [deposit, funding] = await Promise.all([readEscrow(orderId), escrowEvents()]);
  } catch {
    throw new HttpError(502, "Could not read the escrow contract. Is the blockchain node running?", "node_down");
  }
  if (deposit.state !== "Funded") throw new HttpError(409, "No funded escrow deposit exists for this order.");
  if (!sameAddress(deposit.advertiser, me)) throw new HttpError(403, "That deposit was made by a different wallet.");

  const order: Order = {
    orderId,
    evmTxHash: funding.find((e) => e.type === "EscrowFunded" && e.orderId === orderId)?.txHash ?? "",
    advertiserAddress: deposit.advertiser,
    influencerAddress: deposit.influencer,
    amountUsdcRaw: Number(deposit.amount),
    status: { type: "PaymentVerified" },
    createdAt: deposit.lockedAt,
    nonce: 0,
    onChain: true,
    refundableAt: deposit.lockedAt + deposit.timeoutSeconds * 1000,
    campaign: {
      hashtag: CAMPAIGN_HASHTAG,
      targetViews,
      brief: productName
        ? {
            productName,
            keyMessage: text(body.brief?.keyMessage, 2000),
            link: link || undefined,
            mention: text(body.brief?.mention, 60).replace(/^@/, "") || undefined,
          }
        : undefined,
    },
  };
  await updateOrders((all) => {
    if (all.some((o) => o.orderId === orderId)) throw new HttpError(409, "This order is already recorded.");
    return [order, ...all];
  });
  return NextResponse.json(order, { status: 201 });
});
