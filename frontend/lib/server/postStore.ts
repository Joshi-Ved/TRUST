import type { Snapshot } from "@/lib/audit/types";
import type { InfluencerProfile } from "@/lib/icp-agent";
import { CAMPAIGN_HASHTAG } from "@/lib/icp-agent";
import { demoPosts } from "./demoPosts";
import { readJson, updateJson } from "./jsonStore";

const FILE = "posts.json";
const KEEP = 200;

const keyOf = (inf: Pick<InfluencerProfile, "platform" | "handle">) => `${inf.platform}:${inf.handle}`.toLowerCase();

/** Keeps the latest public counters of each post we scan, which is what the data warehouse and charts are built from. */
export const recordPosts = (inf: Pick<InfluencerProfile, "platform" | "handle">, posts: Snapshot[]) =>
  updateJson<Record<string, Snapshot[]>>(FILE, {}, (all) => {
    const byId = new Map((all[keyOf(inf)] ?? []).map((p) => [p.postId ?? p.url, p]));
    for (const p of posts) byId.set(p.postId ?? p.url, p);
    const latest = [...byId.values()].sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)).slice(0, KEEP);
    return { ...all, [keyOf(inf)]: latest };
  });

/** A creator's posts as last scanned, newest first. Demo creators have generated ones. */
export async function postsOf(inf: InfluencerProfile): Promise<Snapshot[]> {
  if (inf.demo) return demoPosts(inf, CAMPAIGN_HASHTAG);
  return (await readJson<Record<string, Snapshot[]>>(FILE, {}))[keyOf(inf)] ?? [];
}
