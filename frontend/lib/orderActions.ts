import { parseTarget } from "./audit/fetchers";
import { CLAIM_GRACE_DAYS } from "./chain";
import type { Order, OrderStatus } from "./icp-agent";

/** Every order change a person can ask for. Approval, payout, refund and disputes are not here: they follow the chain. */
export type OrderAction =
  | { action: "accept" }
  | { action: "reject"; reason?: string }
  | { action: "submitProof"; liveUrl: string }
  | { action: "statement"; text: string };

export type OrderRole = "advertiser" | "creator" | "arbiter";

/** Thrown when an action is not allowed. The message is for the user. */
export class OrderActionError extends Error {}

const RULES: Record<Exclude<OrderAction["action"], "statement">, { role: OrderRole; from: OrderStatus["type"][] }> = {
  accept: { role: "creator", from: ["PaymentVerified"] },
  reject: { role: "creator", from: ["PaymentVerified"] },
  submitProof: { role: "creator", from: ["Accepted", "ProofSubmitted"] },
};
const MAX_STATEMENTS = 10; // from each side

/** What `address` is in this order, or null. The arbiter has a role only in orders that were disputed. */
export function roleOf(order: Order, address: string): OrderRole | null {
  const is = (a?: string) => a?.toLowerCase() === address.toLowerCase();
  return is(order.advertiserAddress) ? "advertiser" : is(order.influencerAddress) ? "creator" : order.dispute && is(order.arbiter) ? "arbiter" : null;
}

const GRACE_MS = CLAIM_GRACE_DAYS * 86_400_000;

/** When the advertiser can take an unpaid deposit back, by the same rule as the contract. Undefined if it is not known. */
export function refundOpensAt(order: Order): number | undefined {
  if (order.dispute && !order.dispute.outcome) return Math.max(order.refundableAt ?? 0, order.dispute.decideBy + GRACE_MS);
  return order.refundableAt;
}

/** Last day to deliver: the refund date without the creator's extra time to collect. */
export const deliverBy = (order: Order): number | undefined => order.refundableAt && order.refundableAt - GRACE_MS;

/** Whether an arbiter is deciding right now, so that neither payout nor refund is possible. */
export const awaitingRuling = (order: Order, now = Date.now()): boolean => !!order.dispute && !order.dispute.outcome && now < order.dispute.decideBy;

const PLATFORM_NAMES = { x: "X / Twitter", youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok", other: "Other" } as const;

/** Applies one action, or throws OrderActionError with the reason it is not allowed. */
export function applyOrderAction(order: Order, input: OrderAction, role: OrderRole, now = Date.now()): Order {
  if (input?.action === "statement") return addStatement(order, input.text, role, now);
  const rule = Object.hasOwn(RULES, input?.action) ? RULES[input.action] : undefined;
  if (!rule) throw new OrderActionError("Unknown action.");
  if (rule.role !== role) throw new OrderActionError(`Only the ${rule.role} can do that.`);
  if (!rule.from.includes(order.status.type)) throw new OrderActionError("This order has moved on. Reload to see its current state.");

  const reason = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 500) : "");
  const to = (status: OrderStatus): Order => ({ ...order, status });
  switch (input.action) {
    case "accept":
      return to({ type: "Accepted" });
    case "reject":
      return to({ type: "Rejected", reason: reason(input.reason) || undefined });
    case "submitProof": {
      // Only links to supported platforms: the server fetches this URL and the other party clicks it.
      const { url, platform } = parseTarget(String(input.liveUrl ?? ""));
      return to({ type: "ProofSubmitted", liveUrl: url.toString(), platform: PLATFORM_NAMES[platform], submittedAt: now });
    }
  }
}

/** Both sides are heard while a dispute is open. The arbiter can also explain the decision afterwards. */
function addStatement(order: Order, value: unknown, by: OrderRole, at: number): Order {
  const text = typeof value === "string" ? value.trim().slice(0, 1000) : "";
  const { dispute } = order;
  if (!text) throw new OrderActionError("Write what the others should know.");
  if (!dispute || (dispute.outcome && by !== "arbiter")) throw new OrderActionError("There is no open dispute about this order.");
  if (dispute.statements.filter((s) => s.by === by).length >= MAX_STATEMENTS) throw new OrderActionError(`You can add at most ${MAX_STATEMENTS} statements.`);
  return { ...order, dispute: { ...dispute, statements: [...dispute.statements, { by, at, text }] } };
}
