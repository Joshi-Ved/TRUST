"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Kanban,
  Send,
  CheckCircle,
  ExternalLink,
  ShieldCheck,
  Wallet,
  Clock,
  Sparkles,
  Bot,
  Copy,
  Check,
  Terminal,
  Cpu,
  Layers,
  ArrowRight,
  ShieldAlert,
  X,
  FileCheck,
  Flame,
  RefreshCw,
  Share2,
  CheckCircle2,
  TrendingUp,
  SlidersHorizontal,
  Edit3,
} from "lucide-react";
import { Order } from "@/lib/icp-agent";
import { formatAddress, formatUsdc } from "@/lib/utils";
import { Navbar } from "@/components/layout/Navbar";
import { useWallet } from "@/components/web3/WalletProvider";
import { useOrders } from "@/lib/orders";
import { useInfluencers } from "@/lib/influencers";
import type { DraftBasis, DraftVariation } from "@/lib/ai/compose";
import { errMessage, releaseWithProof, CHAIN, LOCAL_DEV_ACCOUNTS } from "@/lib/chain";
import { ThreeDCard } from "@/components/ui/ThreeDCard";
import { LaserBeamBorder } from "@/components/ui/LaserBeamBorder";

export default function InfluencerPortal() {
  const [allOrders, setOrders] = useOrders();
  const { signer, address, connect, connectDevAccount, connecting, refreshBalance, ready } = useWallet();
  const { influencers, loaded } = useInfluencers();
  const router = useRouter();

  // Match creator profile by connected wallet address
  const myCreatorProfile = address
    ? influencers.find((i) => i.evmAddress.toLowerCase() === address.toLowerCase()) ?? null
    : null;

  // Selected creator filter for same-device multi-role testing
  const [selectedCreatorAddr, setSelectedCreatorAddr] = useState<string>("all");

  const effectiveFilter =
    selectedCreatorAddr !== "all"
      ? selectedCreatorAddr
      : myCreatorProfile
      ? myCreatorProfile.evmAddress.toLowerCase()
      : "all";

  // Filter orders by active viewing creator or show all
  const orders =
    effectiveFilter === "all"
      ? allOrders
      : allOrders.filter((o) => o.influencerAddress.toLowerCase() === effectiveFilter.toLowerCase());

  const me =
    (effectiveFilter !== "all"
      ? influencers.find((i) => i.evmAddress.toLowerCase() === effectiveFilter.toLowerCase())
      : null) || myCreatorProfile;

  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState<string | null>(null);
  const [isSubmitOpen, setIsSubmitOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string>("");
  const [liveUrl, setLiveUrl] = useState("");
  const [platform, setPlatform] = useState("X / Twitter");
  const [claimedOrders, setClaimedOrders] = useState<Record<string, boolean>>({});

  // Gen AI Draft Generator State
  const [isAiDraftOpen, setIsAiDraftOpen] = useState(false);
  const [isGeneratingDrafts, setIsGeneratingDrafts] = useState(false);
  const [draftVariations, setDraftVariations] = useState<DraftVariation[]>([]);
  const [draftBasis, setDraftBasis] = useState<DraftBasis | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [copiedDraftId, setCopiedDraftId] = useState<string | null>(null);
  const [selectedTone, setSelectedTone] = useState<string>("default");
  const [customAiPrompt, setCustomAiPrompt] = useState<string>("");
  const [editableDrafts, setEditableDrafts] = useState<Record<string, { hook: string; body: string }>>({});

  // Categorize orders for Kanban columns
  const paymentVerifiedOrders = orders.filter((o) => o.status.type === "PaymentVerified");
  const inProgressOrders = orders.filter((o) => o.status.type === "Accepted");
  const proofSubmittedOrders = orders.filter((o) => o.status.type === "ProofSubmitted");
  const approvedOrders = orders.filter((o) => o.status.type === "Approved" || o.status.type === "Settled");
  const rejectedOrders = orders.filter((o) => o.status.type === "Rejected");

  const handleAcceptOrder = (orderId: string) => {
    setOrders((prev) =>
      prev.map((o) => (o.orderId === orderId ? { ...o, status: { type: "Accepted" } } : o))
    );
  };

  const handleRejectOrder = (orderId: string, reason = "Declined by creator") => {
    setOrders((prev) =>
      prev.map((o) => (o.orderId === orderId ? { ...o, status: { type: "Rejected", reason } } : o))
    );
  };

  const handleOpenSubmitDrawer = (orderId: string) => {
    setSelectedOrderId(orderId);
    setIsSubmitOpen(true);
  };

  const handleSubmitProofOfWork = (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveUrl) return;

    setOrders((prev) =>
      prev.map((o) =>
        o.orderId === selectedOrderId
          ? {
              ...o,
              status: {
                type: "ProofSubmitted",
                liveUrl,
                platform,
                submittedAt: Date.now(),
              },
            }
          : o
      )
    );

    setIsSubmitOpen(false);
    setLiveUrl("");
  };

  const handleClaimSettlement = async (orderId: string) => {
    const ord = orders.find((o) => o.orderId === orderId);
    if (!ord) return;
    setClaimError(null);
    setClaimSuccess(null);

    let txHash = "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    if (ord.onChain) {
      try {
        if (!ord.signature) throw new Error("Awaiting advertiser approval signature");
        const s = signer ?? (await connect());
        if (!s) throw new Error("Connect your wallet first");
        txHash = await releaseWithProof(s, ord.orderId, ord.nonce, ord.signature);
        refreshBalance();
        setClaimSuccess(`Payout claimed successfully! EVM Tx: ${txHash}`);
      } catch (e) {
        setClaimError(errMessage(e));
        return;
      }
    }

    setClaimedOrders((prev) => ({ ...prev, [orderId]: true }));
    setOrders((prev) => prev.map((o) => (o.orderId === orderId ? { ...o, status: { type: "Settled", txHash } } : o)));
  };

  const handleGenerateAiDrafts = async (orderId?: string, overrideTone?: string, overridePrompt?: string) => {
    const oid = orderId || selectedOrderId;
    if (!oid) return;
    setSelectedOrderId(oid);
    setIsAiDraftOpen(true);
    setIsGeneratingDrafts(true);
    setDraftError(null);

    const toneToUse = overrideTone !== undefined ? overrideTone : selectedTone;
    if (overrideTone !== undefined) setSelectedTone(overrideTone);

    const promptToUse = overridePrompt !== undefined ? overridePrompt : customAiPrompt;

    try {
      const res = await fetch("/api/ai/generate-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: oid,
          tone: toneToUse,
          customInstructions: promptToUse.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Script generation failed");
      setDraftVariations(data.variations);
      setDraftBasis(data.basis);

      const initialEdits: Record<string, { hook: string; body: string }> = {};
      data.variations.forEach((v: DraftVariation) => {
        initialEdits[v.id] = { hook: v.hook, body: v.body };
      });
      setEditableDrafts(initialEdits);
    } catch (err: any) {
      setDraftError(err.message);
    } finally {
      setIsGeneratingDrafts(false);
    }
  };

  const handleSwapHook = (draftId: string, newHook: string) => {
    setEditableDrafts((prev) => ({
      ...prev,
      [draftId]: { ...prev[draftId], hook: newHook },
    }));
  };

  const handleUpdateText = (draftId: string, field: "hook" | "body", value: string) => {
    setEditableDrafts((prev) => ({
      ...prev,
      [draftId]: { ...prev[draftId], [field]: value },
    }));
  };

  const handlePostToTwitter = (hook: string, body: string, hashtags: string[]) => {
    const fullText = `${hook}\n\n${body}\n\n${hashtags.join(" ")}`;
    window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(fullText)}`, "_blank");
  };

  const [doctorLoading, setDoctorLoading] = useState<Record<string, boolean>>({});

  const handleRunScriptDoctor = async (draftId: string, action: string) => {
    const currentHook = editableDrafts[draftId]?.hook || "";
    const currentBody = editableDrafts[draftId]?.body || "";
    setDoctorLoading((prev) => ({ ...prev, [draftId]: true }));
    try {
      const res = await fetch("/api/ai/script-doctor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hook: currentHook, body: currentBody, action }),
      });
      const data = await res.json();
      if (data.success) {
        setEditableDrafts((prev) => ({
          ...prev,
          [draftId]: { hook: data.refinedHook, body: data.refinedBody },
        }));
      }
    } catch {} finally {
      setDoctorLoading((prev) => ({ ...prev, [draftId]: false }));
    }
  };

  const handleCopyDraft = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedDraftId(id);
    setTimeout(() => setCopiedDraftId(null), 2000);
  };

  if (!ready || !loaded) {
    return (
      <div className="min-h-screen text-gray-100 flex flex-col bg-[#07090e]">
        <Navbar />
        <main className="max-w-[560px] w-full mx-auto px-6 py-20 text-center space-y-5 flex-1">
          <p className="text-sm font-mono text-cyan-400">Loading…</p>
        </main>
      </div>
    );
  }

  const activeDisplayCreator =
    me ||
    (selectedCreatorAddr !== "all"
      ? influencers.find((i) => i.evmAddress.toLowerCase() === selectedCreatorAddr.toLowerCase())
      : influencers[0]) ||
    influencers[0];

  const totalSecuredValue = orders.reduce(
    (sum, o) => sum + (o.status.type !== "Settled" && o.status.type !== "Rejected" ? o.amountUsdcRaw : 0),
    0
  );

  return (
    <div className="min-h-screen text-gray-100 flex flex-col bg-[#07090e]">
      <Navbar />

      <main className="max-w-[1440px] w-full mx-auto px-6 py-10 space-y-10 flex-1">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold text-white">{activeDisplayCreator?.handle ?? "Creator Studio"}</h1>
              {activeDisplayCreator?.registered ? (
                <Link href="/influencer/onboarding" className="text-sm text-emerald-400 hover:underline" title="Update your registration">
                  Verified · {activeDisplayCreator.platform}
                </Link>
              ) : (
                <span className="text-sm text-gray-400">Demo account · {activeDisplayCreator?.platform ?? "Web3"}</span>
              )}
            </div>
            <p className="text-sm text-gray-300">
              {activeDisplayCreator ? (
                <>
                  Paid to {formatAddress(activeDisplayCreator.evmAddress)} · {activeDisplayCreator.followers ? `${activeDisplayCreator.followers.toLocaleString("en-US")} followers` : "followers not public"} ·{" "}
                  {activeDisplayCreator.avgViews.toLocaleString("en-US")} typical views
                </>
              ) : (
                "Register with your wallet to receive payments."
              )}
            </p>
            <label className="flex items-center gap-2 text-sm text-gray-400">
              Show tasks for
              <select
                value={selectedCreatorAddr}
                onChange={(e) => setSelectedCreatorAddr(e.target.value)}
                className="px-2 py-1 rounded-md bg-white/[0.06] border border-white/10 text-gray-200"
              >
                <option value="all">Everyone ({allOrders.length})</option>
                {influencers.map((inf) => (
                  <option key={inf.evmAddress} value={inf.evmAddress.toLowerCase()}>
                    {inf.handle}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="text-right">
            <div className="text-sm text-gray-400">Held for you</div>
            <div className="text-3xl font-semibold text-white tabular-nums">{formatUsdc(totalSecuredValue)}</div>
          </div>
        </header>

        {claimSuccess && (
          <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-mono flex items-center justify-between">
            <span className="flex items-center gap-2">
              <CheckCircle className="h-4 w-4 text-emerald-400" />
              {claimSuccess}
            </span>
            <button onClick={() => setClaimSuccess(null)} className="text-emerald-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {claimError && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono flex items-center justify-between">
            <span>{claimError}</span>
            <button onClick={() => setClaimError(null)} className="text-rose-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Tasks: one list, ordered by what needs the creator's attention first */}
        <section aria-labelledby="tasks-title" className="space-y-4">
          <h2 id="tasks-title" className="text-xl font-semibold text-white">Your tasks</h2>

          {[...approvedOrders.filter((o) => o.status.type === "Approved"), ...paymentVerifiedOrders, ...inProgressOrders, ...proofSubmittedOrders, ...approvedOrders.filter((o) => o.status.type === "Settled")].length === 0 && (
            <p className="rounded-xl border border-white/10 bg-[#14161c] p-6 text-gray-300">
              No tasks yet. When an advertiser locks payment for you, the task shows up here.
            </p>
          )}

          <ul className="space-y-3">
            {/* Approved: payment is ready to claim */}
            {approvedOrders.filter((o) => o.status.type === "Approved").map((ord) => (
              <li key={ord.orderId} className="rounded-xl border border-emerald-500/40 bg-[#14161c] p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden />
                    <span className="text-white font-medium">Ready to claim</span>
                    <span className="text-gray-400 text-sm">{ord.orderId}</span>
                  </div>
                  <p className="text-sm text-gray-300">
                    Verified. Claiming sends {formatUsdc(ord.amountUsdcRaw)} to your wallet.
                    {ord.signedBy === "dev-wallet" && <span className="text-amber-300"> Signed by the local test signer.</span>}
                  </p>
                </div>
                <button onClick={() => handleClaimSettlement(ord.orderId)} className="px-5 py-2.5 rounded-lg bg-emerald-500 text-gray-950 font-medium hover:bg-emerald-400">
                  Claim {formatUsdc(ord.amountUsdcRaw)}
                </button>
              </li>
            ))}

            {/* Funded: accept or decline */}
            {paymentVerifiedOrders.map((ord) => (
              <li key={ord.orderId} className="rounded-xl border border-white/10 bg-[#14161c] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden />
                    <span className="text-white font-medium">New offer</span>
                    <span className="text-gray-400 text-sm">{ord.orderId}</span>
                  </div>
                  <span className="text-white font-medium tabular-nums">{formatUsdc(ord.amountUsdcRaw)}</span>
                </div>
                {ord.campaign && (
                  <div className="text-sm text-gray-300 space-y-1">
                    {ord.campaign.brief?.productName && <p className="text-white">{ord.campaign.brief.productName}</p>}
                    {ord.campaign.brief?.keyMessage && <p className="line-clamp-2">{ord.campaign.brief.keyMessage}</p>}
                    <p className="text-gray-400">
                      Paid when a post reaches {ord.campaign.targetViews.toLocaleString("en-US")} views · #{ord.campaign.hashtag}
                    </p>
                  </div>
                )}
                <div className="flex gap-2">
                  <button onClick={() => handleAcceptOrder(ord.orderId)} className="px-4 py-2 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400">
                    Accept
                  </button>
                  <button onClick={() => handleRejectOrder(ord.orderId)} className="px-4 py-2 rounded-lg bg-white/10 text-white hover:bg-white/15">
                    Decline
                  </button>
                </div>
              </li>
            ))}

            {/* Accepted: write and submit */}
            {inProgressOrders.map((ord) => (
              <li key={ord.orderId} className="rounded-xl border border-white/10 bg-[#14161c] p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-cyan-400" aria-hidden />
                    <span className="text-white font-medium">Post it</span>
                    <span className="text-gray-400 text-sm">{ord.orderId}</span>
                  </div>
                  <p className="text-sm text-gray-300">Publish the post, then submit its link for checking · {formatUsdc(ord.amountUsdcRaw)}</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => handleGenerateAiDrafts(ord.orderId)} className="px-4 py-2 rounded-lg bg-white/10 text-white hover:bg-white/15">
                    Write a draft
                  </button>
                  <button onClick={() => handleOpenSubmitDrawer(ord.orderId)} className="px-4 py-2 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400">
                    Submit post
                  </button>
                </div>
              </li>
            ))}

            {/* Submitted: waiting for the check */}
            {proofSubmittedOrders.map((ord) => {
              const proof = ord.status as any;
              return (
                <li key={ord.orderId} className="rounded-xl border border-white/10 bg-[#14161c] p-5 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-cyan-400" aria-hidden />
                    <span className="text-white font-medium">Being checked</span>
                    <span className="text-gray-400 text-sm">{ord.orderId}</span>
                    <span className="ml-auto text-white tabular-nums">{formatUsdc(ord.amountUsdcRaw)}</span>
                  </div>
                  <a href={proof.liveUrl} target="_blank" rel="noreferrer" className="text-sm text-cyan-400 hover:underline inline-flex items-center gap-1 break-all">
                    {proof.liveUrl}
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                  </a>
                </li>
              );
            })}

            {/* Settled */}
            {approvedOrders.filter((o) => o.status.type === "Settled").map((ord) => (
              <li key={ord.orderId} className="rounded-xl border border-white/10 bg-[#14161c] p-5 flex items-center justify-between gap-2 text-gray-300">
                <span className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-400" aria-hidden />
                  Paid · <span className="text-gray-400">{ord.orderId}</span>
                </span>
                <span className="tabular-nums">{formatUsdc(ord.amountUsdcRaw)}</span>
              </li>
            ))}
          </ul>
        </section>
      </main>

      {/* Submit post */}
      {isSubmitOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-title"
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setIsSubmitOpen(false)}
        >
          <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-[#14161c] border border-white/10 p-6 space-y-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 id="submit-title" className="text-lg font-semibold text-white">Submit your post</h2>
              <button onClick={() => setIsSubmitOpen(false)} aria-label="Close" className="text-gray-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitProofOfWork} className="space-y-4">
              <label className="block">
                <span className="text-sm text-gray-300">Platform</span>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-white/[0.06] border border-white/10 p-2.5 text-white"
                >
                  <option>X / Twitter</option>
                  <option>YouTube</option>
                  <option>Instagram</option>
                  <option>TikTok</option>
                </select>
              </label>
              <label className="block">
                <span className="text-sm text-gray-300">Link to the post</span>
                <input
                  type="url"
                  required
                  value={liveUrl}
                  onChange={(e) => setLiveUrl(e.target.value)}
                  placeholder="https://x.com/you/status/123…"
                  className="mt-1 w-full rounded-lg bg-white/[0.06] border border-white/10 p-2.5 text-white"
                />
              </label>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setIsSubmitOpen(false)} className="px-4 py-2 text-gray-300 hover:text-white">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2.5 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400">
                  Submit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Draft writer */}
      {isAiDraftOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="draft-title"
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setIsAiDraftOpen(false)}
        >
          <div
            className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#14161c] border border-white/10 p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="draft-title" className="text-lg font-semibold text-white">Draft your post</h2>
                <p className="text-sm text-gray-400">Based on the campaign brief. Edit anything before you post. The sponsorship disclosure stays in.</p>
              </div>
              <button onClick={() => setIsAiDraftOpen(false)} aria-label="Close" className="text-gray-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Tone">
              {[
                { id: "default", label: "Your voice" },
                { id: "hype", label: "Energetic" },
                { id: "technical", label: "Technical" },
                { id: "story", label: "Story" },
                { id: "contrarian", label: "Contrarian" },
                { id: "minimalist", label: "Short" },
              ].map((tone) => (
                <button
                  key={tone.id}
                  type="button"
                  disabled={isGeneratingDrafts}
                  aria-pressed={selectedTone === tone.id}
                  onClick={() => handleGenerateAiDrafts(selectedOrderId, tone.id)}
                  className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                    selectedTone === tone.id ? "bg-cyan-500 text-gray-950 border-cyan-500" : "border-white/15 text-gray-300 hover:text-white hover:border-white/30"
                  }`}
                >
                  {tone.label}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={customAiPrompt}
                onChange={(e) => setCustomAiPrompt(e.target.value)}
                placeholder="Ask for a change, e.g. “make it funnier”"
                aria-label="Ask for a change"
                className="flex-1 px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white text-sm"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isGeneratingDrafts) {
                    e.preventDefault();
                    handleGenerateAiDrafts(selectedOrderId, selectedTone, customAiPrompt);
                  }
                }}
              />
              <button
                type="button"
                disabled={isGeneratingDrafts}
                onClick={() => handleGenerateAiDrafts(selectedOrderId, selectedTone, customAiPrompt)}
                className="px-4 py-2 rounded-lg bg-white/10 text-white hover:bg-white/15 disabled:opacity-50 shrink-0"
              >
                {isGeneratingDrafts ? "Writing…" : "Update"}
              </button>
            </div>

            {isGeneratingDrafts ? (
              <p className="py-10 text-center text-gray-300" role="status">Writing your drafts…</p>
            ) : draftVariations.length === 0 ? (
              <p className="py-6 text-center text-gray-300">{draftError ?? "Pick a tone to generate drafts."}</p>
            ) : (
              <div className="space-y-4">
                {draftBasis && (
                  <p className="text-sm text-gray-400">
                    {draftBasis.brief.productName}
                    {" · "}
                    {draftBasis.styleSource === "posts"
                      ? `matched to your last ${draftBasis.postsAnalyzed} posts`
                      : draftBasis.styleSource === "niche"
                      ? `${draftBasis.niche} style`
                      : "neutral style"}
                    {draftBasis.note && <span className="block text-amber-300 mt-1">{draftBasis.note}</span>}
                  </p>
                )}

                {draftVariations.map((draft) => {
                  const currentHook = editableDrafts[draft.id]?.hook ?? draft.hook;
                  const currentBody = editableDrafts[draft.id]?.body ?? draft.body;
                  return (
                    <div key={draft.id} className="rounded-xl border border-white/10 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-white font-medium">{draft.label}</span>
                        <div className="flex gap-2 text-sm">
                          <button
                            type="button"
                            onClick={() => handleCopyDraft(`${currentHook}\n\n${currentBody}\n\n${draft.hashtags.join(" ")}`, draft.id)}
                            className="px-3 py-1.5 rounded-md bg-white/10 text-white hover:bg-white/15"
                          >
                            {copiedDraftId === draft.id ? "Copied" : "Copy"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePostToTwitter(currentHook, currentBody, draft.hashtags)}
                            className="px-3 py-1.5 rounded-md bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400"
                          >
                            Post to X
                          </button>
                        </div>
                      </div>

                      {draft.alternateHooks && draft.alternateHooks.length > 0 && (
                        <label className="block text-sm text-gray-400">
                          Opening line
                          <select
                            onChange={(e) => handleSwapHook(draft.id, e.target.value)}
                            value={currentHook}
                            className="mt-1 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-gray-200"
                          >
                            <option value={draft.hook}>{draft.hook.slice(0, 80)}</option>
                            {draft.alternateHooks.map((alt, i) => (
                              <option key={i} value={alt}>{alt.slice(0, 80)}</option>
                            ))}
                          </select>
                        </label>
                      )}

                      <input
                        type="text"
                        value={currentHook}
                        onChange={(e) => handleUpdateText(draft.id, "hook", e.target.value)}
                        aria-label="Opening line"
                        className="w-full px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-white font-medium"
                      />
                      <textarea
                        rows={draft.format === "thread" ? 7 : 4}
                        value={currentBody}
                        onChange={(e) => handleUpdateText(draft.id, "body", e.target.value)}
                        aria-label="Post text"
                        className="w-full px-3 py-2 bg-white/[0.06] border border-white/10 rounded-lg text-gray-100 leading-relaxed"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-400">
                        <span>{draft.hashtags.join(" ")}</span>
                        <label className="flex items-center gap-2">
                          Improve
                          <select
                            defaultValue=""
                            disabled={doctorLoading[draft.id]}
                            onChange={(e) => {
                              if (e.target.value) handleRunScriptDoctor(draft.id, e.target.value);
                              e.target.value = "";
                            }}
                            className="rounded-md bg-white/[0.06] border border-white/10 px-2 py-1 text-gray-200"
                          >
                            <option value="" disabled>{doctorLoading[draft.id] ? "Working…" : "Choose…"}</option>
                            <option value="viral">Stronger opening</option>
                            <option value="concise">Shorter</option>
                            <option value="technical">More technical</option>
                            <option value="ftc_check">Check the #ad disclosure</option>
                          </select>
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
