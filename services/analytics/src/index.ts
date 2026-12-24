import { analyzeInfluencerMetrics, MetricAnalysisResult, RawEngagementData } from "./anomalyDetector";

/**
 * TRUST analytics runner. Pulls live engagement data for every registered creator from the app
 * (GET /api/analytics/feed), scores authenticity, and reports the result back (POST /api/analytics/metrics).
 * The app stores it for advertiser discovery and pushes it to the ICP canister registry.
 *
 * Env: TRUST_API_URL (default http://localhost:3000), ANALYTICS_API_KEY, ANALYTICS_INTERVAL_MIN (loop; unset = run once).
 * A single run exits with code 1 if it fails, so a scheduler notices.
 */

const FEED_TIMEOUT_MS = 5 * 60_000; // the app scans every creator before it answers
const REPORT_TIMEOUT_MS = 30_000;

export interface FeedCreator {
  handle: string;
  platform: string;
  evmAddress: string;
  followers: number;
  posts: RawEngagementData["posts"];
  error?: string;
}

const apiUrl = () => (process.env.TRUST_API_URL || "http://localhost:3000").replace(/\/$/, "");
const headers = () => ({
  "Content-Type": "application/json",
  ...(process.env.ANALYTICS_API_KEY ? { "x-analytics-key": process.env.ANALYTICS_API_KEY } : {}),
});

/**
 * What the app is told about a creator. The app refuses engagement above 100%, and more interactions than views is
 * exactly what bot accounts look like, so the rate is capped: the worst scores must not be the ones that get lost.
 */
export function metricsBody(c: FeedCreator, analysis: MetricAnalysisResult) {
  return {
    evmAddress: c.evmAddress,
    followers: c.followers,
    avgViews: Math.round(c.posts.reduce((a, p) => a + p.views, 0) / c.posts.length),
    analysis: { ...analysis, averageEngagementRate: Math.min(100, analysis.averageEngagementRate) },
  };
}

/** One full run: fetch the feed, score every creator, report back. Returns how many were stored. */
export async function runAnalyticsPipeline(): Promise<number> {
  console.log("==================================================================");
  console.log("TRUST Protocol - Authenticity Analytics Run");
  console.log("==================================================================");

  const feedRes = await fetch(`${apiUrl()}/api/analytics/feed`, { headers: headers(), signal: AbortSignal.timeout(FEED_TIMEOUT_MS) });
  if (!feedRes.ok) throw new Error(`Feed request failed: HTTP ${feedRes.status} ${await feedRes.text()}`);
  const { creators } = (await feedRes.json()) as { creators: FeedCreator[] };
  console.log(`Fetched ${creators.length} registered creator(s) from ${apiUrl()}`);

  let reported = 0;
  for (const c of creators) {
    console.log(`\n[Analyzing] ${c.handle} (${c.platform}, wallet ${c.evmAddress})`);
    if (c.error || c.posts.length === 0) {
      console.warn(`  [Skipped] ${c.error ?? "no recent posts with public view counts"}`);
      continue;
    }
    const metrics = analyzeInfluencerMetrics(c.handle, { followers: c.followers, posts: c.posts });
    console.log(`  - Followers: ${metrics.followerCount.toLocaleString()}`);
    console.log(`  - Average Engagement Rate: ${metrics.averageEngagementRate}%`);
    console.log(`  - Authenticity Score: ${metrics.authenticityScore}/100`);
    console.log(`  - Bot Risk: ${metrics.botRiskPercent}%`);
    console.log(`  - Projected ROMI: ${metrics.projectedRomiMultiplier}x`);

    let stored: any;
    try {
      const res = await fetch(`${apiUrl()}/api/analytics/metrics`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(metricsBody(c, metrics)),
        signal: AbortSignal.timeout(REPORT_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
      stored = await res.json();
    } catch (e: any) {
      // One creator failing must not stop the rest.
      console.warn(`  [Notice] The app did not store the metrics: ${e?.message || e}`);
      continue;
    }
    reported++;
    console.log(`  [OK] Stored.${stored.canisterSync ? (stored.canisterSync.ok ? " Synced to ICP canister." : ` Canister sync failed: ${stored.canisterSync.error}`) : ""}`);
  }

  console.log(`\n[Completed] ${reported}/${creators.length} creator(s) updated.\n`);
  return reported;
}

async function main() {
  const everyMin = Number(process.env.ANALYTICS_INTERVAL_MIN);
  const repeat = everyMin > 0;
  for (;;) {
    try {
      await runAnalyticsPipeline();
    } catch (e: any) {
      console.error(`[Analytics] run failed: ${e?.message || e}`);
      if (!repeat) process.exitCode = 1;
    }
    if (!repeat) return;
    // Waiting after each run, not on a timer, so a slow run is never overlapped by the next one.
    console.log(`Scheduler: next run in ${everyMin} minute(s).`);
    await new Promise((r) => setTimeout(r, everyMin * 60_000));
  }
}

if (require.main === module) {
  main();
}
