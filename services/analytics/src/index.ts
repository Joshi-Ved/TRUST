import { analyzeInfluencerMetrics, RawEngagementData } from "./anomalyDetector";

/**
 * TRUST analytics runner. Pulls live engagement data for every registered creator from the app
 * (GET /api/analytics/feed), scores authenticity, and reports the result back (POST /api/analytics/metrics).
 * The app stores it for advertiser discovery and pushes it to the ICP canister registry.
 *
 * Env: TRUST_API_URL (default http://localhost:3000), ANALYTICS_API_KEY, ANALYTICS_INTERVAL_MIN (loop; unset = run once).
 */

interface FeedCreator {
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

export async function runAnalyticsPipeline() {
  console.log("==================================================================");
  console.log("TRUST Protocol - Authenticity Analytics Run");
  console.log("==================================================================");

  const feedRes = await fetch(`${apiUrl()}/api/analytics/feed`, { headers: headers() });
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

    const avgViews = Math.round(c.posts.reduce((a, p) => a + p.views, 0) / c.posts.length);
    const res = await fetch(`${apiUrl()}/api/analytics/metrics`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ evmAddress: c.evmAddress, followers: c.followers, avgViews, analysis: metrics }),
    });
    if (!res.ok) {
      console.warn(`  [Notice] App rejected the metrics: HTTP ${res.status} ${await res.text()}`);
      continue;
    }
    const stored = await res.json();
    reported++;
    console.log(`  [OK] Stored.${stored.canisterSync ? (stored.canisterSync.ok ? " Synced to ICP canister." : ` Canister sync failed: ${stored.canisterSync.error}`) : ""}`);
  }

  console.log(`\n[Completed] ${reported}/${creators.length} creator(s) updated.\n`);
}

async function main() {
  const everyMin = Number(process.env.ANALYTICS_INTERVAL_MIN);
  const once = async () => runAnalyticsPipeline().catch((e) => console.error(`[Analytics] run failed: ${e?.message || e}`));
  await once();
  if (everyMin > 0) {
    console.log(`Scheduler: re-running every ${everyMin} minute(s).`);
    setInterval(once, everyMin * 60_000);
  }
}

if (require.main === module) {
  main();
}
