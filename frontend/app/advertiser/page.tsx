"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Users,
  Search,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Coins,
  FileCheck,
  Clock,
  Sparkles,
  ExternalLink,
  Bot,
  TrendingUp,
  ArrowUpRight,
  Zap,
  Activity,
  Layers,
  Check,
  Radar,
  Lock,
  RotateCcw,
  AlertOctagon,
  X,
  UserPlus,
  Trash2,
} from "lucide-react";
import {
  CAMPAIGN_HASHTAG,
  INITIAL_INFLUENCERS,
  InfluencerProfile,
  Order,
  VerificationResult,
} from "@/lib/icp-agent";
import { formatAddress, formatUsdc } from "@/lib/utils";
import { AnalyticsVisualizer } from "@/components/advertiser/AnalyticsVisualizer";
import { Navbar } from "@/components/layout/Navbar";
import { AuditReport } from "@/components/audit/AuditReport";
import type { AuditReport as Report } from "@/lib/audit/types";
import { useWallet } from "@/components/web3/WalletProvider";
import { useOrders } from "@/lib/orders";
import { useInfluencers } from "@/lib/influencers";
import { approveUsdc, depositToEscrow, claimRefund, errMessage, toRawUsdc, CHAIN, ensureChain } from "@/lib/chain";
import { ThreeDCard } from "@/components/ui/ThreeDCard";
import { LaserBeamBorder } from "@/components/ui/LaserBeamBorder";

const STATUS_LABEL: Record<string, string> = {
  Created: "Locking",
  PaymentVerified: "Funded",
  Accepted: "Working",
  Rejected: "Declined",
  ProofSubmitted: "Posted",
  Approved: "Verified",
  Settled: "Released",
  Disputed: "Disputed",
  Refunded: "Refunded",
};

export default function AdvertiserPortal() {
  const { influencers, remove: removeInfluencer } = useInfluencers();
  const [orders, setOrders, reloadOrders] = useOrders();
  const { signer, address, connect, connectDevAccount, requestFaucet, usdcBalance, refreshBalance } = useWallet();
  const [txError, setTxError] = useState<string | null>(null);
  const [txSuccessMessage, setTxSuccessMessage] = useState<string | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string>("");
  const [lastApproveTx, setLastApproveTx] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [minFollowers, setMinFollowers] = useState<number>(0);
  const [selectedInfluencer, setSelectedInfluencer] = useState<InfluencerProfile | null>(null);

  // Big Data Visualizer state
  const [inspectingInfluencer, setInspectingInfluencer] = useState<InfluencerProfile>(INITIAL_INFLUENCERS[0]);

  // Multi-step Escrow Funding Modal state
  const [isFundModalOpen, setIsFundModalOpen] = useState(false);
  const [depositAmount, setDepositAmount] = useState<string>("2400");
  const [targetViews, setTargetViews] = useState<string>("");
  const [brief, setBrief] = useState({ productName: "", keyMessage: "", link: "", mention: "" });
  const [fundStep, setFundStep] = useState<number>(1);
  const [isTransacting, setIsTransacting] = useState(false);
  const [txSuccessHash, setTxSuccessHash] = useState<string | null>(null);

  // Dispute Modal state
  const [disputeOrderId, setDisputeOrderId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState("");

  // Gen AI Audit state per order
  const [auditingOrders, setAuditingOrders] = useState<Record<string, boolean>>({});
  const [auditResults, setAuditResults] = useState<Record<string, Report>>({});
  const [auditError, setAuditError] = useState<Record<string, string>>({});

  // Profile scan + release verification state per order
  const [verifyingOrders, setVerifyingOrders] = useState<Record<string, boolean>>({});
  const [verifyError, setVerifyError] = useState<Record<string, string>>({});
  const [legacyTargets, setLegacyTargets] = useState<Record<string, string>>({});
  const [reclaimingOrders, setReclaimingOrders] = useState<Record<string, boolean>>({});

  const handleClaimRefund = async (orderId: string) => {
    const ord = orders.find((o) => o.orderId === orderId);
    if (!ord) return;
    setTxError(null);
    setTxSuccessMessage(null);
    setReclaimingOrders((prev) => ({ ...prev, [orderId]: true }));

    try {
      let s = signer;
      if (!s) {
        if (CHAIN.chainId === 31337) {
          s = await connectDevAccount("account-0");
        } else {
          s = await connect();
        }
      }
      if (!s) throw new Error("Connect your wallet first");

      if (ord.onChain) {
        const hash = await claimRefund(s, ord.orderId);
        setTxSuccessMessage(`Refund claimed from smart contract. EVM Tx: ${hash}`);
        refreshBalance();
      }
      setOrders((prev) =>
        prev.map((o) => (o.orderId === orderId ? { ...o, status: { type: "Refunded" } } : o))
      );
    } catch (err: any) {
      setTxError(errMessage(err));
    } finally {
      setReclaimingOrders((prev) => ({ ...prev, [orderId]: false }));
    }
  };

  const filteredInfluencers = influencers.filter((inf) => {
    const matchesSearch =
      inf.handle.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inf.platform.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesFollowers = inf.followers >= minFollowers;
    return matchesSearch && matchesFollowers;
  });

  const handleOpenFundModal = (inf: InfluencerProfile) => {
    setSelectedInfluencer(inf);
    setTargetViews(String(inf.avgViews || 10_000));
    setIsFundModalOpen(true);
    setFundStep(1);
    setTxSuccessHash(null);
    setTxError(null);
    setTxSuccessMessage(null);
  };

  const [isGeneratingBrief, setIsGeneratingBrief] = useState(false);

  const handleAiAutoBrief = async () => {
    setIsGeneratingBrief(true);
    try {
      const res = await fetch("/api/ai/smart-brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: brief.productName || "Autoencoder Web3 Escrow",
          creatorHandle: selectedInfluencer?.handle || "",
          platform: selectedInfluencer?.platform || "YouTube",
        }),
      });
      const data = await res.json();
      if (data.brief) {
        setBrief({
          productName: data.brief.productName,
          keyMessage: data.brief.keyMessage,
          link: data.brief.link || "",
          mention: data.brief.mention || "",
        });
        if (data.brief.suggestedViews && !targetViews) {
          setTargetViews(String(data.brief.suggestedViews));
        }
      }
    } catch {} finally {
      setIsGeneratingBrief(false);
    }
  };

  const handleNextFundingStep = async () => {
    setTxError(null);
    setIsTransacting(true);
    try {
      let s = signer;
      if (!s) {
        if (CHAIN.chainId === 31337) {
          s = await connectDevAccount("account-0");
        } else {
          s = await connect();
        }
      }
      if (!s) throw new Error("Connect your wallet first");

      // Auto switch chain if wallet is on Sepolia while app is on Localhost
      if (typeof window !== "undefined" && (window as any).ethereum) {
        try {
          await ensureChain();
        } catch {
          if (CHAIN.chainId === 31337) {
            s = await connectDevAccount("account-0");
          }
        }
      }
      if (!s) throw new Error("Wallet not ready");

      const myAddr = await s.getAddress();
      if (selectedInfluencer && myAddr.toLowerCase() === selectedInfluencer.evmAddress.toLowerCase()) {
        throw new Error("Self-dealing prohibited: Your connected wallet is the same as creator. Switch to Account #0.");
      }

      const raw = toRawUsdc(depositAmount || "0");
      if (raw <= BigInt(0)) throw new Error("Enter an amount greater than 0");
      const target = Math.floor(Number(targetViews));
      if (!(target > 0)) throw new Error("Enter target reach views");
      if (!brief.productName.trim() || !brief.keyMessage.trim()) {
        throw new Error("Fill in the campaign brief or click 'AI Auto-Brief'");
      }

      // Stage 1: Approve allowance
      setFundStep(1);
      const approveTx = await approveUsdc(s, raw);
      if (approveTx) setLastApproveTx(approveTx);

      // Stage 2: Deposit into escrow contract
      setFundStep(2);
      const orderId = `ord_${Date.now().toString(36)}`;
      const hash = await depositToEscrow(s, orderId, selectedInfluencer!.evmAddress, raw);

      setPendingOrderId(orderId);
      setTxSuccessHash(hash);

      const newOrder: Order = {
        orderId,
        evmTxHash: hash || "",
        advertiserAddress: (address || (await s.getAddress())).toLowerCase(),
        influencerAddress: selectedInfluencer!.evmAddress.toLowerCase(),
        amountUsdcRaw: Number(raw),
        status: { type: "PaymentVerified" },
        createdAt: Date.now(),
        nonce: 0,
        onChain: true,
        campaign: {
          hashtag: CAMPAIGN_HASHTAG,
          targetViews: target,
          brief: {
            productName: brief.productName.trim(),
            keyMessage: brief.keyMessage.trim(),
            link: brief.link.trim() || undefined,
            mention: brief.mention.trim().replace(/^@/, "") || undefined,
          },
        },
      };

      setOrders((prev) => [newOrder, ...prev]);
      setFundStep(3);
      refreshBalance();
      setTxSuccessMessage(`Escrow vault created & funded: ${orderId}`);
    } catch (e) {
      setTxError(errMessage(e));
    } finally {
      setIsTransacting(false);
    }
  };

  const handleRunAiAudit = async (orderId: string, proofUrl: string) => {
    const ord = orders.find((o) => o.orderId === orderId);
    const inf = influencers.find((i) => i.evmAddress.toLowerCase() === ord?.influencerAddress.toLowerCase());
    setAuditingOrders((prev) => ({ ...prev, [orderId]: true }));
    setAuditError((prev) => ({ ...prev, [orderId]: "" }));

    try {
      const res = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: proofUrl,
          orderId,
          expectedHandle: inf?.handle,
          orderCreatedAt: ord?.createdAt,
          targetViews: ord?.campaign?.targetViews,
          // The campaign hashtag is preferred, not required (see REQUIRE_HASHTAG in /api/verify-release).
          requirements: {},
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Audit failed");
      setAuditResults((prev) => ({ ...prev, [orderId]: data }));
    } catch (err: any) {
      setAuditError((prev) => ({ ...prev, [orderId]: err.message }));
    } finally {
      setAuditingOrders((prev) => ({ ...prev, [orderId]: false }));
    }
  };

  // Payment is released only by the server, after it scans the creator's profile and proves the agreed reach.
  const handleVerifyAndRelease = async (orderId: string) => {
    setVerifyingOrders((prev) => ({ ...prev, [orderId]: true }));
    setVerifyError((prev) => ({ ...prev, [orderId]: "" }));
    try {
      const res = await fetch("/api/verify-release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      if (data.report) setAuditResults((prev) => ({ ...prev, [orderId]: data.report }));
      await reloadOrders();
      if (data.verification?.passed) {
        setTxSuccessMessage(`${orderId}: ${data.verification.summary}`);
      } else if (data.verification?.summary) {
        setVerifyError((prev) => ({ ...prev, [orderId]: data.verification.summary }));
      }
    } catch (err: any) {
      setVerifyError((prev) => ({ ...prev, [orderId]: err.message }));
    } finally {
      setVerifyingOrders((prev) => ({ ...prev, [orderId]: false }));
    }
  };

  // Orders created before campaign terms existed: the advertiser records the agreed reach once.
  const handleSetLegacyTarget = (orderId: string) => {
    const target = Math.floor(Number(legacyTargets[orderId]));
    if (!(target > 0)) return;
    setOrders((prev) =>
      prev.map((o) => (o.orderId === orderId ? { ...o, campaign: { hashtag: CAMPAIGN_HASHTAG, targetViews: target } } : o))
    );
  };


  const handleConfirmDispute = () => {
    if (!disputeOrderId) return;
    setOrders((prev) =>
      prev.map((o) => (o.orderId === disputeOrderId ? { ...o, status: { type: "Disputed", reason: disputeReason || "Campaign terms violated" } } : o))
    );
    setDisputeOrderId(null);
    setDisputeReason("");
  };

  return (
    <div className="min-h-screen text-gray-100 flex flex-col bg-[#07090e]">
      <Navbar />

      <main className="max-w-[1400px] w-full mx-auto px-6 py-10 space-y-10 flex-1">
        <header className="space-y-1">
          <h1 className="text-2xl font-semibold text-white">Advertiser</h1>
          <p className="text-sm text-gray-300">Lock payment for a creator, then release it once their post proves the agreed reach.</p>
        </header>

        <section aria-label="Your campaigns" className="grid grid-cols-3 gap-px rounded-2xl overflow-hidden bg-white/10 border border-white/10">
          {[
            { label: "Held in escrow", value: formatUsdc(orders.filter((o) => !["Approved", "Settled", "Refunded"].includes(o.status.type)).reduce((a, o) => a + o.amountUsdcRaw, 0)) },
            { label: "Awaiting verification", value: String(orders.filter((o) => ["PaymentVerified", "Accepted", "ProofSubmitted"].includes(o.status.type)).length) },
            { label: "Released", value: formatUsdc(orders.filter((o) => ["Approved", "Settled"].includes(o.status.type)).reduce((a, o) => a + o.amountUsdcRaw, 0)) },
          ].map((k) => (
            <div key={k.label} className="bg-[#14161c] p-5">
              <div className="text-sm text-gray-400">{k.label}</div>
              <div className="mt-1 text-2xl font-semibold text-white tabular-nums">{k.value}</div>
            </div>
          ))}
        </section>

        {txSuccessMessage && (
          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-mono flex items-center justify-between">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              {txSuccessMessage}
            </span>
            <button onClick={() => setTxSuccessMessage(null)} className="text-emerald-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {txError && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono flex items-center justify-between">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400" />
              {txError}
            </span>
            <button onClick={() => setTxError(null)} className="text-rose-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Big Data Analytics Visualizer */}
        <section>
          <AnalyticsVisualizer
            handle={inspectingInfluencer.handle}
            authenticityScore={inspectingInfluencer.verified?.authenticityScore ?? 100 - inspectingInfluencer.botScorePct * 8}
            botRiskPercent={inspectingInfluencer.botScorePct}
            romiMultiplier={3.8}
          />
        </section>

        {/* Section: Influencer Marketplace Discovery Engine */}
        <section className="space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
                <Users className="h-5 w-5 text-cyan-400" />
                Creators
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search creators"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 pr-4 py-2 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-400 w-64 font-sans"
                />
              </div>

              <select
                value={minFollowers}
                onChange={(e) => setMinFollowers(Number(e.target.value))}
                className="px-3 py-2 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-gray-300 focus:outline-none focus:border-cyan-400 font-mono"
              >
                <option value={0} className="bg-[#0c101a]">Any audience size</option>
                <option value={100000} className="bg-[#0c101a]">100K+ followers</option>
                <option value={250000} className="bg-[#0c101a]">250K+ followers</option>
                <option value={500000} className="bg-[#0c101a]">500K+ followers</option>
              </select>

              <Link
                href="/influencer"
                title="Creators join from Creator Studio with their own payout wallet"
                className="px-3.5 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-mono flex items-center gap-1.5 hover:bg-cyan-500/20 transition-all"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Creator sign-up
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {filteredInfluencers.map((inf) => {
              const trustScore = inf.verified?.authenticityScore ?? 100 - inf.botScorePct * 8;
              const isInspecting = inspectingInfluencer.handle === inf.handle;

              return (
                <div
                  key={`${inf.platform}:${inf.handle}`}
                  onClick={() => setInspectingInfluencer(inf)}
                  className={`rounded-xl border p-5 cursor-pointer flex flex-col justify-between gap-4 bg-[#14161c] transition-colors ${
                    isInspecting ? "border-cyan-500/60" : "border-white/10 hover:border-white/25"
                  }`}
                >
                  <div className="space-y-4">
                    <div>
                      <h3 className="font-semibold text-white">{inf.handle}</h3>
                      <p className="text-sm text-gray-400">
                        {inf.platform}
                        {inf.verified && (
                          <span
                            className="ml-2 text-emerald-400"
                            title={`Measured ${new Date(inf.verified.at).toLocaleString()}${inf.verified.source === "icp-canister" ? ", read from the ICP canister" : ""}`}
                          >
                            Verified
                          </span>
                        )}
                        {!inf.verified && inf.registered && (
                          <a
                            href={inf.registered.profileUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="ml-2 text-cyan-400 hover:underline"
                          >
                            Profile
                          </a>
                        )}
                      </p>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                      <div>
                        <dt className="text-gray-400">Authenticity</dt>
                        <dd className="text-white font-medium tabular-nums">{trustScore}%</dd>
                      </div>
                      <div>
                        <dt className="text-gray-400">Engagement</dt>
                        <dd className="text-white font-medium tabular-nums">{(inf.engagementRateBps / 100).toFixed(2)}%</dd>
                      </div>
                      <div>
                        <dt className="text-gray-400">Followers</dt>
                        <dd className="text-white font-medium tabular-nums">{inf.followers ? inf.followers.toLocaleString("en-US") : "Not public"}</dd>
                      </div>
                      <div>
                        <dt className="text-gray-400">Typical views</dt>
                        <dd className="text-white font-medium tabular-nums">{inf.avgViews.toLocaleString("en-US")}</dd>
                      </div>
                    </dl>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {inf.registered ? (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`Remove ${inf.handle} from the list?`)) removeInfluencer(inf);
                        }}
                        aria-label={`Remove ${inf.handle}`}
                        className="text-gray-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenFundModal(inf);
                      }}
                      className="px-4 py-2 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400 transition-colors"
                    >
                      Hire
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Section: Live Deliverables & AI Proof Auditor with Radar Scan */}
        <section className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
                <FileCheck className="h-5 w-5 text-emerald-400" />
                Your campaigns
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {orders.map((order) => {
              const isProofReady = order.status.type === "ProofSubmitted";
              const isApproved = order.status.type === "Approved";
              const isSettled = order.status.type === "Settled";
              const isDisputed = order.status.type === "Disputed";
              const isAuditing = auditingOrders[order.orderId];
              const auditVerdict = auditResults[order.orderId];
              const liveUrl = (order.status as any).liveUrl;
              const canVerify = ["PaymentVerified", "Accepted", "ProofSubmitted"].includes(order.status.type);
              const isVerifying = verifyingOrders[order.orderId];

              return (
                <div
                  key={order.orderId}
                  className="glass-panel p-6 rounded-xl border border-white/10 space-y-4 hover:border-white/20 transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono px-2.5 py-1 rounded bg-white/[0.04] border border-white/10 text-gray-400">
                      <span className="text-white">{order.orderId}</span>
                    </span>
                    <span
                      className={`text-xs font-mono px-2.5 py-0.5 rounded border  ${
                        isSettled || isApproved
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                          : isDisputed
                          ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                          : order.status.type === "Rejected"
                          ? "bg-rose-500/10 text-rose-300 border-rose-500/30"
                          : isProofReady
                          ? "bg-cyan-500/10 text-cyan-300 border-cyan-500/30"
                          : "bg-amber-500/10 text-amber-300 border-amber-500/30"
                      }`}
                    >
                      {STATUS_LABEL[order.status.type] ?? order.status.type}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 p-3 bg-white/[0.02] rounded-lg border border-white/[0.06] text-xs font-mono">
                    <div>
                      <div className="text-xs   text-gray-400 font-bold">Held</div>
                      <div className="text-sm font-bold text-cyan-400 tabular-nums mt-0.5">
                        {formatUsdc(order.amountUsdcRaw)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs   text-gray-400 font-bold">Creator</div>
                      <div className="text-xs font-semibold text-gray-300 mt-0.5">
                        {formatAddress(order.influencerAddress)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs   text-gray-400 font-bold">Receipt</div>
                      <div className="text-xs text-gray-400 mt-0.5">
                        {formatAddress(order.evmTxHash)}
                      </div>
                    </div>
                  </div>

                  <div className="p-3 bg-white/[0.02] rounded-lg border border-white/[0.06] text-xs font-mono space-y-2">
                    {order.campaign ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-gray-400">
                          Pays when a post (preferably <span className="text-cyan-300">#{order.campaign.hashtag}</span>) reaches
                        </span>
                        <span className="text-white font-semibold tabular-nums">{order.campaign.targetViews.toLocaleString("en-US")} views</span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-amber-300">No target set.</span>
                        <input
                          type="number"
                          value={legacyTargets[order.orderId] ?? ""}
                          onChange={(e) => setLegacyTargets((prev) => ({ ...prev, [order.orderId]: e.target.value }))}
                          placeholder="Target views"
                          className="w-32 px-2 py-1 rounded bg-white/[0.04] border border-white/10 text-white focus:outline-none focus:border-cyan-400"
                        />
                        <button onClick={() => handleSetLegacyTarget(order.orderId)} className="px-2 py-1 rounded border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/10">
                          Set
                        </button>
                      </div>
                    )}
                    {order.verification && <VerificationSummary v={order.verification} />}
                    {verifyError[order.orderId] && <div className="text-rose-400">{verifyError[order.orderId]}</div>}
                  </div>

                  {isProofReady && (
                    <div className="p-4 bg-black/40 rounded-lg border border-white/10 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="text-xs font-mono text-gray-400">Submitted post</div>
                        <button
                          onClick={() => handleRunAiAudit(order.orderId, liveUrl)}
                          disabled={isAuditing}
                          className="px-3 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-mono flex items-center gap-1.5 hover:bg-cyan-500/20 transition-all"
                        >
                          <Radar className={`h-3.5 w-3.5 ${isAuditing ? "animate-spin" : ""}`} />
                          {isAuditing ? "Checking…" : auditVerdict ? "Check again" : "Check post"}
                        </button>
                      </div>

                      <a
                        href={liveUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-cyan-400 hover:underline flex items-center gap-1.5 font-mono break-all"
                      >
                        {liveUrl}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>

                      {auditError[order.orderId] && (
                        <div className="text-xs text-rose-400 font-mono">{auditError[order.orderId]}</div>
                      )}
                      {auditVerdict && <AuditReport report={auditVerdict} compact />}
                    </div>
                  )}

                  {isDisputed && (
                    <div className="p-3 rounded-lg bg-rose-500/[0.08] border border-rose-500/30 text-xs font-mono text-rose-300">
                      Reason: {(order.status as any).reason || "Under review"}
                    </div>
                  )}

                  <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
                    {/* Unilateral Timeout Refund Action */}
                    {!isApproved && !isSettled && (
                      <button
                        onClick={() => handleClaimRefund(order.orderId)}
                        className="px-3 py-2 rounded-lg bg-white/[0.04] border border-white/10 text-gray-300 hover:text-white hover:bg-white/[0.08] text-xs font-mono flex items-center gap-1.5 transition-all"
                        title="If content was unfulfilled and 7-day timelock has expired, reclaim 100% of USDC"
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-gray-400" />
                        Refund
                      </button>
                    )}

                    {/* Dispute Deliverable Button */}
                    {isProofReady && !isApproved && !isSettled && !isDisputed && (
                      <button
                        onClick={() => setDisputeOrderId(order.orderId)}
                        className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20 text-xs font-mono flex items-center gap-1.5 transition-all"
                      >
                        <AlertOctagon className="h-3.5 w-3.5 text-rose-400" />
                        Dispute
                      </button>
                    )}

                    {canVerify && (
                      <button
                        onClick={() => handleVerifyAndRelease(order.orderId)}
                        disabled={isVerifying || !order.campaign}
                        title={`Scans the creator's posts since the deposit (#${order.campaign?.hashtag ?? CAMPAIGN_HASHTAG} first) and releases payment only if the agreed reach is proven`}
                        className="px-5 py-2 rounded-lg bg-cyan-500 text-gray-950 font-semibold text-xs   hover:bg-cyan-400 disabled:opacity-50 transition-all font-mono flex items-center gap-2"
                      >
                        {isVerifying ? <Radar className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                        {isVerifying ? "Checking…" : "Verify & release"}
                      </button>
                    )}

                    {isSettled && (
                      <div className="text-xs text-emerald-400 font-mono flex items-center gap-2 font-semibold">
                        <CheckCircle2 className="h-4 w-4" /> Settled: Escrow released to creator on-chain.
                      </div>
                    )}

                    {isApproved && (
                      <div className="text-xs text-emerald-400 font-mono flex items-center gap-2 font-semibold">
                        <CheckCircle2 className="h-4 w-4" /> Verified. The creator can now claim payment.
                      </div>
                    )}

                    {verifyError[order.orderId] && (
                      <div className="w-full text-xs text-rose-400 font-mono bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5 flex items-center gap-2 mt-2">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                        <span>{verifyError[order.orderId]}</span>
                      </div>
                    )}

                    {order.status.type === "Rejected" && (
                      <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg text-xs space-y-2 text-rose-300 font-sans">
                        <div className="font-semibold font-mono flex items-center gap-1.5 text-rose-400">
                          <X className="h-4 w-4" /> Creator declined
                        </div>
                        <div className="text-xs text-gray-400">
                          {order.status.reason || "The creator did not accept this task."} Your {formatUsdc(order.amountUsdcRaw)} locked in escrow can be refunded.
                        </div>
                        <button
                          onClick={() => handleClaimRefund(order.orderId)}
                          disabled={reclaimingOrders[order.orderId]}
                          className="px-3 py-1.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/40 text-xs font-mono font-semibold"
                        >
                          {reclaimingOrders[order.orderId] ? "Working…" : "Get refund"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      {/* Lock payment */}
      {isFundModalOpen && selectedInfluencer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="fund-title"
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !isTransacting && setIsFundModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#14161c] border border-white/10 p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="fund-title" className="text-lg font-semibold text-white">
                  {fundStep === 3 ? "Payment locked" : `Hire ${selectedInfluencer.handle}`}
                </h2>
                <p className="text-sm text-gray-400">{selectedInfluencer.platform} · {formatAddress(selectedInfluencer.evmAddress)}</p>
              </div>
              <button onClick={() => setIsFundModalOpen(false)} aria-label="Close" className="text-gray-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            {fundStep === 3 ? (
              <div className="space-y-5">
                <p className="text-gray-300">
                  <span className="text-white font-medium tabular-nums">{depositAmount} USDC</span> is held in escrow for {selectedInfluencer.handle}. It is
                  released only when their post reaches the target.
                </p>
                <p className="text-sm text-gray-400">Order {pendingOrderId}</p>
                <div className="flex gap-3">
                  <Link
                    href="/influencer"
                    onClick={() => setIsFundModalOpen(false)}
                    className="flex-1 text-center py-2.5 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400"
                  >
                    Open Creator Studio
                  </Link>
                  <button onClick={() => setIsFundModalOpen(false)} className="px-4 py-2.5 rounded-lg bg-white/10 text-white hover:bg-white/15">
                    Done
                  </button>
                </div>
              </div>
            ) : !address ? (
              <div className="space-y-4">
                <p className="text-gray-300">Connect a wallet to lock payment.</p>
                <button
                  onClick={() => (CHAIN.chainId === 31337 ? connectDevAccount("account-0") : connect())}
                  className="w-full py-2.5 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400"
                >
                  {CHAIN.chainId === 31337 ? "Use test advertiser account" : "Connect wallet"}
                </button>
              </div>
            ) : address.toLowerCase() === selectedInfluencer.evmAddress.toLowerCase() ? (
              <div className="space-y-3">
                <p className="text-amber-300">This wallet belongs to the creator. An advertiser can&apos;t pay themselves.</p>
                {CHAIN.chainId === 31337 && (
                  <button onClick={() => connectDevAccount("account-0")} className="w-full py-2.5 rounded-lg bg-white/10 text-white hover:bg-white/15">
                    Switch to the test advertiser
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-sm text-gray-300">Amount (USDC)</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      value={depositAmount}
                      onChange={(e) => setDepositAmount(e.target.value)}
                      disabled={isTransacting}
                      className="mt-1 w-full px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="text-sm text-gray-300">Target views</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={targetViews}
                      onChange={(e) => setTargetViews(e.target.value)}
                      disabled={isTransacting}
                      className="mt-1 w-full px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white tabular-nums"
                    />
                  </label>
                </div>
                <p className="text-sm text-gray-400">
                  {usdcBalance !== null && <>Your balance: {(Number(usdcBalance) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2 })} USDC. </>}
                  If the work isn&apos;t delivered, you can refund after 7 days.
                </p>

                <details className="group rounded-lg border border-white/10">
                  <summary className="cursor-pointer select-none px-3 py-2.5 text-sm text-gray-300 hover:text-white">Add a brief (optional)</summary>
                  <div className="px-3 pb-3 space-y-2">
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={isGeneratingBrief}
                        onClick={handleAiAutoBrief}
                        className="text-sm text-cyan-400 hover:text-cyan-300 disabled:opacity-50"
                      >
                        {isGeneratingBrief ? "Writing…" : "Write it for me"}
                      </button>
                    </div>
                    <input
                      value={brief.productName}
                      onChange={(e) => setBrief((b) => ({ ...b, productName: e.target.value }))}
                      disabled={isTransacting}
                      placeholder="Product name"
                      aria-label="Product name"
                      className="w-full px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white text-sm"
                    />
                    <textarea
                      value={brief.keyMessage}
                      onChange={(e) => setBrief((b) => ({ ...b, keyMessage: e.target.value }))}
                      disabled={isTransacting}
                      placeholder="Key points, one per line"
                      aria-label="Key points"
                      rows={3}
                      className="w-full px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white text-sm"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={brief.link}
                        onChange={(e) => setBrief((b) => ({ ...b, link: e.target.value }))}
                        disabled={isTransacting}
                        placeholder="Link to include"
                        aria-label="Link to include"
                        className="px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white text-sm"
                      />
                      <input
                        value={brief.mention}
                        onChange={(e) => setBrief((b) => ({ ...b, mention: e.target.value }))}
                        disabled={isTransacting}
                        placeholder="@account to tag"
                        aria-label="Account to tag"
                        className="px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white text-sm"
                      />
                    </div>
                  </div>
                </details>

                {txError && (
                  <p role="alert" className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
                    {txError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-3">
                  <button onClick={() => setIsFundModalOpen(false)} disabled={isTransacting} className="px-4 py-2 text-gray-300 hover:text-white disabled:opacity-50">
                    Cancel
                  </button>
                  <button
                    disabled={isTransacting}
                    onClick={handleNextFundingStep}
                    className="px-5 py-2.5 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400 disabled:opacity-60"
                  >
                    {isTransacting ? `Working… (step ${fundStep} of 2)` : `Lock ${depositAmount || "0"} USDC`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Dispute Modal */}
      {disputeOrderId && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-md my-auto max-h-[90vh] overflow-y-auto glass-panel p-6 rounded-2xl border border-rose-500/40 space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-bold text-white flex items-center gap-2">
                <AlertOctagon className="h-5 w-5 text-rose-400" />
                Dispute this post
              </h3>
              <button onClick={() => setDisputeOrderId(null)} className="text-gray-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-gray-400 leading-relaxed font-sans">
              Disputing stops any payout for this order until it is resolved or the refund timer ends.
            </p>

            <div className="space-y-2">
              <label className="text-xs font-mono text-gray-300">What is wrong?</label>
              <textarea
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="For example: required hashtag missing or wrong product link."
                className="w-full rounded-lg bg-white/[0.04] border border-white/10 p-3 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-rose-400 h-24 font-sans"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setDisputeOrderId(null)}
                className="px-4 py-2 text-xs font-mono text-gray-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDispute}
                className="px-5 py-2 rounded-lg bg-rose-500 text-white font-semibold text-xs  hover:bg-rose-400 font-mono"
              >
                Submit dispute
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function VerificationSummary({ v }: { v: VerificationResult }) {
  return (
    <div className={`pt-2 border-t border-white/[0.06] space-y-1 ${v.passed ? "text-emerald-300" : "text-amber-300"}`}>
      <div className="flex items-center gap-1.5">
        {v.passed ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
        <span className="break-words">{v.summary}</span>
      </div>
      <div className="text-xs text-gray-400">
        Scanned {v.postsScanned} posts, {v.matchingPosts} tagged · {new Date(v.checkedAt).toLocaleString("en-US")}
        {v.bestPost && (
          <>
            {" · "}
            <a href={v.bestPost.url} target="_blank" rel="noreferrer" className="text-cyan-400 hover:underline">
              {v.bestPost.views === null ? "post" : `${v.bestPost.views.toLocaleString("en-US")} actual views`}
            </a>
          </>
        )}
      </div>
    </div>
  );
}
