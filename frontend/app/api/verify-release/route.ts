import { NextResponse } from "next/server";
import type { Order, VerificationResult } from "@/lib/icp-agent";
import { buildReport, hasHashtag } from "@/lib/audit/analyze";
import { crawl } from "@/lib/audit/fetchers";
import { fetchProfile, scanPosts } from "@/lib/audit/profile";
import { saveReport, snapshotsFor } from "@/lib/audit/store";
import type { AuditReport, Snapshot } from "@/lib/audit/types";
import { toOrderIdBytes32 } from "@/lib/chain";
import { demoPosts } from "@/lib/server/demoPosts";
import { isLocalDemo, readEscrow, type EscrowRecord } from "@/lib/server/evm";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress } from "@/lib/server/http";
import { readInfluencers, scanPlatformOf } from "@/lib/server/influencerStore";
import { orderFor, patchOrder, readOrders } from "@/lib/server/orderStore";
import { recordPosts } from "@/lib/server/postStore";
import { isReleasable, isUsed, postKey, usedPostKeys } from "@/lib/server/release";
import { issueSettlement } from "@/lib/server/settlementSigner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CLAIMABLE = ["PaymentVerified", "Accepted", "ProofSubmitted"];
const MAX_CANDIDATES = 30;

const g = globalThis as { __trustVerifying?: Set<string> };
const verifying = (g.__trustVerifying ??= new Set());

/**
 * POST { orderId }, by either party: the only way a payout signature is issued.
 * 1. Reads the deposit from TrustEscrow (amount, creator, lock time come from the chain, not the browser).
 * 2. Scans the registered creator's public profile for posts published after the lock (#<campaign hashtag> posts first;
 *    the hashtag is preferred, not required).
 * 3. Audits each candidate: right author, posted after funding, public view count >= agreed target, all proven, and no
 *    manipulation flags.
 * 4. Claims the post for this order, then signs the EIP-712 release. Otherwise records why and signs nothing.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "verify", 10, me);
  const { orderId } = await readBody<{ orderId: string }>(req);
  const { order } = await orderFor(orderId, me);
  if (order.status.type === "Approved" || order.status.type === "Settled") {
    return NextResponse.json({ order, verification: order.verification, report: null });
  }
  if (order.status.type === "Disputed") throw new HttpError(409, "This order is disputed. The advertiser has to withdraw the dispute first.");
  if (!CLAIMABLE.includes(order.status.type)) throw new HttpError(409, "This order is closed.");
  if (verifying.has(order.orderId)) throw new HttpError(409, "This order is already being checked.");
  verifying.add(order.orderId);
  try {
    return NextResponse.json(await verify(order));
  } finally {
    verifying.delete(order.orderId);
  }
});

async function verify(order: Order) {
  if (!order.campaign?.targetViews) throw new HttpError(409, "This order has no agreed view target.");
  const { hashtag, targetViews } = order.campaign;

  const creator = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, order.influencerAddress));
  if (!creator) throw new HttpError(409, "The payout wallet does not belong to a registered creator.");
  const simulated = !!creator.demo && isLocalDemo();
  const platform = simulated ? "x" : scanPlatformOf(creator.platform);
  if (!platform || (creator.demo && !simulated)) {
    throw new HttpError(409, `${creator.platform} does not publish view counts, so reach cannot be verified.`);
  }

  let deposit: EscrowRecord;
  try {
    deposit = await readEscrow(order.orderId);
  } catch {
    throw new HttpError(502, "Could not read the escrow contract. Is the blockchain node running?", "node_down");
  }
  if (deposit.state === "None") throw new HttpError(409, "No deposit exists on this chain for the order. The local chain was probably restarted; create a new order.");
  if (deposit.state !== "Funded") throw new HttpError(409, "The deposit has already been released or refunded.");
  if (!sameAddress(deposit.influencer, order.influencerAddress)) throw new HttpError(409, "The on-chain beneficiary does not match this order's creator.");

  let posts: Snapshot[];
  if (simulated) {
    posts = demoPosts(creator, hashtag, deposit.lockedAt);
  } else {
    try {
      posts = await scanPosts(await fetchProfile(platform, creator.handle), 3);
    } catch (e: any) {
      throw new HttpError(502, `Could not read ${creator.handle}'s profile: ${e?.message}`);
    }
    const submitted = order.status.type === "ProofSubmitted" ? order.status.liveUrl : null;
    if (submitted && !posts.some((p) => p.url === submitted)) {
      const extra = await crawl(submitted).catch(() => null);
      if (extra && !posts.some((p) => postKey(p) === postKey(extra))) posts.push(extra);
    }
    await recordPosts(creator, posts);
  }

  const isTagged = (p: Snapshot) => hasHashtag(p.text, hashtag);
  const used = usedPostKeys(await readOrders(), order.orderId);
  const recent = posts.filter((p) => isTagged(p) || p.postedAt === null || p.postedAt >= deposit.lockedAt);
  const candidates = recent.filter((p) => !isUsed(used, p)).sort((a, b) => Number(isTagged(b)) - Number(isTagged(a)));

  const reports: AuditReport[] = [];
  for (const snap of candidates.slice(0, MAX_CANDIDATES)) {
    // History of this post only: comparing against a different post would look like lost views.
    const history = await snapshotsFor(snap.url);
    reports.push(
      buildReport({ url: snap.url, orderId: order.orderId, expectedHandle: creator.handle, orderCreatedAt: deposit.lockedAt, targetViews }, snap, history)
    );
  }
  const byViews = (a: AuditReport, b: AuditReport) => (b.snapshot?.views ?? -1) - (a.snapshot?.views ?? -1);
  const tagFirst = (a: AuditReport, b: AuditReport) => Number(isTagged(b.snapshot!)) - Number(isTagged(a.snapshot!)) || byViews(a, b);
  const winner = reports.filter(isReleasable).sort(tagFirst)[0];
  const best = winner ?? [...reports].sort(tagFirst)[0];
  if (best) await saveReport(best);

  const s = best?.snapshot;
  const what = s && isTagged(s) ? `#${hashtag} post` : "post";
  const verification: VerificationResult = {
    checkedAt: Date.now(),
    passed: !!winner,
    postsScanned: posts.length,
    matchingPosts: posts.filter(isTagged).length,
    simulated: simulated || undefined,
    summary: winner
      ? `${s!.views!.toLocaleString("en-US")} public views on a ${what}, target ${targetViews.toLocaleString("en-US")}.`
      : !candidates.length && recent.length
      ? "The only eligible posts already paid out another order. Each post can pay one order."
      : !candidates.length
      ? `No post by ${creator.handle} since the deposit, among their ${posts.length} most recent.`
      : `Best ${what}: ${best!.checks.filter((c) => c.pass !== true).map((c) => c.detail).join("; ") || best!.summary}`,
    bestPost: s ? { url: s.url, postId: s.postId, views: s.views, likes: s.likes, postedAt: s.postedAt } : undefined,
    reportId: best?.id,
    reportHash: best?.reportHash,
  };

  // Claim the post under the store lock, so two orders checked at the same moment cannot both be paid for it.
  const claimed = await patchOrder(order.orderId, (o, all) => {
    if (!CLAIMABLE.includes(o.status.type)) throw new HttpError(409, "This order changed while it was being checked. Reload and try again.");
    if (winner && isUsed(usedPostKeys(all, o.orderId), s!)) throw new HttpError(409, "That post was just used to release another order.");
    return { ...o, verification };
  });
  if (!winner) return { order: claimed, verification, report: best ?? null };

  try {
    const settlement = await issueSettlement({
      order,
      orderIdBytes32: toOrderIdBytes32(order.orderId),
      amount: deposit.amount,
      proofUrl: s!.url,
      platform: creator.platform,
    });
    const approved = await patchOrder(order.orderId, (o) => ({ ...o, status: { type: "Approved" }, ...settlement }));
    return { order: approved, verification, report: best };
  } catch (e: any) {
    // Free the post again: nothing was signed.
    await patchOrder(order.orderId, (o) => ({ ...o, verification: { ...verification, passed: false, summary: "The post passed, but the payout could not be signed. Try again." } }));
    throw new HttpError(502, `The post passed, but the payout could not be signed: ${e?.message || "signer unavailable"}`);
  }
}
