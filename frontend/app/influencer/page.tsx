"use client";

import { useState } from "react";
import { CreatorInsights } from "@/components/creators/CreatorInsights";
import { ScriptDialog } from "@/components/creators/ScriptDialog";
import { OrderCard } from "@/components/orders/OrderCard";
import { ButtonLink, Loading, Notice, PageHeader, Panel, Stat } from "@/components/ui";
import { RequireSignIn } from "@/components/web3/RequireSignIn";
import { useWallet } from "@/components/web3/WalletProvider";
import type { Order } from "@/lib/icp-agent";
import { useInfluencers } from "@/lib/influencers";
import { roleOf } from "@/lib/orderActions";
import { useOrders } from "@/lib/orders";
import { formatUsdc } from "@/lib/utils";

export default function CreatorPage() {
  const { address } = useWallet();
  const { orders, loaded, error, reload, act } = useOrders();
  const { influencers, loaded: creatorsLoaded } = useInfluencers();
  const [scripting, setScripting] = useState<Order | null>(null);

  const me = address ? influencers.find((i) => i.evmAddress.toLowerCase() === address.toLowerCase()) : undefined;
  const jobs = orders.filter((o) => address && roleOf(o, address) === "creator");
  const sum = (...types: string[]) => formatUsdc(jobs.filter((o) => types.includes(o.status.type)).reduce((a, o) => a + o.amountUsdcRaw, 0));

  return (
    <>
      <PageHeader title={me ? me.handle : "Get paid for posts"} aside={me?.registered && <ButtonLink href="/influencer/onboarding">Update your profile</ButtonLink>}>
        {me ? `${me.platform}. Payments go to the wallet you are signed in with.` : "Every job here is already funded. Post it, reach the agreed views, collect the money."}
      </PageHeader>

      <RequireSignIn why="Sign in with the wallet you want to be paid to.">
        {!loaded || !creatorsLoaded ? (
          <Loading label="Loading your jobs" />
        ) : (
          <>
            {!me && (
              <Panel className="flex flex-wrap items-center justify-between gap-4 p-6">
                <div>
                  <h2>Join as a creator</h2>
                  <p className="mt-1 max-w-xl text-ink-soft">Link your X or YouTube account to this wallet so advertisers can find and book you.</p>
                </div>
                <ButtonLink href="/influencer/onboarding" look="primary">
                  Link your account
                </ButtonLink>
              </Panel>
            )}
            {(me || jobs.length > 0) && (
              <section className="space-y-4">
                <h2>Your jobs</h2>
                {error && <Notice tone="bad">{error}</Notice>}
                {jobs.length > 0 && (
                  <Panel className="grid grid-cols-1 gap-5 p-5 sm:grid-cols-3">
                    <Stat label="Locked for you" value={sum("PaymentVerified", "Accepted", "ProofSubmitted", "Disputed")} />
                    <Stat label="Ready to collect" value={sum("Approved")} />
                    <Stat label="Collected" value={sum("Settled")} />
                  </Panel>
                )}
                {jobs.length === 0 && !error && <p className="text-ink-soft">No jobs yet. When an advertiser books you, the job shows up here with the money already locked.</p>}
                {jobs.map((o) => (
                  <OrderCard key={o.orderId} order={o} role="creator" act={act} reload={reload} onWriteScript={() => setScripting(o)} />
                ))}
              </section>
            )}
            {me && (
              <section className="space-y-4">
                <h2>What advertisers see</h2>
                <Panel className="p-5 sm:p-6">
                  <CreatorInsights creator={me} />
                </Panel>
              </section>
            )}
          </>
        )}
      </RequireSignIn>
      {scripting && <ScriptDialog order={scripting} onClose={() => setScripting(null)} />}
    </>
  );
}
