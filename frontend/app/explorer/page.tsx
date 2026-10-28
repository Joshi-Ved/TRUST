"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Box,
  CheckCircle2,
  Copy,
  ExternalLink,
  Layers,
  Lock,
  RefreshCw,
  ShieldCheck,
  Zap,
  ArrowRight,
  Clock,
  Sparkles,
  FileCode,
  DollarSign,
  Search,
} from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { formatAddress, formatUsdc } from "@/lib/utils";

interface BlockchainData {
  network: {
    name: string;
    chainId: number;
    rpcUrl: string;
    latestBlock: number;
  };
  contracts: {
    escrow: string;
    usdc: string;
    icpSigner: string;
    escrowUsdcBalance: string;
  };
  blocks: Array<{
    number: number;
    hash: string;
    timestamp: number;
    txCount: number;
    gasUsed: string;
    gasLimit: string;
  }>;
  transactions: Array<{
    hash: string;
    blockNumber: number;
    from: string;
    to: string;
    value: string;
    gasLimit: string;
    method: string;
    status: string;
  }>;
  events: Array<{
    type: string;
    txHash: string;
    blockNumber: number;
    orderId: string;
    advertiser?: string;
    beneficiary?: string;
    amount?: string;
    signer?: string;
  }>;
  escrowVaults: Array<{
    orderId: string;
    advertiser: string;
    influencer: string;
    amountUsdc: string;
    lockTimestamp: number;
    timeoutDuration: number;
    status: string;
    statusCode: number;
  }>;
}

export default function ExplorerPage() {
  const [data, setData] = useState<BlockchainData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"escrows" | "events" | "blocks" | "txs">("escrows");
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedTx, setSelectedTx] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const fetchData = async () => {
    try {
      const res = await fetch("/api/blockchain");
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || `HTTP ${res.status}`);
      }
      const json = await res.json();
      setData(json);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "Failed to connect to local blockchain");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    if (!autoRefresh) return;
    const interval = setInterval(fetchData, 3000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(null), 1500);
  };

  return (
    <div className="min-h-screen text-gray-100 flex flex-col bg-[#07090e]">
      <Navbar />

      <main className="max-w-[1400px] w-full mx-auto px-6 py-8 space-y-8 flex-1">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-white flex items-center gap-2">
                <Box className="h-6 w-6 text-cyan-400" />
                Local Blockchain Explorer
              </h1>
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                {data?.network?.name ?? "Localhost:8545"} (Chain {data?.network?.chainId ?? 31337})
              </span>
            </div>
            <p className="text-xs text-gray-400 font-mono">
              Live on-chain state, block timeline, smart escrow vaults & event logs directly from Hardhat JSON-RPC.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setAutoRefresh(!autoRefresh)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono flex items-center gap-1.5 border transition-all ${
                autoRefresh
                  ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                  : "bg-white/[0.04] border-white/10 text-gray-400"
              }`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${autoRefresh ? "animate-spin" : ""}`} />
              {autoRefresh ? "Auto-refresh: 3s" : "Auto-refresh: Off"}
            </button>
            <button
              onClick={() => {
                setLoading(true);
                fetchData();
              }}
              className="px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-mono text-gray-200"
            >
              Refresh now
            </button>
          </div>
        </div>

        {error && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono flex items-center gap-2">
            <span>⚠</span>
            <span>{error}</span>
          </div>
        )}

        {/* Protocol Network Stat Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="glass-panel p-5 rounded-xl border border-white/10 bg-[#0e111a]/80 space-y-2">
            <div className="flex items-center justify-between text-xs text-gray-400 font-mono">
              <span>LATEST BLOCK</span>
              <Layers className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="text-2xl font-bold text-white font-mono">
              #{data?.network?.latestBlock ?? "–"}
            </div>
            <div className="text-[11px] text-gray-400 font-mono">Automined on local chain</div>
          </div>

          <div className="glass-panel p-5 rounded-xl border border-white/10 bg-[#0e111a]/80 space-y-2">
            <div className="flex items-center justify-between text-xs text-gray-400 font-mono">
              <span>ESCROW VAULT BALANCE</span>
              <Lock className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-bold text-emerald-400 font-mono">
              {data?.contracts?.escrowUsdcBalance ? Number(data.contracts.escrowUsdcBalance).toLocaleString() : "0"} USDC
            </div>
            <div className="text-[11px] text-gray-400 font-mono">Secured in TrustEscrow.sol</div>
          </div>

          <div className="glass-panel p-5 rounded-xl border border-white/10 bg-[#0e111a]/80 space-y-2">
            <div className="flex items-center justify-between text-xs text-gray-400 font-mono">
              <span>ESCROW CONTRACT</span>
              <FileCode className="h-4 w-4 text-purple-400" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white font-mono break-all">
                {data?.contracts?.escrow ? formatAddress(data.contracts.escrow) : "–"}
              </span>
              {data?.contracts?.escrow && (
                <button
                  onClick={() => copy(data.contracts.escrow)}
                  className="text-gray-400 hover:text-white"
                  title="Copy contract address"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="text-[11px] text-purple-400/80 font-mono">t-ECDSA gated settlement</div>
          </div>

          <div className="glass-panel p-5 rounded-xl border border-white/10 bg-[#0e111a]/80 space-y-2">
            <div className="flex items-center justify-between text-xs text-gray-400 font-mono">
              <span>MOCK USDC TOKEN</span>
              <DollarSign className="h-4 w-4 text-amber-400" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white font-mono break-all">
                {data?.contracts?.usdc ? formatAddress(data.contracts.usdc) : "–"}
              </span>
              {data?.contracts?.usdc && (
                <button
                  onClick={() => copy(data.contracts.usdc)}
                  className="text-gray-400 hover:text-white"
                  title="Copy token address"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="text-[11px] text-gray-400 font-mono">ERC-20 (6 decimals)</div>
          </div>
        </section>

        {/* Tab Navigation */}
        <div className="flex items-center gap-2 border-b border-white/10 pb-2">
          {[
            { id: "escrows", label: "Smart Escrows", count: data?.escrowVaults?.length || 0 },
            { id: "events", label: "Contract Events", count: data?.events?.length || 0 },
            { id: "blocks", label: "Mined Blocks", count: data?.blocks?.length || 0 },
            { id: "txs", label: "Transactions", count: data?.transactions?.length || 0 },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as any)}
              className={`px-4 py-2 rounded-lg text-xs font-mono font-medium transition-all flex items-center gap-2 ${
                activeTab === t.id
                  ? "bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 shadow-sm"
                  : "text-gray-400 hover:text-white hover:bg-white/[0.04]"
              }`}
            >
              <span>{t.label}</span>
              <span className="px-1.5 py-0.2 rounded bg-white/10 text-[10px] text-gray-300 font-sans">
                {t.count}
              </span>
            </button>
          ))}
        </div>

        {/* Tab 1: Smart Escrows Vaults */}
        {activeTab === "escrows" && (
          <section className="space-y-4">
            <div className="text-sm text-gray-300 font-medium flex items-center justify-between">
              <span>On-Chain Escrow Deposits (queried from `TrustEscrow.getEscrowDetails`)</span>
              <span className="text-xs text-gray-500 font-mono">Status: 1 = Funded | 2 = Released | 3 = Refunded</span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#0e111a]/90">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-white/[0.04] text-gray-400 border-b border-white/10 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="p-3.5">Order ID</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5">Amount (USDC)</th>
                    <th className="p-3.5">Advertiser (Payer)</th>
                    <th className="p-3.5">Beneficiary (Creator)</th>
                    <th className="p-3.5">Lock Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data?.escrowVaults?.map((v) => (
                    <tr key={v.orderId} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-3.5 font-bold text-white flex items-center gap-2">
                        <span>{v.orderId}</span>
                        <button onClick={() => copy(v.orderId)} className="text-gray-500 hover:text-white">
                          <Copy className="h-3 w-3" />
                        </button>
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            v.status === "Released"
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                              : v.status === "Funded"
                              ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                              : v.status === "Refunded"
                              ? "bg-purple-500/10 border-purple-500/30 text-purple-300"
                              : "bg-gray-500/10 border-gray-500/30 text-gray-400"
                          }`}
                        >
                          {v.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-white font-semibold tabular-nums">
                        {v.amountUsdc} USDC
                      </td>
                      <td className="p-3.5 text-gray-300">
                        <span title={v.advertiser}>{formatAddress(v.advertiser)}</span>
                      </td>
                      <td className="p-3.5 text-gray-300">
                        <span title={v.influencer}>{formatAddress(v.influencer)}</span>
                      </td>
                      <td className="p-3.5 text-gray-400 text-[11px]">
                        {v.lockTimestamp ? new Date(v.lockTimestamp).toLocaleString() : "–"}
                      </td>
                    </tr>
                  ))}
                  {(!data?.escrowVaults || data.escrowVaults.length === 0) && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-gray-500">
                        No active escrows on chain yet. Create an order in Advertiser portal!
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 2: Contract Events */}
        {activeTab === "events" && (
          <section className="space-y-4">
            <div className="text-sm text-gray-300 font-medium">
              Emitted Smart Contract Events (`TrustEscrow`)
            </div>

            <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#0e111a]/90">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-white/[0.04] text-gray-400 border-b border-white/10 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="p-3.5">Event</th>
                    <th className="p-3.5">Block</th>
                    <th className="p-3.5">Order ID</th>
                    <th className="p-3.5">Amount</th>
                    <th className="p-3.5">Recipient / Advertiser</th>
                    <th className="p-3.5">Tx Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data?.events?.map((ev, idx) => (
                    <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-3.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            ev.type === "EscrowReleased"
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                              : "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                          }`}
                        >
                          {ev.type}
                        </span>
                      </td>
                      <td className="p-3.5 text-white">#{ev.blockNumber}</td>
                      <td className="p-3.5 text-cyan-300 font-bold">{ev.orderId}</td>
                      <td className="p-3.5 text-white tabular-nums">{ev.amount} USDC</td>
                      <td className="p-3.5 text-gray-300">
                        {ev.beneficiary ? formatAddress(ev.beneficiary) : ev.advertiser ? formatAddress(ev.advertiser) : "–"}
                      </td>
                      <td className="p-3.5 text-gray-400">
                        <span title={ev.txHash}>{formatAddress(ev.txHash)}</span>
                      </td>
                    </tr>
                  ))}
                  {(!data?.events || data.events.length === 0) && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-gray-500">
                        No events emitted yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 3: Mined Blocks */}
        {activeTab === "blocks" && (
          <section className="space-y-4">
            <div className="text-sm text-gray-300 font-medium">Recent Hardhat Mined Blocks</div>
            <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#0e111a]/90">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-white/[0.04] text-gray-400 border-b border-white/10 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="p-3.5">Block #</th>
                    <th className="p-3.5">Block Hash</th>
                    <th className="p-3.5">Transactions</th>
                    <th className="p-3.5">Gas Used</th>
                    <th className="p-3.5">Mined At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data?.blocks?.map((b) => (
                    <tr key={b.number} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-3.5 font-bold text-cyan-400">#{b.number}</td>
                      <td className="p-3.5 text-gray-300 font-mono">{formatAddress(b.hash)}</td>
                      <td className="p-3.5 text-white font-semibold">{b.txCount} txs</td>
                      <td className="p-3.5 text-gray-400 tabular-nums">{Number(b.gasUsed).toLocaleString()}</td>
                      <td className="p-3.5 text-gray-400 text-[11px]">{new Date(b.timestamp).toLocaleTimeString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 4: Transactions Feed */}
        {activeTab === "txs" && (
          <section className="space-y-4">
            <div className="text-sm text-gray-300 font-medium">Recent On-Chain Transactions</div>
            <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#0e111a]/90">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-white/[0.04] text-gray-400 border-b border-white/10 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="p-3.5">Tx Hash</th>
                    <th className="p-3.5">Method</th>
                    <th className="p-3.5">Block</th>
                    <th className="p-3.5">From</th>
                    <th className="p-3.5">To</th>
                    <th className="p-3.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data?.transactions?.map((tx) => (
                    <tr
                      key={tx.hash}
                      onClick={() => setSelectedTx(tx)}
                      className="hover:bg-white/[0.03] transition-colors cursor-pointer"
                    >
                      <td className="p-3.5 text-cyan-400 font-bold">{formatAddress(tx.hash)}</td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/10 text-white font-semibold">
                          {tx.method}
                        </span>
                      </td>
                      <td className="p-3.5 text-white">#{tx.blockNumber}</td>
                      <td className="p-3.5 text-gray-300">{formatAddress(tx.from)}</td>
                      <td className="p-3.5 text-gray-300">{tx.to ? formatAddress(tx.to) : "Contract Creation"}</td>
                      <td className="p-3.5">
                        <span className="text-emerald-400 font-semibold">{tx.status}</span>
                      </td>
                    </tr>
                  ))}
                  {(!data?.transactions || data.transactions.length === 0) && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-gray-500">
                        No transactions recorded in recent blocks yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {/* Transaction Details Modal */}
      {selectedTx && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 backdrop-blur-sm"
          onClick={() => setSelectedTx(null)}
        >
          <div
            className="w-full max-w-xl rounded-2xl bg-[#14161c] border border-white/10 p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Box className="h-5 w-5 text-cyan-400" />
                Transaction Details
              </h3>
              <button onClick={() => setSelectedTx(null)} className="text-gray-400 hover:text-white">
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs font-mono">
              <div>
                <div className="text-gray-400 mb-1">TX HASH</div>
                <div className="p-2 rounded bg-white/[0.04] text-white break-all flex items-center justify-between">
                  <span>{selectedTx.hash}</span>
                  <button onClick={() => copy(selectedTx.hash)} className="text-cyan-400 hover:text-white shrink-0 ml-2">
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-gray-400 mb-1">BLOCK</div>
                  <div className="p-2 rounded bg-white/[0.04] text-white">#{selectedTx.blockNumber}</div>
                </div>
                <div>
                  <div className="text-gray-400 mb-1">STATUS</div>
                  <div className="p-2 rounded bg-emerald-500/10 text-emerald-400 font-semibold border border-emerald-500/20">
                    {selectedTx.status}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-gray-400 mb-1">FUNCTION / METHOD</div>
                <div className="p-2 rounded bg-white/[0.04] text-cyan-300 font-semibold">
                  {selectedTx.method}
                </div>
              </div>

              <div>
                <div className="text-gray-400 mb-1">FROM SENDER</div>
                <div className="p-2 rounded bg-white/[0.04] text-gray-200 break-all">{selectedTx.from}</div>
              </div>

              <div>
                <div className="text-gray-400 mb-1">TO CONTRACT / RECIPIENT</div>
                <div className="p-2 rounded bg-white/[0.04] text-gray-200 break-all">{selectedTx.to || "Contract Creation"}</div>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setSelectedTx(null)}
                className="px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.12] text-xs font-mono text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
