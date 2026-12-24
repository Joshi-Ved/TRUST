"use client";

import { useEffect, useMemo, useState } from "react";
import { FundDialog } from "@/components/orders/FundDialog";
import { OrderCard } from "@/components/orders/OrderCard";
import { Button, Loading, Notice, PageHeader, Panel, Stat } from "@/components/ui";
import { RequireSignIn } from "@/components/web3/RequireSignIn";
import { useWallet } from "@/components/web3/WalletProvider";
import { nicheById } from "@/lib/ai/niches";
import { recoverOrders } from "@/lib/createOrder";
import type { InfluencerProfile, Order } from "@/lib/icp-agent";
import { authenticity, useInfluencers } from "@/lib/influencers";
import { roleOf } from "@/lib/orderActions";
import { useOrders } from "@/lib/orders";
import { compact, formatUsdc } from "@/lib/utils";

const SORTS: Record<string, (i: InfluencerProfile) => number> = { "Typical views": (i) => i.avgViews, Engagement: (i) => i.engagementRateBps, Followers: (i) => i.followers, Authenticity: authenticity };
const VERIFIABLE = ["X / Twitter", "YouTube"];
const total = (orders: Order[]) => formatUsdc(orders.reduce((a, o) => a + o.amountUsdcRaw, 0));

export default function AdvertiserPage() {
  const { address } = useWallet();
  const { orders, loaded, error, reload, act } = useOrders();
  const { influencers, loaded: creatorsLoaded, error: creatorsError } = useInfluencers();
  const [booking, setBooking] = useState<InfluencerProfile | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("Typical views");

  useEffect(() => {
    if (address) recoverOrders(address).then((n) => {
      if (!n) return;
      setMessage("An order from an interrupted deposit has been recovered.");
      reload();
    });
  }, [address, reload]);

  const mine = orders.filter((o) => address && roleOf(o, address) === "advertiser");
  const is = (...types: string[]) => mine.filter((o) => types.includes(o.status.type));
  const shown = useMemo(
    () => influencers.filter((i) => `${i.handle} ${i.platform} ${nicheById(i.niche)?.label ?? ""}`.toLowerCase().includes(search.trim().toLowerCase())).sort((a, b) => SORTS[sort](b) - SORTS[sort](a)),
    [influencers, search, sort]
  );

  return (
    <>
      <PageHeader title="Book a creator">Choose who posts and how many views it must reach. The money is locked now and released when the count is real.</PageHeader>

      {message && (
        <Notice tone="good" onClose={() => setMessage(null)}>
          {message}
        </Notice>
      )}

      <section className="space-y-4">
        <h2>Your orders</h2>
        <RequireSignIn why="Sign in to see your orders and book a creator.">
          {!loaded ? (
            <Loading label="Loading orders" />
          ) : (
            <>
              {error && <Notice tone="bad">{error}</Notice>}
              {mine.length > 0 && (
                <Panel className="grid grid-cols-1 gap-5 p-5 sm:grid-cols-3">
                  <Stat label="Locked in escrow" value={total(mine.filter((o) => !["Settled", "Refunded"].includes(o.status.type)))} />
                  <Stat label="In progress" value={is("PaymentVerified", "Accepted", "ProofSubmitted").length} />
                  <Stat label="Paid out" value={total(is("Settled"))} />
                </Panel>
              )}
              {mine.length === 0 && !error && <p className="text-ink-soft">No orders yet. Pick a creator below to book your first post.</p>}
              {mine.map((o) => (
                <OrderCard key={o.orderId} order={o} role="advertiser" act={act} reload={reload} creator={influencers.find((i) => i.evmAddress.toLowerCase() === o.influencerAddress.toLowerCase())} />
              ))}
            </>
          )}
        </RequireSignIn>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2>Creators</h2>
          <div className="flex flex-wrap gap-2">
            <input className="control sm:!w-56" type="search" aria-label="Search creators" placeholder="Name, platform or topic" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="control sm:!w-48" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
              {Object.keys(SORTS).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>
        {creatorsError && <Notice tone="bad">{creatorsError}</Notice>}
        {!creatorsLoaded ? (
          <Loading label="Loading creators" />
        ) : (
          <Panel className="divide-y divide-line">
            {shown.length === 0 && !creatorsError && <p className="p-6 text-ink-soft">{influencers.length ? "No creator matches that search." : "No creators have registered yet. They join from the Create page."}</p>}
            {shown.map((i) => (
              <div key={`${i.platform}:${i.handle}`} className="grid items-center gap-x-6 gap-y-3 p-4 sm:p-5 md:grid-cols-[1.4fr_repeat(4,1fr)_auto]">
                <div className="min-w-0">
                  <div className="truncate font-bold">{i.handle}</div>
                  <div className="text-sm text-ink-soft">
                    {i.platform}
                    {i.demo && ", demo"}
                    {i.registered && (
                      <>
                        {", "}
                        <a className="link" href={i.registered.profileUrl} target="_blank" rel="noopener noreferrer">
                          profile
                        </a>
                      </>
                    )}
                  </div>
                </div>
                <div className="contents max-md:grid max-md:grid-cols-2 max-md:gap-3">
                  <Stat label="Typical views" value={compact(i.avgViews)} />
                  <Stat label="Engagement" value={`${(i.engagementRateBps / 100).toFixed(1)}%`} />
                  <Stat label="Followers" value={i.followers ? compact(i.followers) : "Hidden"} />
                  <Stat label="Authenticity" value={`${authenticity(i)}`} />
                </div>
                {i.demo || VERIFIABLE.includes(i.platform) ? <Button onClick={() => setBooking(i)}>Book</Button> : <span className="text-sm text-ink-soft">Views not public</span>}
              </div>
            ))}
          </Panel>
        )}
        <p className="text-sm text-ink-soft">Views and engagement are measured from public posts. Authenticity is 100 minus the warning signs found in them.{influencers.some((i) => i.demo) && " The demo creators' numbers are made up for trying the app."}</p>
      </section>

      <FundDialog
        creator={booking}
        onClose={() => setBooking(null)}
        onFunded={(m) => {
          setBooking(null);
          setMessage(m);
          reload();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
    </>
  );
}
