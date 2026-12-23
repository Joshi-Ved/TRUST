import { NextResponse } from "next/server";
import { detectNiche } from "@/lib/ai/niches";
import { analyzeStyle } from "@/lib/ai/style";
import { fetchProfile, scanPosts } from "@/lib/audit/profile";
import { HttpError, rateLimit, requireSession, route } from "@/lib/server/http";
import { profileFromScan } from "@/lib/server/influencerStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?platform=x|youtube&handle=: what we measure on a public profile, shown to the creator before they register. */
export const GET = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "preview", 10, me);
  const q = new URL(req.url).searchParams;
  const platform = q.get("platform");
  if (platform !== "x" && platform !== "youtube") throw new HttpError(400, "Choose X or YouTube.");
  let profile, posts;
  try {
    profile = await fetchProfile(platform, (q.get("handle") ?? "").slice(0, 200));
    posts = await scanPosts(profile, 2);
  } catch (e: any) {
    throw new HttpError(422, e?.message || "Could not read that profile.");
  }
  const stats = profileFromScan(profile, me, posts);
  return NextResponse.json({
    handle: profile.handle,
    name: profile.name,
    profileUrl: profile.profileUrl,
    followers: profile.followers,
    medianViews: stats.avgViews,
    engagementRateBps: stats.engagementRateBps,
    postsSampled: stats.registered?.postsSampled ?? 0,
    detectedNiche: detectNiche(posts.map((p) => p.text))?.id ?? null,
    style: analyzeStyle(posts)?.summary ?? [],
  });
});
