import type { AuditReport, Snapshot } from "@/lib/audit/types";
import type { Order } from "@/lib/icp-agent";

/** Checks that must be proven, not merely "not disproven", before money moves. */
const REQUIRED = ["author", "date", "target"];

export const isReleasable = (r: AuditReport): boolean =>
  r.verdict === "verified" && REQUIRED.every((id) => r.checks.find((c) => c.id === id)?.pass === true);

/** x.com/twitter.com and other URL spellings of one post compare equal by post id. */
export const postKey = (p: { url: string; postId?: string | null }) => p.postId || p.url;

/** Posts already used to release another order. Each post can pay once. */
export const usedPostKeys = (orders: Order[], exceptOrderId: string) =>
  new Set(
    orders
      .filter((o) => o.orderId !== exceptOrderId && o.verification?.passed && o.verification.bestPost)
      .map((o) => postKey(o.verification!.bestPost!))
  );

export const isUsed = (used: Set<string>, p: Pick<Snapshot, "url" | "postId">) => used.has(postKey(p)) || used.has(p.url);
