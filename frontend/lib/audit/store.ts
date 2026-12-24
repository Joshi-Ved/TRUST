import { readJson, updateJson } from "@/lib/server/jsonStore";
import type { AuditReport, Snapshot } from "./types";

const FILE = "audits.json";
const MAX_ORDER_REPORTS = 1000;
const MAX_OTHER_REPORTS = 200;
const MAX_HISTORY = 20; // each report carries its history, so without a cap the file grows with the square of the audits

type PostRef = Pick<Snapshot, "platform" | "postId" | "url">;
const samePost = (a: PostRef, b: PostRef) => a.platform === b.platform && (a.postId && b.postId ? a.postId === b.postId : a.url === b.url);

/**
 * Looks up earlier readings of posts, oldest first. Reads the file once for any number of posts. Posts are matched by id,
 * because one post has many links (x.com, twitter.com, ?s=20) and a different link must not hide a drop in its views.
 */
export async function snapshotHistory(): Promise<(post: PostRef) => Snapshot[]> {
  const seen = (await readJson<AuditReport[]>(FILE, [])).flatMap((r) => (r.snapshot ? [r.snapshot] : [])).sort((a, b) => a.fetchedAt - b.fetchedAt);
  return (post) => withoutRepeats(seen.filter((s) => samePost(s, post))).slice(-MAX_HISTORY);
}

const same = (a: Snapshot, b: Snapshot) => a.views !== null && b.views !== null && Math.abs(a.views - b.views) <= a.views * 0.05;

/**
 * Keeps only the first and last of a run of readings with about the same views. Otherwise someone could audit a post over and
 * over after a jump until the reading from before the jump no longer fits in the history.
 */
function withoutRepeats(readings: Snapshot[]): Snapshot[] {
  const kept: Snapshot[] = [];
  for (const r of readings) {
    const [a, b] = kept.slice(-2);
    if (b && same(a, b) && same(a, r)) kept[kept.length - 1] = r;
    else kept.push(r);
  }
  return kept;
}

/** Audits without an order are open to anyone, so they are trimmed separately and cannot push out the evidence for a payout. */
export const saveReport = (report: AuditReport) =>
  updateJson<AuditReport[]>(FILE, [], (all) => {
    const next = [...all, report];
    const keep = new Set([...next.filter((r) => r.orderId).slice(-MAX_ORDER_REPORTS), ...next.filter((r) => !r.orderId).slice(-MAX_OTHER_REPORTS)]);
    return next.filter((r) => keep.has(r));
  });

/** Reports made for one order, newest first. */
export async function reportsFor(orderId: string): Promise<AuditReport[]> {
  return (await readJson<AuditReport[]>(FILE, [])).filter((r) => r.orderId === orderId).sort((a, b) => b.generatedAt - a.generatedAt);
}
