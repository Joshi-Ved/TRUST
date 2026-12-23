import type { OrderStatus } from "@/lib/icp-agent";
import { cn } from "@/lib/utils";

const STATIONS = ["Funded", "Accepted", "Posted", "Verified", "Paid"];
const REACHED: Record<OrderStatus["type"], number> = { Created: 0, PaymentVerified: 1, Accepted: 2, ProofSubmitted: 3, Approved: 4, Settled: 5, Disputed: 3, Rejected: 1, Refunded: 1 };
const STOPPED: Partial<Record<OrderStatus["type"], string>> = { Disputed: "Disputed", Rejected: "Declined", Refunded: "Refunded" };

/** Where an order is on its way to payment. Dark = behind it, flame = the leg it is on now. */
export function Lane({ status }: { status: OrderStatus["type"] }) {
  const reached = REACHED[status];
  const stopped = STOPPED[status];
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label="Order progress">
      {STATIONS.map((name, i) => {
        const done = i < reached;
        const now = i === reached;
        return (
          <li key={name} aria-current={now ? "step" : undefined} className="min-w-0">
            <div className={cn("h-3 -skew-x-[24deg] rounded-[1px]", done ? "bg-ink" : now && !stopped ? "bg-flame" : now ? "bg-bad" : "bg-line")} />
            <div className={cn("mt-1.5 truncate pl-0.5 text-xs sm:text-sm", done || now ? "font-semibold text-ink" : "text-ink-soft", now && stopped && "text-bad")}>
              {now && stopped ? stopped : name}
              <span className="sr-only">{done ? ", done" : now ? ", current" : ", not yet"}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
