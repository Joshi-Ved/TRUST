import { buildReport, hasHashtag, viewWarnings } from "@/lib/audit/analyze";
import { crawl } from "@/lib/audit/fetchers";
import { fetchProfile, scanPosts } from "@/lib/audit/profile";
import { saveReport, snapshotHistory } from "@/lib/audit/store";
import type { AuditReport, Snapshot } from "@/lib/audit/types";
import { deploymentOf, toOrderIdBytes32 } from "@/lib/chain";
import type { InfluencerProfile, Order, VerificationResult } from "@/lib/icp-agent";
import { demoPosts } from "./demoPosts";
import { isLocalDemo, readEscrow, type EscrowRecord } from "./evm";
import { fundingTx } from "./chainData";
import { HttpError, sameAddress } from "./http";
import { readInfluencers, scanPlatformOf } from "./influencerStore";
import { patchOrder, readOrders } from "./orderStore";
import { syncOrder } from "./orderSync";
import { recordPosts } from "./postStore";
import { heldPosts, isDelivered, isReleasable, isUsed, postKey, usedPostKeys } from "./release";
import { issueSettlement } from "./settlementSigner";

/**
 * Turns "the post reached its target" into a payout signature. The steps are separate so that each can be tested, and so
 * that the one rule which protects the money is easy to see: a post is claimed for an order before anything is signed,
 * and is never given back. A post whose views look bought is never paid from here; it takes the arbiter's decision.
 */
export interface SettlementResult {
  order: Order;
  verification?: VerificationResult;
  report: AuditReport | null;
}

/** States in which an order can still be checked and paid. A disputed one only after the arbiter let the time run out. */
const CLAIMABLE: readonly string[] = ["PaymentVerified", "Accepted", "ProofSubmitted", "Disputed"];
const MAX_CANDIDATES = 30;

// Shared by the routes through globalThis, because Next can load this module once per route.
const g = globalThis as { __trustVerifying?: Set<string> };
const verifying = (g.__trustVerifying ??= new Set());

/** True while a payout decision for the order is being made. Other changes to the order must wait for it. */
export const isBeingChecked = (orderId: string) => verifying.has(orderId);

/** Checks an order and, if it was delivered, has the payout signed. Refuses to run twice at once for one order. */
export async function settleOrder(order: Order): Promise<SettlementResult> {
  if (order.status.type === "Approved" || order.status.type === "Settled") return { order, verification: order.verification, report: null };
  if (!CLAIMABLE.includes(order.status.type)) throw new HttpError(409, "This order is closed.");
  if (!order.campaign?.targetViews) throw new HttpError(409, "This order has no agreed view target.");
  if (verifying.has(order.orderId)) throw new HttpError(409, "This order is already being checked.");
  verifying.add(order.orderId);
  try {
    const creator = await creatorOf(order);
    const deposit = await fundedDeposit(order);
    const posts = await readPosts(order, creator, deposit);
    const outcome = await judge(order, creator, deposit, posts);
    const claimed = await claim(order, outcome);
    if (!outcome.winner) return { order: claimed, verification: outcome.verification, report: outcome.report };
    const approved = await sign(claimed, deposit, outcome.winner, creator.platform);
    return { order: approved, verification: outcome.verification, report: outcome.report };
  } finally {
    verifying.delete(order.orderId);
  }
}

const isSimulated = (creator: InfluencerProfile) => !!creator.demo && isLocalDemo();

async function creatorOf(order: Order): Promise<InfluencerProfile> {
  const creator = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, order.influencerAddress));
  if (!creator) throw new HttpError(409, "The payout wallet does not belong to a registered creator.");
  if (!isSimulated(creator) && (creator.demo || !scanPlatformOf(creator.platform))) {
    throw new HttpError(409, `${creator.platform} does not publish view counts, so reach cannot be verified.`);
  }
  return creator;
}

/** The deposit as the contract holds it. Amount, creator and lock time are never taken from the browser. */
async function fundedDeposit(order: Order): Promise<EscrowRecord> {
  let deposit: EscrowRecord;
  try {
    deposit = await readEscrow(order.orderId, deploymentOf(order).escrow);
  } catch (e: any) {
    console.error("[settlement] escrow read", e?.shortMessage || e?.message);
    throw new HttpError(502, "Could not read the escrow contract. Is the blockchain node running?", "node_down");
  }
  if (deposit.state === "None") throw new HttpError(409, "No deposit exists on this chain for the order. The local chain was probably restarted; create a new order.");
  if (deposit.state === "Disputed" && Date.now() < deposit.dispute!.decideBy) {
    await syncOrder(order); // whoever opened it may have closed the tab before the app was told
    throw new HttpError(409, "The arbiter is deciding about this order. Nothing can be paid or refunded until then.", "disputed");
  }
  if (!["Funded", "Disputed"].includes(deposit.state)) throw new HttpError(409, "The deposit has already been released or refunded.");
  if (!sameAddress(deposit.influencer, order.influencerAddress)) throw new HttpError(409, "The on-chain beneficiary does not match this order's creator.");
  return deposit;
}

/** The creator's recent public posts, plus the submitted link if the scan did not include it. */
async function readPosts(order: Order, creator: InfluencerProfile, deposit: EscrowRecord): Promise<Snapshot[]> {
  if (isSimulated(creator)) return demoPosts(creator, order.campaign!.hashtag, deposit.lockedAt, order.campaign!.brief?.productName);
  let posts: Snapshot[];
  try {
    posts = await scanPosts(await fetchProfile(scanPlatformOf(creator.platform)!, creator.handle), 3);
  } catch (e: any) {
    throw new HttpError(502, `Could not read ${creator.handle}'s profile: ${e?.message}`);
  }
  const submitted = order.status.type === "ProofSubmitted" ? order.status.liveUrl : null;
  if (submitted && !posts.some((p) => p.url === submitted)) {
    const extra = await crawl(submitted).catch(() => null);
    if (extra && !posts.some((p) => postKey(p) === postKey(extra))) posts.push(extra);
  }
  await recordPosts(creator, posts);
  return posts;
}

interface Outcome {
  verification: VerificationResult;
  report: AuditReport | null;
  /** The post that earns the payout, or null. */
  winner: Snapshot | null;
  /** Posts that meet every term except that their views look bought or faked. */
  suspicious: { post: string; reason: string }[];
}

/**
 * Audits every post that could count: right author, published after the lock, names the product, at the target, all proven,
 * and no signs that the views are not real. Posts with the campaign hashtag come first; the hashtag is preferred, not
 * required.
 */
async function judge(order: Order, creator: InfluencerProfile, deposit: EscrowRecord, posts: Snapshot[]): Promise<Outcome> {
  const { hashtag, targetViews, brief } = order.campaign!;
  const isTagged = (p: Snapshot) => hasHashtag(p.text, hashtag);
  const all = await readOrders();
  const [used, held] = [usedPostKeys(all, order.orderId), heldPosts(all)];
  const recent = posts.filter((p) => isTagged(p) || p.postedAt === null || p.postedAt >= deposit.lockedAt);
  const candidates = recent.filter((p) => !isUsed(used, p)).sort((a, b) => Number(isTagged(b)) - Number(isTagged(a)));

  const historyOf = await snapshotHistory();
  const reports = candidates
    .slice(0, MAX_CANDIDATES)
    .map((snap) => buildReport({ url: snap.url, orderId: order.orderId, expectedHandle: creator.handle, orderCreatedAt: deposit.lockedAt, targetViews, requirements: { productName: brief?.productName } }, snap, historyOf(snap)));
  const byViews = (a: AuditReport, b: AuditReport) => (b.snapshot?.views ?? -1) - (a.snapshot?.views ?? -1);
  const tagFirst = (a: AuditReport, b: AuditReport) => Number(isTagged(b.snapshot!)) - Number(isTagged(a.snapshot!)) || byViews(a, b);
  const keyOf = (r: AuditReport) => postKey(r.snapshot!);
  const suspicious = reports
    .filter((r) => isDelivered(r) && !isReleasable(r))
    .map((r) => ({ post: keyOf(r), reason: viewWarnings(r.flags).map((f) => f.message).join(" ") }));
  const winner = reports.filter((r) => isReleasable(r) && !held.has(keyOf(r))).sort(tagFirst)[0];
  const stopped = winner ? undefined : reports.filter(isDelivered).sort(tagFirst)[0];
  const best = winner ?? stopped ?? [...reports].sort(tagFirst)[0];
  if (best) await saveReport(best);

  const s = best?.snapshot;
  const what = s && isTagged(s) ? `#${hashtag} post` : "post";
  return {
    report: best ?? null,
    winner: winner?.snapshot ?? null,
    suspicious,
    verification: {
      checkedAt: Date.now(),
      passed: !!winner,
      held: !!stopped || undefined,
      postsScanned: posts.length,
      matchingPosts: posts.filter(isTagged).length,
      simulated: isSimulated(creator) || undefined,
      summary: winner
        ? `${s!.views!.toLocaleString("en-US")} public views on a ${what}, target ${targetViews.toLocaleString("en-US")}.`
        : stopped
        ? `The post reached the target, but its views do not look real, so payment is on hold. ${suspicious.find((x) => x.post === keyOf(stopped))?.reason ?? `Found in an earlier check: ${held.get(keyOf(stopped))}`} Either side can ask the arbiter to decide.`
        : !candidates.length && recent.length
        ? "The only eligible posts already paid out another order. Each post can pay one order."
        : !candidates.length
        ? `No post by ${creator.handle} since the deposit, among their ${posts.length} most recent.`
        : `Best ${what}: ${best!.checks.filter((c) => c.pass !== true).map((c) => c.detail).join("; ") || best!.summary}`,
      bestPost: s ? { url: s.url, postId: s.postId, views: s.views, likes: s.likes, postedAt: s.postedAt } : undefined,
      reportId: best?.id,
      reportHash: best?.reportHash,
    },
  };
}

/** Records the outcome. A winning post is claimed under the store lock, so two orders cannot both be paid for it. */
const claim = (order: Order, { verification, winner, suspicious }: Outcome): Promise<Order> =>
  patchOrder(order.orderId, (o, all) => {
    if (!CLAIMABLE.includes(o.status.type)) throw new HttpError(409, "This order changed while it was being checked. Reload and try again.");
    const known = o.heldPosts ?? [];
    const added = suspicious.filter((s) => !known.some((k) => k.post === s.post));
    const next: Order = { ...o, verification, heldPosts: added.length ? [...known, ...added] : o.heldPosts };
    if (!winner) return next;
    if (isUsed(usedPostKeys(all, o.orderId), winner)) throw new HttpError(409, "That post was just used to release another order.");
    return { ...next, claimedPosts: [...new Set([...(o.claimedPosts ?? []), postKey(winner)])] };
  });

/**
 * Asks for the payout signature and stores it. If this fails the post stays claimed: the canister may have signed and only
 * the answer got lost, and a freed post could then pay for a second order. Trying again is safe, because the canister
 * returns the same voucher for the same order.
 */
async function sign(order: Order, deposit: EscrowRecord, post: Snapshot, platform: string): Promise<Order> {
  try {
    const evmTxHash = order.evmTxHash || (await fundingTx(order.orderId, deploymentOf(order).escrow)) || "";
    const settlement = await issueSettlement({
      order: { ...order, evmTxHash },
      orderIdBytes32: toOrderIdBytes32(order.orderId),
      escrow: deploymentOf(order).escrow,
      signer: deposit.signer,
      amount: deposit.amount,
      proofUrl: post.url,
      platform,
    });
    const approved = await patchOrder(order.orderId, (o) => {
      if (!CLAIMABLE.includes(o.status.type)) throw new Error(`order became ${o.status.type} while its payout was being signed`);
      // A dispute that was opened while the payout was being signed stays open. The contract holds the money meanwhile.
      const approved: Order["status"] = { type: "Approved" };
      const status = o.status.type === "Disputed" && order.status.type !== "Disputed" ? { ...o.status, previous: approved } : approved;
      return { ...o, evmTxHash, status, ...settlement };
    });
    console.info(`[settlement] order ${order.orderId}: payout signed by ${settlement.signedBy}, nonce ${settlement.nonce}, post ${postKey(post)}`);
    return approved;
  } catch (e: any) {
    // The cause can name hosts, principals and keys, so it goes to the log and not to the browser.
    console.error(`[settlement] order ${order.orderId}: signing failed:`, e?.message || e);
    await patchOrder(order.orderId, (o) => (o.verification ? { ...o, verification: { ...o.verification, summary: `${o.verification.summary} The payout could not be signed yet. Try again.` } } : o));
    throw new HttpError(502, "The post passed, but the payout could not be signed. Try again in a moment.", "signing_failed");
  }
}
