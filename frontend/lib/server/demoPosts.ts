import { id as keccakId } from "ethers";
import type { Snapshot } from "@/lib/audit/types";
import type { InfluencerProfile } from "@/lib/icp-agent";

export const DEMO_SOURCE = "Simulated post (local demo creator)";

/**
 * Posts for the local demo creators, who have no real account to scan. Same creator, same posts: numbers come from a
 * hash. With `after`, the newest post falls just after that time and names `product`, so a demo order can be verified.
 */
export function demoPosts(inf: InfluencerProfile, hashtag: string, after?: number, product = "", now = Date.now()): Snapshot[] {
  const handle = inf.handle.replace(/^@/, "");
  return Array.from({ length: 20 }, (_, i) => {
    const seed = parseInt(keccakId(`${handle}:${i}`).slice(2, 10), 16) / 0xffffffff;
    const views = Math.round(inf.avgViews * (i === 0 ? 1.15 : 0.6 + seed * 0.9));
    const likes = Math.round(views * (inf.engagementRateBps / 10_000) * (0.7 + seed * 0.6));
    const id = BigInt(keccakId(`${handle}:post:${i}:${i === 0 ? after ?? 0 : 0}`).slice(0, 16)).toString();
    return {
      fetchedAt: now,
      platform: "x",
      source: DEMO_SOURCE,
      url: `https://x.com/${handle}/status/${id}`,
      postId: id,
      author: handle,
      authorFollowers: inf.followers,
      text: i === 0 ? `Sponsored: ${product ? `trying out ${product}` : "a look at how escrow protects creator deals"}. #${hashtag} #ad` : `Demo post ${20 - i} from ${inf.handle}`,
      postedAt: i === 0 && after ? Math.max(after, Math.min(now, after + 60_000)) : now - i * 2 * 86_400_000,
      views,
      likes,
      reposts: Math.round(likes * 0.18),
      replies: Math.round(likes * 0.09),
    };
  });
}
