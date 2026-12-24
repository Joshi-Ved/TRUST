import { DEPLOYMENTS, deploymentOf } from "@/lib/chain";
import type { Dispute, Order } from "@/lib/icp-agent";
import { escrowEvents, type EscrowEvent } from "./chainData";
import { readEscrow, type EscrowRecord } from "./evm";
import { sameAddress } from "./http";
import { patchOrder, readOrders } from "./orderStore";

/**
 * Copies what happened to a deposit on the chain into the app's record of the order. Payouts, refunds and disputes are
 * transactions that people send from their own wallets, so the contract is always right and the record only follows it.
 */

/** The order as it should be recorded, given its deposit. `payout` is the payout transaction, `ruled` whether the arbiter decided. */
export function followDeposit(o: Order, d: EscrowRecord, { payout, ruled }: { payout?: string; ruled: boolean }): Order {
  const ended = (outcome: Dispute["outcome"]) => (o.dispute && !o.dispute.outcome ? { ...o.dispute, outcome } : o.dispute);
  const { status } = o;
  switch (d.state) {
    case "Released":
      return status.type === "Settled" ? o : { ...o, status: { type: "Settled", txHash: payout }, dispute: ended(ruled ? "creator" : "undecided") };
    case "Refunded":
      return status.type === "Refunded" ? o : { ...o, status: { type: "Refunded" }, dispute: ended(ruled ? "advertiser" : "undecided") };
    case "Disputed":
      // The same dispute can already be past its status here: a payout may be signed after the arbiter's time ran out.
      if (!d.dispute || o.dispute?.openedAt === d.dispute.openedAt) return o;
      return {
        ...o,
        status: { type: "Disputed", previous: status.type === "Disputed" ? status.previous : status },
        dispute: {
          openedBy: sameAddress(d.dispute.openedBy, o.advertiserAddress) ? "advertiser" : "creator",
          openedAt: d.dispute.openedAt,
          decideBy: d.dispute.decideBy,
          statements: o.dispute?.statements ?? [],
        },
      };
    case "Funded":
      return { ...o, refundableAt: d.refundableAt, dispute: ended("withdrawn"), status: status.type === "Disputed" ? status.previous : status };
    default:
      return o;
  }
}

/** Brings one order up to date with the chain and returns it. */
export async function syncOrder(order: Order): Promise<Order> {
  const { escrow } = deploymentOf(order);
  const deposit = await readEscrow(order.orderId, escrow);
  let events = await escrowEvents();
  const find = (type: EscrowEvent["type"]) => events.find((e) => e.type === type && e.orderId === order.orderId && e.escrow === escrow);
  // The first call may join a scan that started before the last transaction was mined; the second one is certainly newer.
  if (["Released", "Refunded"].includes(deposit.state) && !find("EscrowReleased") && !find("EscrowRefunded")) events = await escrowEvents();
  const seen = { payout: find("EscrowReleased")?.txHash, ruled: !!find("DisputeResolved") };
  return patchOrder(order.orderId, (o) => followDeposit(o, deposit, seen));
}

/**
 * Finds disputes that were opened on the chain without the app being told, for example because the tab was closed. The
 * arbiter's list has to be complete, since a dispute nobody looks at is decided by the clock.
 */
export async function syncDisputes(): Promise<void> {
  const latest = new Map<string, EscrowEvent>();
  for (const e of await escrowEvents()) if (e.type.startsWith("Dispute")) latest.set(`${e.escrow}:${e.orderId}`, e);
  for (const o of await readOrders()) {
    const last = latest.get(`${deploymentOf(o).escrow}:${o.orderId}`);
    if (last?.type === "DisputeOpened" && o.dispute?.openedAt !== last.at) await syncOrder(o);
  }
}

/** Whether a wallet is the arbiter of any contract this app works with. */
export const isArbiter = (address: string): boolean => DEPLOYMENTS.some((d) => sameAddress(d.arbiter, address));
