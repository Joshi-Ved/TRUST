import { NextResponse } from "next/server";
import { anomalyFlags } from "@/lib/audit/analyze";
import { HttpError, rateLimit, route, sameAddress } from "@/lib/server/http";
import { readInfluencers } from "@/lib/server/influencerStore";
import { postsOf } from "@/lib/server/postStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?address=: the public counters behind a creator's numbers, oldest post first. Drives the creator charts. */
export const GET = route(async (req) => {
  rateLimit(req, "creator-posts", 60);
  const address = new URL(req.url).searchParams.get("address") ?? "";
  const inf = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, address));
  if (!inf) throw new HttpError(404, "No creator with that wallet.");
  const posts = (await postsOf(inf)).filter((p) => p.postedAt !== null).sort((a, b) => a.postedAt! - b.postedAt!);
  return NextResponse.json({
    simulated: !!inf.demo,
    posts: posts.slice(-60).map((p) => ({
      url: inf.demo ? null : p.url,
      text: p.text.slice(0, 140),
      postedAt: p.postedAt,
      views: p.views,
      likes: p.likes,
      flags: anomalyFlags(p, []).map((f) => f.message),
    })),
  });
});
