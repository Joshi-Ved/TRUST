import { hexlify, randomBytes } from "ethers";
import { api, ApiError } from "./api";
import type { Order } from "./icp-agent";

/** Unpredictable, so nobody can take an id first, and short enough for the contract's 31-byte limit. */
export const newOrderId = () => `ord_${hexlify(randomBytes(10)).slice(2)}`;

export interface Terms {
  orderId: string;
  targetViews: number;
  brief: { productName: string; keyMessage: string; link: string; mention: string };
}

/**
 * The deposit is on the chain before the app server knows about the order. The terms are therefore kept in this browser
 * from just before the deposit until the server has them, so a closed tab or a server error cannot strand the money.
 */
const KEY = "trust.pendingOrders";
type Pending = Terms & { owner: string; savedAt: number };
const GIVE_UP_MS = 24 * 60 * 60 * 1000;

const read = (): Pending[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const write = (list: Pending[]) => localStorage.setItem(KEY, JSON.stringify(list));
/** Keeps an order's terms in this browser until the server has them. */
export const rememberTerms = (owner: string, t: Terms) => write([...read(), { ...t, owner: owner.toLowerCase(), savedAt: Date.now() }]);
/** Drops the kept terms of one order. */
export const forgetTerms = (orderId: string) => write(read().filter((p) => p.orderId !== orderId));

/** Saves the terms of a funded order on the server. Null if the server already had them. */
export async function recordOrder({ orderId, targetViews, brief }: Terms): Promise<Order | null> {
  try {
    const order = await api<Order>("/api/orders", { method: "POST", body: { orderId, targetViews, brief } });
    forgetTerms(orderId);
    return order;
  } catch (e) {
    if (e instanceof ApiError && /already recorded/.test(e.message)) {
      forgetTerms(orderId);
      return null;
    }
    throw e;
  }
}

/** Sends any orders left over from an interrupted deposit. Returns how many were recovered. */
export async function recoverOrders(owner: string): Promise<number> {
  let recovered = 0;
  for (const p of read().filter((x) => x.owner === owner.toLowerCase())) {
    try {
      if (await recordOrder(p)) recovered++;
    } catch (e) {
      // No deposit yet: it may still be confirming, or the person rejected it in their wallet. Give up only when the
      // server has looked and found none. After any other failure the money may be locked, and these terms are the only
      // record of the order.
      if (e instanceof ApiError && e.status === 409 && Date.now() - p.savedAt > GIVE_UP_MS) forgetTerms(p.orderId);
    }
  }
  return recovered;
}
