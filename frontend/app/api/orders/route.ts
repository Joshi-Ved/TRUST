import { NextResponse } from "next/server";
import type { Order } from "@/lib/icp-agent";
import { CAMPAIGN_HASHTAG } from "@/lib/icp-agent";
import { roleOf } from "@/lib/orderActions";
import { fundingTx } from "@/lib/server/chainData";
import { findDeposit } from "@/lib/server/evm";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress, text } from "@/lib/server/http";
import { readOrders, updateOrders } from "@/lib/server/orderStore";
import { isArbiter, syncDisputes } from "@/lib/server/orderSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: the signed-in wallet's own orders, as advertiser or creator. For the arbiter, the ones that were disputed. */
export const GET = route(async () => {
  const me = await requireSession();
  // Without a node the arbiter still gets the disputes that are already known.
  if (isArbiter(me)) await syncDisputes().catch((e) => console.error("[orders] dispute sync", e?.shortMessage || e?.message));
  return NextResponse.json((await readOrders()).filter((o) => roleOf(o, me)));
});

/** An http(s) link, normalised, or "". The link and tag also go into the AI's instructions, so free text is refused. */
function webLink(value: unknown): string {
  const raw = text(value, 500);
  if (!raw) return "";
  const url = /^https?:\/\/\S+$/i.test(raw) && URL.canParse(raw) ? new URL(raw) : null;
  if (!url) throw new HttpError(400, "The link must be a web address that starts with http:// or https://.");
  return raw;
}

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
  const link = webLink(body.brief?.link);
  const mention = text(body.brief?.mention, 60).replace(/^@/, "");
  if (mention && !/^[\w.-]+$/.test(mention)) throw new HttpError(400, "The account to tag can contain only letters, digits, dots, dashes and underscores.");
  // The post has to name the product to be paid, so there has to be one. "X" would be found in almost any text.
  const productName = text(body.brief?.productName, 120);
  if ((productName.match(/[\p{L}\p{N}]/gu) ?? []).length < 2) throw new HttpError(400, "Name the product the post is about, with at least two letters or digits.");

  let deposit, contract, evmTxHash;
  try {
    ({ deposit, contract } = await findDeposit(orderId));
    evmTxHash = await fundingTx(orderId, contract.escrow);
  } catch (e: any) {
    console.error("[orders] chain read", e?.shortMessage || e?.message);
    throw new HttpError(502, "Could not read the escrow contract. Is the blockchain node running?", "node_down");
  }
  if (deposit.state !== "Funded") throw new HttpError(409, "No funded escrow deposit exists for this order.");
  if (!sameAddress(deposit.advertiser, me)) throw new HttpError(403, "That deposit was made by a different wallet.");
  // The canister checks the deposit by its transaction. An order saved without one could never be paid out.
  if (!evmTxHash) throw new HttpError(503, "The deposit is still being indexed. Try again in a few seconds.", "deposit_not_indexed");

  const order: Order = {
    orderId,
    evmTxHash,
    advertiserAddress: deposit.advertiser,
    influencerAddress: deposit.influencer,
    amountUsdcRaw: Number(deposit.amount),
    status: { type: "PaymentVerified" },
    createdAt: deposit.lockedAt,
    nonce: 0,
    onChain: true,
    escrow: contract.escrow,
    arbiter: deposit.arbiter,
    refundableAt: deposit.refundableAt,
    campaign: {
      hashtag: CAMPAIGN_HASHTAG,
      targetViews,
      brief: { productName, keyMessage: text(body.brief?.keyMessage, 2000), link: link || undefined, mention: mention || undefined },
    },
  };
  await updateOrders((all) => {
    if (all.some((o) => o.orderId === orderId)) throw new HttpError(409, "This order is already recorded.");
    return [order, ...all];
  });
  return NextResponse.json(order, { status: 201 });
});
