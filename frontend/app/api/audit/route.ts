import { NextResponse } from "next/server";
import { buildReport } from "@/lib/audit/analyze";
import { crawl, parseTarget } from "@/lib/audit/fetchers";
import { reportsFor, saveReport, snapshotHistory } from "@/lib/audit/store";
import type { AuditRequest } from "@/lib/audit/types";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress, text } from "@/lib/server/http";
import { readInfluencers } from "@/lib/server/influencerStore";
import { orderFor } from "@/lib/server/orderStore";
import { sessionAddress } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const positive = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : undefined);

/**
 * POST: reads a public post now and reports what the platform shows. Anyone may audit a post. With an orderId the
 * caller must be a party or its arbiter, and what the post is checked against comes from the order, not from the request.
 */
export const POST = route(async (req) => {
  const me = await sessionAddress();
  rateLimit(req, "audit", 10, me ?? undefined);
  const body = await readBody<AuditRequest>(req);
  let url: string;
  try {
    url = parseTarget(text(body.url, 500)).url.toString();
  } catch (e: any) {
    throw new HttpError(400, e.message);
  }

  let request: AuditRequest = {
    url,
    expectedHandle: text(body.expectedHandle, 60) || undefined,
    claimedViews: positive(body.claimedViews),
    targetViews: positive(body.targetViews),
    requirements: {
      hashtags: list(body.requirements?.hashtags),
      mentions: list(body.requirements?.mentions),
      links: list(body.requirements?.links),
      productName: text(body.requirements?.productName, 120) || undefined,
    },
  };
  if (body.orderId) {
    const { order } = await orderFor(body.orderId, await requireSession());
    const creator = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, order.influencerAddress));
    request = { url, orderId: order.orderId, expectedHandle: creator?.handle, orderCreatedAt: order.createdAt, targetViews: order.campaign?.targetViews, requirements: { productName: order.campaign?.brief?.productName } };
  }

  const historyOf = await snapshotHistory();
  let report;
  try {
    const snapshot = await crawl(url);
    report = buildReport(request, snapshot, historyOf(snapshot));
  } catch (e: any) {
    report = buildReport(request, null, [], e?.message || "The post could not be read");
  }
  await saveReport(report);
  return NextResponse.json(report);
});

const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => text(x, 200)).filter(Boolean).slice(0, 10) : []);

/** GET ?orderId=: earlier reports for an order the caller is a party to, or the arbiter of. */
export const GET = route(async (req) => {
  const me = await requireSession();
  const { order } = await orderFor(new URL(req.url).searchParams.get("orderId"), me);
  return NextResponse.json(await reportsFor(order.orderId));
});
