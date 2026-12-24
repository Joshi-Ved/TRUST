import { ADVERTISER, ARBITER, call, CREATOR, json, mockFetch, orderCtx, quietly, restoreFetch, signedInAs, STRANGER } from "./helpers/app";
import { FakeChain } from "./helpers/fakeChain";
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { verifyTypedData } from "ethers";
import { GET as reports } from "../app/api/audit/route";
import { GET as listOrders, POST as createOrder } from "../app/api/orders/route";
import { PATCH as changeOrder } from "../app/api/orders/[orderId]/route";
import { POST as verify } from "../app/api/verify-release/route";
import { CHAIN, DEPLOYMENTS, deploymentOf, toOrderIdBytes32 } from "../lib/chain";
import { awaitingRuling, deliverBy, refundOpensAt } from "../lib/orderActions";

import { upsertInfluencer } from "../lib/server/influencerStore";
import { readOrders } from "../lib/server/orderStore";

/** What a payout needs beyond the view count, and what happens when the two sides disagree. */

const chain = new FakeChain();
before(() => chain.start());
after(() => chain.stop());
afterEach(() => {
  restoreFetch();
  chain.before = null;
  DEPLOYMENTS.splice(1);
  (globalThis as any).__trustHits.clear();
});

const DAY = 86_400_000;
let count = 0;
const brief = { productName: "Acme Cloud", keyMessage: "Ships in two days" };
const step = (orderId: string, body: object) => call(changeOrder, { method: "PATCH", body, ctx: orderCtx(orderId) });
const check = async (orderId: string) => (await quietly(() => call(verify, { body: { orderId } }))).result;
const stored = async (orderId: string) => (await readOrders()).find((o) => o.orderId === orderId)!;
const say = (orderId: string, text: string) => step(orderId, { action: "statement", text });

async function booked(over: { contract?: string; lockedAt?: number } = {}) {
  const orderId = `ord_disp_${++count}`;
  chain.fund({ orderId, advertiser: ADVERTISER, influencer: CREATOR, lockedAt: Date.now() - count * 60_000 - 3_600_000, ...over });
  await signedInAs(ADVERTISER);
  const { status, data } = await call(createOrder, { body: { orderId, targetViews: 50_000, brief } });
  assert.equal(status, 201, JSON.stringify(data));
  return orderId;
}

/** Books a creator on X. Their timeline is whatever `posts` holds at the time of a check. */
async function bookedOnX(posts: { id: number; views: number; likes: number; text?: string; reposts?: number }[], followers = 1) {
  const handle = `seller${++count}`;
  const wallet = `0x${count.toString(16).padStart(40, "b")}`;
  await upsertInfluencer({ principal: "", evmAddress: wallet, handle: `@${handle}`, platform: "X / Twitter", followers, avgViews: 1, engagementRateBps: 1, botScorePct: 0 });
  const orderId = `ord_x_${count}`;
  chain.fund({ orderId, advertiser: ADVERTISER, influencer: wallet });
  await signedInAs(ADVERTISER);
  assert.equal((await call(createOrder, { body: { orderId, targetViews: 1_000, brief } })).status, 201);
  mockFetch((url) => {
    if (!url.includes("fxtwitter")) return null;
    if (url.includes("/statuses")) return json({ results: posts.map((p) => ({ type: "status", text: "I moved to Acme Cloud", url: `https://x.com/${handle}/status/${p.id}`, created_timestamp: Date.now() / 1000, reposts: 1, replies: 1, author: { screen_name: handle, followers }, ...p })) });
    return json({ user: { screen_name: handle, followers } });
  });
  return orderId;
}

test("a post that does not name the product is not paid, however popular, and the answer says why", async () => {
  const posts = [{ id: 9001, views: 90_000, likes: 3_000, text: "Holiday photo #trust_bc" }];
  const orderId = await bookedOnX(posts);
  const { data } = await check(orderId);
  assert.deepEqual([data.verification.passed, data.verification.held, data.order.signature], [false, undefined, undefined]);
  assert.equal(data.report.checks.find((c: any) => c.id === "product").pass, false);
  assert.match(data.verification.summary, /Not found in the post text/);
  posts.push({ id: 9002, views: 1_200, likes: 40, text: "Trying #AcmeCloud today" });
  assert.equal((await check(orderId)).data.verification.bestPost.postId, "9002", "a smaller post about the product is the one that counts");
});

test("a booking needs a product name that can be looked for", async () => {
  await signedInAs(ADVERTISER);
  for (const productName of [undefined, "", "X", "!!", 5]) {
    const r = await call(createOrder, { body: { orderId: "ord_unnamed", targetViews: 1, brief: { ...brief, productName } } });
    assert.deepEqual([r.status, /Name the product/.test(r.data.error)], [400, true], String(productName));
  }
});

test("a post with bought-looking views is held, even if it looks clean later, and in other orders too", async () => {
  const post = { id: 9101, views: 1_000_000, likes: 10 };
  const orderId = await bookedOnX([post]);
  const first = (await check(orderId)).data;
  assert.deepEqual([first.verification.passed, first.verification.held, first.order.signature], [false, true, undefined]);
  assert.match(first.verification.summary, /on hold.*Views may be inflated.*arbiter/);
  assert.equal(first.order.claimedPosts, undefined, "a held post is not used up");

  post.likes = 30_000; // likes bought afterwards
  const again = (await check(orderId)).data;
  assert.deepEqual([again.verification.passed, again.verification.held], [false, true]);
  assert.match(again.verification.summary, /earlier check.*Views may be inflated/);
  assert.equal((await stored(orderId)).heldPosts!.length, 1);
});

test("a held post does not stop a clean one, and few views for a large following is not a sign of bought views", async () => {
  const orderId = await bookedOnX([{ id: 9201, views: 500_000, likes: 5 }, { id: 9202, views: 2_000, likes: 60 }], 5_000_000);
  const { data } = await check(orderId);
  assert.equal(data.order.status.type, "Approved", JSON.stringify(data.verification));
  assert.equal(data.verification.bestPost.postId, "9202");
  assert.deepEqual(data.order.heldPosts.map((h: any) => h.post), ["9201"]);
});

test("a dispute stops the payout for both sides, the arbiter hears both and decides, and the record says so", async () => {
  const orderId = await booked();
  await signedInAs(ARBITER);
  const seen = async () => (await call(listOrders)).data.some((o: any) => o.orderId === orderId);
  assert.equal(await seen(), false, "an order without a dispute is none of the arbiter's business");
  assert.equal((await say(orderId, "hello")).status, 404);
  await signedInAs(ADVERTISER);
  assert.equal((await say(orderId, "hello")).status, 409, "nothing to discuss yet");

  chain.dispute(orderId, ADVERTISER);
  const { data } = await step(orderId, { action: "sync" });
  assert.deepEqual([data.status.type, data.dispute.openedBy, data.dispute.decideBy - data.dispute.openedAt], ["Disputed", "advertiser", 14 * DAY]);
  assert.equal((await say(orderId, "  ")).status, 409);
  await say(orderId, "The post insults us.");
  await signedInAs(CREATOR);
  assert.deepEqual([(await check(orderId)).data.code, (await step(orderId, { action: "accept" })).status], ["disputed", 409]);
  await say(orderId, "It is a review.");
  await signedInAs(STRANGER);
  assert.equal((await say(orderId, "me too")).status, 404);

  await signedInAs(ARBITER);
  assert.equal(await seen(), true);
  assert.equal((await call(reports, { path: `/api/audit?orderId=${orderId}` })).status, 200, "the arbiter can read the evidence");
  chain.finish(orderId, "Released", true);
  assert.deepEqual([(await step(orderId, { action: "sync" })).data].map((o) => [o.status.type, o.dispute.outcome]), [["Settled", "creator"]]);
  const final = (await say(orderId, "Reviews were agreed.")).data;
  assert.deepEqual(final.dispute.statements.map((s: any) => s.by), ["advertiser", "creator", "arbiter"]);
  await signedInAs(ADVERTISER);
  assert.equal((await say(orderId, "unfair")).status, 409, "the hearing is over");
});

test("a dispute the app was never told about still reaches the arbiter", async () => {
  const orderId = await booked();
  chain.dispute(orderId, CREATOR);
  await signedInAs(ARBITER);
  const mine = (await call(listOrders)).data.find((o: any) => o.orderId === orderId);
  assert.equal(mine.dispute.openedBy, "creator");
  const other = await booked();
  chain.dispute(other, CREATOR);
  await signedInAs(ADVERTISER);
  assert.equal((await check(other)).data.code, "disputed");
  assert.equal((await stored(other)).status.type, "Disputed", "checking the views notices it as well");
});

test("the arbiter still sees known disputes while the node is down", async () => {
  await signedInAs(ARBITER);
  chain.before = () => { throw new Error("down"); };
  const { result } = await quietly(() => call(listOrders));
  assert.equal(result.status, 200);
  assert.ok(result.data.length > 0);
});

test("withdrawing a dispute puts the order back where it was, with the contract's new refund date", async () => {
  const orderId = await booked();
  await signedInAs(CREATOR);
  await step(orderId, { action: "accept" });
  chain.dispute(orderId, CREATOR);
  await step(orderId, { action: "sync" });
  chain.withdraw(orderId);
  chain.deposits.get(toOrderIdBytes32(orderId))!.timeout += 5 * 86_400;
  const { data } = await step(orderId, { action: "sync" });
  assert.deepEqual([data.status.type, data.dispute.outcome], ["Accepted", "withdrawn"]);
  assert.equal(data.refundableAt - data.createdAt, 22 * DAY);
  chain.dispute(orderId, ADVERTISER, Date.now() + 5_000);
  const second = (await step(orderId, { action: "sync" })).data;
  assert.deepEqual([second.status.type, second.dispute.openedBy, second.dispute.outcome], ["Disputed", "advertiser", undefined]);
});

test("if the arbiter lets the time run out, a proven post is paid after all", async () => {
  const orderId = await booked({ lockedAt: Date.now() - 16 * DAY });
  chain.dispute(orderId, ADVERTISER, Date.now() - 15 * DAY);
  await step(orderId, { action: "sync" });
  const { data } = await check(orderId);
  assert.equal(data.order.status.type, "Approved", JSON.stringify(data));
  assert.equal((await step(orderId, { action: "sync" })).data.status.type, "Approved", "the old dispute does not come back");
  chain.finish(orderId, "Released");
  assert.equal((await step(orderId, { action: "sync" })).data.dispute.outcome, "undecided");
  assert.equal((await step(orderId, { action: "sync" })).data.status.type, "Settled");
});

test("a refund decided by the arbiter is recorded as one", async () => {
  const orderId = await booked();
  chain.dispute(orderId, CREATOR);
  await step(orderId, { action: "sync" });
  chain.finish(orderId, "Refunded", true);
  const { data } = await step(orderId, { action: "sync" });
  assert.deepEqual([data.status.type, data.dispute.outcome], ["Refunded", "advertiser"]);
  assert.deepEqual((await step(orderId, { action: "sync" })).data, data);
});

test("the app's dates follow the contract: collect until the refund date, and later while a dispute is open", () => {
  const order = { refundableAt: 100 * DAY } as any;
  assert.deepEqual([refundOpensAt(order), deliverBy(order), awaitingRuling(order)], [100 * DAY, 97 * DAY, false]);
  const disputed = { ...order, dispute: { openedAt: 99 * DAY, decideBy: 113 * DAY, statements: [] } };
  assert.equal(refundOpensAt(disputed), 116 * DAY);
  assert.deepEqual([awaitingRuling(disputed, 112 * DAY), awaitingRuling(disputed, 113 * DAY)], [true, false]);
  assert.equal(refundOpensAt({ ...order, dispute: { ...disputed.dispute, decideBy: 20 * DAY } }), 100 * DAY, "an early dispute does not bring the refund forward");
  assert.equal(refundOpensAt({ ...disputed, dispute: { ...disputed.dispute, outcome: "withdrawn" } }), 100 * DAY);
  assert.equal(deliverBy({} as any), undefined);
});

test("each side can make ten statements", async () => {
  const orderId = await booked();
  chain.dispute(orderId, ADVERTISER);
  await step(orderId, { action: "sync" });
  for (let i = 0; i < 10; i++) assert.equal((await say(orderId, `point ${i}`)).status, 200);
  assert.match((await say(orderId, "one more")).data.error, /at most 10/);
});

test("an order stays with the contract it was made with after a new version is deployed, also for its signature", async () => {
  const old = { ...CHAIN, escrow: "0x00000000000000000000000000000000000000A1", icpSigner: CHAIN.icpSigner, deploymentBlock: 7 };
  DEPLOYMENTS.push(old);
  const orderId = await booked({ contract: old.escrow });
  const order = await stored(orderId);
  assert.equal(order.escrow, old.escrow);
  assert.equal(deploymentOf(order), DEPLOYMENTS[1]);
  const fresh = await booked();
  assert.equal((await stored(fresh)).escrow, CHAIN.escrow);

  const { data } = await check(orderId);
  assert.equal(data.order.status.type, "Approved", JSON.stringify(data));
  const types = { ReleasePayout: [{ name: "orderId", type: "bytes32" }, { name: "influencer", type: "address" }, { name: "amount", type: "uint256" }, { name: "nonce", type: "uint256" }] };
  const signedFor = (verifyingContract: string) =>
    verifyTypedData({ name: "TRUST_ESCROW", version: "1.0.0", chainId: CHAIN.chainId, verifyingContract }, types, { orderId: toOrderIdBytes32(orderId), influencer: CREATOR, amount: 250_000_000n, nonce: data.order.nonce }, data.order.signature);
  assert.equal(signedFor(old.escrow), CHAIN.icpSigner);
  assert.notEqual(signedFor(CHAIN.escrow), CHAIN.icpSigner, "it is worth nothing in the new contract");
  chain.finish(orderId, "Released");
  assert.equal((await step(orderId, { action: "sync" })).data.status.type, "Settled");

  assert.throws(() => deploymentOf({ escrow: STRANGER }), /no longer knows/);
  assert.equal(deploymentOf({}), CHAIN);
});

test("a payout is signed only for the signer that is stored with the deposit", async () => {
  const orderId = await booked();
  chain.deposits.get(toOrderIdBytes32(orderId))!.signer = STRANGER;
  const r = await check(orderId);
  assert.deepEqual([r.status, r.data.code], [502, "signing_failed"]);
});
