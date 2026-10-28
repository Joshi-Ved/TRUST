import { NextResponse } from "next/server";
import { fetchProfile, scanPosts } from "@/lib/audit/profile";
import { analyticsAuthError } from "@/lib/server/analyticsAuth";
import { readInfluencers, scanPlatformOf } from "@/lib/server/influencerStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET: live engagement data for the analytics service. For every registered creator, their public profile is
 * scanned now and the recent posts' public counts are returned (comment text is not public, so only counts).
 * Demo seed creators are skipped: they have no verified account behind them.
 */
export async function GET(req: Request) {
  const denied = analyticsAuthError(req);
  if (denied) return denied;

  const creators = [];
  for (const inf of (await readInfluencers()).filter((i) => i.registered)) {
    const platform = scanPlatformOf(inf.platform);
    if (!platform) continue;
    try {
      const profile = await fetchProfile(platform, inf.handle);
      const posts = (await scanPosts(profile, 2)).filter((p) => p.views !== null && p.views > 0);
      creators.push({
        handle: inf.handle,
        platform: inf.platform,
        evmAddress: inf.evmAddress,
        followers: profile.followers ?? inf.followers,
        posts: posts.map((p) => ({ views: p.views!, likes: p.likes ?? 0, reposts: p.reposts ?? 0, replies: p.replies ?? 0, comments: [] })),
      });
    } catch (e: any) {
      creators.push({ handle: inf.handle, platform: inf.platform, evmAddress: inf.evmAddress, followers: inf.followers, posts: [], error: e?.message || "scan failed" });
    }
  }
  return NextResponse.json({ generatedAt: Date.now(), creators });
}
