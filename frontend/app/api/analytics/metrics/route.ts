import { NextResponse } from "next/server";
import { analyticsAuthError } from "@/lib/server/analyticsAuth";
import { canisterEnabled, syncCreatorToCanister } from "@/lib/server/canisterBridge";
import { readInfluencers, upsertInfluencer } from "@/lib/server/influencerStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface MetricsBody {
  evmAddress: string;
  followers: number;
  avgViews?: number;
  analysis: {
    averageEngagementRate: number; // percent
    authenticityScore: number;
    botRiskPercent: number;
    commentEntropy: number;
    projectedRomiMultiplier: number;
  };
}

/**
 * POST: the analytics service reports a creator's authenticity analysis. It is stored on the creator (so advertiser
 * discovery shows measured, not self-reported, numbers) and pushed to the ICP canister registry when configured.
 */
export async function POST(req: Request) {
  const denied = analyticsAuthError(req);
  if (denied) return denied;

  let body: MetricsBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const a = body?.analysis;
  if (typeof body?.evmAddress !== "string" || !a || ![body.followers, a.averageEngagementRate, a.botRiskPercent, a.authenticityScore].every(Number.isFinite)) {
    return NextResponse.json({ error: "evmAddress, followers and analysis are required" }, { status: 400 });
  }
  const current = (await readInfluencers()).find((i) => i.evmAddress.toLowerCase() === body.evmAddress.toLowerCase());
  if (!current) return NextResponse.json({ error: "No creator with that wallet" }, { status: 404 });

  const now = Date.now();
  let next = {
    ...current,
    followers: body.followers,
    avgViews: body.avgViews ?? current.avgViews,
    engagementRateBps: Math.round(a.averageEngagementRate * 100),
    botScorePct: Math.min(100, Math.round(a.botRiskPercent)),
    verified: {
      at: now,
      authenticityScore: a.authenticityScore,
      botRiskPercent: a.botRiskPercent,
      commentEntropy: a.commentEntropy,
      projectedRomiMultiplier: a.projectedRomiMultiplier,
      source: "analytics-service" as const,
    },
  };
  if (canisterEnabled()) {
    try {
      await syncCreatorToCanister(next);
      next = { ...next, canisterSync: { at: now, ok: true } };
    } catch (e: any) {
      next = { ...next, canisterSync: { at: now, ok: false, error: e?.message || String(e) } };
    }
  }
  await upsertInfluencer(next);
  return NextResponse.json(next);
}
