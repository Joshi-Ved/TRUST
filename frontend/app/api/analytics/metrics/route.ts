import { NextResponse } from "next/server";
import type { InfluencerProfile } from "@/lib/icp-agent";
import { analyticsAuthError } from "@/lib/server/analyticsAuth";
import { canisterEnabled, syncCreatorToCanister } from "@/lib/server/canisterBridge";
import { HttpError, readBody, route, sameAddress } from "@/lib/server/http";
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

/** Finite number inside the range, or 400. NaN, strings and out-of-range scores must not reach advertisers. */
function within(name: string, v: unknown, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new HttpError(400, `${name} must be a number from ${min} to ${max}.`);
  return v;
}

/**
 * POST: the analytics service reports a creator's authenticity analysis. It is stored on the creator (so discovery shows
 * measured, not self-reported, numbers) and pushed to the ICP canister registry when one is configured.
 */
export const POST = route(async (req) => {
  const denied = analyticsAuthError(req);
  if (denied) return denied;
  const body = await readBody<MetricsBody>(req);
  const a = body.analysis;
  if (typeof body.evmAddress !== "string" || !a) throw new HttpError(400, "evmAddress, followers and analysis are required.");
  const current = (await readInfluencers()).find((i) => i.registered && sameAddress(i.evmAddress, body.evmAddress));
  if (!current) throw new HttpError(404, "No registered creator with that wallet.");

  const now = Date.now();
  let next: InfluencerProfile = {
    ...current,
    followers: Math.round(within("followers", body.followers, 0, 1e10)),
    avgViews: body.avgViews === undefined ? current.avgViews : Math.round(within("avgViews", body.avgViews, 0, 1e12)),
    engagementRateBps: Math.round(within("averageEngagementRate", a.averageEngagementRate, 0, 100) * 100),
    botScorePct: Math.round(within("botRiskPercent", a.botRiskPercent, 0, 100)),
    verified: {
      at: now,
      authenticityScore: within("authenticityScore", a.authenticityScore, 0, 100),
      botRiskPercent: a.botRiskPercent,
      commentEntropy: within("commentEntropy", a.commentEntropy, 0, 1000),
      projectedRomiMultiplier: within("projectedRomiMultiplier", a.projectedRomiMultiplier, 0, 1000),
      source: "analytics-service",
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
});
