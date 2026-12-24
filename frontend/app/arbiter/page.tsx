"use client";

import { OrderCard } from "@/components/orders/OrderCard";
import { Loading, Notice, PageHeader } from "@/components/ui";
import { RequireSignIn } from "@/components/web3/RequireSignIn";
import { useWallet } from "@/components/web3/WalletProvider";
import { useInfluencers } from "@/lib/influencers";
import { roleOf } from "@/lib/orderActions";
import { useOrders } from "@/lib/orders";

/** The arbiter's desk: open disputes with the nearest date first, then the ones that have ended. */
export default function ArbiterPage() {
  const { address } = useWallet();
  const { orders, loaded, error, reload, act } = useOrders();
  const { influencers } = useInfluencers();
  const cases = orders.filter((o) => address && roleOf(o, address) === "arbiter");
  const open = cases.filter((o) => !o.dispute!.outcome).sort((a, b) => a.dispute!.decideBy - b.dispute!.decideBy);
  const ended = cases.filter((o) => o.dispute!.outcome).sort((a, b) => b.dispute!.openedAt - a.dispute!.openedAt);
  const card = (o: (typeof cases)[number]) => (
    <OrderCard key={o.orderId} order={o} role="arbiter" act={act} reload={reload} creator={influencers.find((i) => i.evmAddress.toLowerCase() === o.influencerAddress.toLowerCase())} />
  );

  return (
    <>
      <PageHeader title="Disputes">Orders that an advertiser and a creator could not settle themselves. You decide who gets the money.</PageHeader>
      <RequireSignIn why="Sign in with the arbiter's wallet.">
        {!loaded ? (
          <Loading label="Loading disputes" />
        ) : (
          <>
            {error && <Notice tone="bad">{error}</Notice>}
            <section className="space-y-4">
              <h2>To decide</h2>
              {open.length === 0 && !error && <p className="text-ink-soft">No open disputes for this wallet.</p>}
              {open.map(card)}
            </section>
            {ended.length > 0 && (
              <section className="space-y-4">
                <h2>Ended</h2>
                {ended.map(card)}
              </section>
            )}
          </>
        )}
      </RequireSignIn>
    </>
  );
}
