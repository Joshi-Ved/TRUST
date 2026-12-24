import { viewWarnings } from "@/lib/audit/analyze";
import type { AuditReport, Snapshot } from "@/lib/audit/types";
import type { Order } from "@/lib/icp-agent";

/** Checks that must be proven, not merely "not disproven", before money moves. */
const REQUIRED = ["author", "date", "target", "product"];

/** True when a report proves that the post is what was agreed: right author, after the deposit, on target, names the product. */
export const isDelivered = (r: AuditReport): boolean =>
  r.checks.every((c) => c.pass !== false) && REQUIRED.every((id) => r.checks.find((c) => c.id === id)?.pass === true);

/** True when a report proves everything a payout needs: delivered, and nothing suggests that the views are not real. */
export const isReleasable = (r: AuditReport): boolean => isDelivered(r) && viewWarnings(r.flags).length === 0;

/** x.com/twitter.com and other URL spellings of one post compare equal by post id. */
export const postKey = (p: { url: string; postId?: string | null }) => p.postId || p.url;

/** Posts already used, or being used, to release another order. Each post can pay once. */
export const usedPostKeys = (orders: Order[], exceptOrderId: string) =>
  new Set(
    orders
      .filter((o) => o.orderId !== exceptOrderId)
      .flatMap((o) => [...(o.claimedPosts ?? []), ...(o.verification?.passed && o.verification.bestPost ? [postKey(o.verification.bestPost)] : [])])
  );

/** Posts whose views looked bought or faked in any order's check, with the reason. A later, cleaner reading does not clear them. */
export const heldPosts = (orders: Order[]) => new Map(orders.flatMap((o) => o.heldPosts ?? []).map((h) => [h.post, h.reason]));

/** Whether a post, under any spelling of its link, is in a set made by `usedPostKeys`. */
export const isUsed = (used: Set<string>, p: Pick<Snapshot, "url" | "postId">) => used.has(postKey(p)) || used.has(p.url);
