import { parseTarget } from "./audit/fetchers";
import type { Order, OrderStatus } from "./icp-agent";

/** Every order change a person can ask for. Approval, payout and refund are not here: they follow the chain. */
export type OrderAction =
  | { action: "accept" }
  | { action: "reject"; reason?: string }
  | { action: "submitProof"; liveUrl: string }
  | { action: "dispute"; reason: string }
  | { action: "withdrawDispute" };

export type OrderRole = "advertiser" | "creator";

export class OrderActionError extends Error {}

const RULES: Record<OrderAction["action"], { role: OrderRole; from: OrderStatus["type"][] }> = {
  accept: { role: "creator", from: ["PaymentVerified"] },
  reject: { role: "creator", from: ["PaymentVerified"] },
  submitProof: { role: "creator", from: ["Accepted", "ProofSubmitted"] },
  dispute: { role: "advertiser", from: ["ProofSubmitted"] },
  withdrawDispute: { role: "advertiser", from: ["Disputed"] },
};

export const roleOf = (order: Order, address: string): OrderRole | null =>
  order.advertiserAddress.toLowerCase() === address.toLowerCase()
    ? "advertiser"
    : order.influencerAddress.toLowerCase() === address.toLowerCase()
    ? "creator"
    : null;

const PLATFORM_NAMES = { x: "X / Twitter", youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok" } as const;

/** Applies one action, or throws OrderActionError with the reason it is not allowed. */
export function applyOrderAction(order: Order, input: OrderAction, role: OrderRole, now = Date.now()): Order {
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
    case "dispute": {
      if (!reason(input.reason)) throw new OrderActionError("Say what is wrong with the post.");
      return to({ type: "Disputed", reason: reason(input.reason), proof: order.status.type === "ProofSubmitted" ? order.status : undefined });
    }
    case "withdrawDispute":
      return to((order.status.type === "Disputed" && order.status.proof) || { type: "Accepted" });
  }
}
