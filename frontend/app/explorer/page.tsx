"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loading, Notice, PageHeader, Panel, Stat } from "@/components/ui";
import { api } from "@/lib/api";
import { EXPLORER_URL } from "@/lib/chain";
import type { chainOverview } from "@/lib/server/chainData";
import { cn, formatTime, shortAddress } from "@/lib/utils";

type Overview = Awaited<ReturnType<typeof chainOverview>>;
interface Signer {
  signer: "icp-canister" | "dev-wallet";
}

const TABS = ["Vaults", "Events", "Transactions", "Blocks"] as const;
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const EVENT = { EscrowFunded: "Locked", EscrowReleased: "Paid out", EscrowRefunded: "Refunded", DisputeOpened: "Disputed", DisputeWithdrawn: "Dispute withdrawn", DisputeResolved: "Dispute decided" };

export default function ExplorerPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [signer, setSigner] = useState<Signer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Vaults");

  useEffect(() => {
    const load = () => api<Overview>("/api/blockchain").then((d) => (setData(d), setError(null)), (e) => setError(e.message));
    load();
    api<Signer>("/api/icp/status").then(setSigner, () => {});
    const timer = setInterval(() => document.visibilityState === "visible" && load(), 6000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <PageHeader title="On the chain">Everything the escrow contract has done, read straight from the blockchain.</PageHeader>
      {error && <Notice tone="bad">{error}</Notice>}
      {!data && !error && <Loading label="Reading the chain" />}
      {data && (
        <>
          <Panel className="grid grid-cols-2 gap-5 p-5 lg:grid-cols-4">
            <Stat label="Held by the contract" value={usd(data.contracts.escrowUsdcBalance)} />
            <Stat label="Open vaults" value={data.vaults.filter((v) => ["Funded", "Disputed"].includes(v.status)).length} />
            <Stat label="Latest block" value={data.network.latestBlock.toLocaleString("en-US")} note={data.network.name} />
            <Stat label="Payouts signed by" value={signer ? (signer.signer === "icp-canister" ? "ICP canister" : "Development key") : "Unknown"} note={signer?.signer === "dev-wallet" ? "Configure the canister to change this" : undefined} />
          </Panel>

          <section>
            <div role="tablist" aria-label="Chain data" className="flex flex-wrap gap-1">
              {TABS.map((t) => (
                <button key={t} role="tab" type="button" aria-selected={t === tab} onClick={() => setTab(t)} className={cn("rounded-t px-4 py-2 font-semibold", t === tab ? "bg-panel shadow-[inset_0_3px_0_rgb(var(--flame))]" : "text-ink-soft hover:text-ink")}>
                  {t}
                </button>
              ))}
            </div>
            <Panel className="overflow-x-auto rounded-tl-none">
              {tab === "Vaults" && (
                <Table head={["Order", "Advertiser", "Creator", "Amount", "Locked", "State"]} empty="No money has been locked yet.">
                  {data.vaults.map((v) => (
                    <tr key={v.orderId}>
                      <td className="font-mono text-xs">{v.orderId}</td>
                      <td><Address a={v.advertiser} /></td>
                      <td><Address a={v.creator} /></td>
                      <td>{usd(v.amountUsdc)}</td>
                      <td className="whitespace-nowrap">{formatTime(v.lockedAt)}</td>
                      <td className="font-semibold">{v.status === "Funded" ? "Locked" : v.status === "Released" ? "Paid out" : v.status}</td>
                    </tr>
                  ))}
                </Table>
              )}
              {tab === "Events" && (
                <Table head={["Event", "Order", "Amount", "When", "Transaction"]} empty="The contract has not emitted any events yet.">
                  {data.events.map((e) => (
                    <tr key={e.txHash + e.type}>
                      <td className="font-semibold">{EVENT[e.type]}</td>
                      <td className="font-mono text-xs">{e.orderId}</td>
                      <td>{usd(e.amountUsdc)}</td>
                      <td className="whitespace-nowrap">{formatTime(e.at)}</td>
                      <td><Tx h={e.txHash} /></td>
                    </tr>
                  ))}
                </Table>
              )}
              {tab === "Transactions" && (
                <Table head={["Transaction", "Call", "From", "To", "Block", "Result"]} empty="No transactions in the last 10 blocks.">
                  {data.transactions.map((t) => (
                    <tr key={t.hash}>
                      <td><Tx h={t.hash} /></td>
                      <td className="font-mono text-xs">{t.method}</td>
                      <td><Address a={t.from} /></td>
                      <td><Address a={t.to} /></td>
                      <td>{t.blockNumber}</td>
                      <td className={cn("font-semibold", !t.ok && "text-bad")}>{t.ok ? "Succeeded" : "Failed"}</td>
                    </tr>
                  ))}
                </Table>
              )}
              {tab === "Blocks" && (
                <Table head={["Block", "When", "Transactions", "Gas used", "Hash"]} empty="No blocks.">
                  {data.blocks.map((b) => (
                    <tr key={b.number}>
                      <td className="font-semibold">{b.number}</td>
                      <td className="whitespace-nowrap">{formatTime(b.at)}</td>
                      <td>{b.txCount}</td>
                      <td>{b.gasUsed.toLocaleString("en-US")} ({((100 * b.gasUsed) / b.gasLimit).toFixed(1)}%)</td>
                      <td className="font-mono text-xs">{shortAddress(b.hash ?? "")}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Panel>
          </section>
        </>
      )}
    </>
  );
}

function Table({ head, empty, children }: { head: string[]; empty: string; children: ReactNode[] }) {
  if (!children.length) return <p className="p-6 text-ink-soft">{empty}</p>;
  return (
    <table className="data num">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

const outside = (kind: string, value: string) =>
  EXPLORER_URL ? (
    <a className="link font-mono text-xs" href={`${EXPLORER_URL}/${kind}/${value}`} target="_blank" rel="noreferrer">
      {shortAddress(value)}
    </a>
  ) : (
    <span className="font-mono text-xs" title={value}>
      {shortAddress(value)}
    </span>
  );
const Address = ({ a }: { a: string | null }) => (a ? outside("address", a) : <span className="text-ink-soft">None</span>);
const Tx = ({ h }: { h: string }) => outside("tx", h);
