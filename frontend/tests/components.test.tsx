import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup as html } from "react-dom/server";
import { AuditReport } from "../components/audit/AuditReport";
import { BarList, TimeChart } from "../components/charts";
import { Lane } from "../components/orders/Lane";
import { OrderCard } from "../components/orders/OrderCard";
import { Button, Field, Notice } from "../components/ui";
import { WalletProvider } from "../components/web3/WalletProvider";
import { buildReport } from "../lib/audit/analyze";
import type { Order } from "../lib/icp-agent";
import type { OrderRole } from "../lib/orderActions";

/** What the server sends before any script runs. Clicks and wallet flows are not covered here. */

test("the lane marks finished, current and stopped stages in words, not only in colour", () => {
  assert.equal((html(<Lane status="Accepted" />).match(/, done/g) ?? []).length, 2);
  assert.match(html(<Lane status="Accepted" />), /aria-current="step"[^]*Posted/);
  assert.match(html(<Lane status="Disputed" />), /Disputed/);
  assert.equal((html(<Lane status="Settled" />).match(/, done/g) ?? []).length, 5);
});

test("an audit report shows unknown counts as not public and escapes the post's text", () => {
  const snap = { fetchedAt: 1, platform: "x", source: "t", url: "https://x.com/a/status/1", postId: "1", author: "a", authorFollowers: 5, text: "<script>alert(1)</script>", postedAt: 1, views: null, likes: 3, reposts: null, replies: null } as const;
  const out = html(<AuditReport report={buildReport({ url: snap.url, targetViews: 5 }, snap, [])} />);
  assert.match(out, /Not public/);
  assert.match(out, /Partly verified/);
  assert.doesNotMatch(out, /<script>/);
  assert.match(html(<AuditReport report={buildReport({ url: snap.url }, null, [], "gone")} />), /Could not verify[^]*gone\./);
});

const DAY = 86_400_000;
const order = (over: Partial<Order> = {}): Order => ({
  orderId: "ord_1", evmTxHash: "0x", advertiserAddress: "0x" + "a".repeat(40), influencerAddress: "0x" + "b".repeat(40), arbiter: "0x" + "c".repeat(40), amountUsdcRaw: 250_000_000, status: { type: "ProofSubmitted", liveUrl: "https://x.com/a/status/1", platform: "X", submittedAt: 1 },
  createdAt: Date.now() - DAY, nonce: 1, refundableAt: Date.now() + 9 * DAY, campaign: { hashtag: "trust_bc", targetViews: 5, brief: { productName: "Acme", keyMessage: "k" } }, ...over,
});
const card = (o: Order, role: OrderRole) => html(<WalletProvider><OrderCard order={o} role={role} act={async () => {}} reload={async () => {}} /></WalletProvider>);
const buttons = (o: Order, role: OrderRole) => [...card(o, role).matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);
const disputed = (decideBy: number, over: Partial<Order> = {}) =>
  order({ status: { type: "Disputed", previous: { type: "Accepted" } }, dispute: { openedBy: "advertiser", openedAt: decideBy - 14 * DAY, decideBy, statements: [{ by: "advertiser", at: 1, text: "<b>wrong</b>" }] }, ...over });

test("an order offers each side the steps it can take, and the arbiter the decision", () => {
  assert.deepEqual(buttons(order(), "creator"), ["Check views", "Change the link", "Ask the arbiter"]);
  assert.deepEqual(buttons(order(), "advertiser"), ["Check views", "Report a problem"]);
  const open = disputed(Date.now() + 5 * DAY, { signature: "0x1" });
  assert.deepEqual(buttons(open, "arbiter"), ["Show the view check", "Pay the creator", "Refund the advertiser", "Add a statement"]);
  assert.deepEqual(buttons(open, "creator"), ["Add a statement"], "a signed payout waits for the decision");
  assert.deepEqual(buttons(open, "advertiser"), ["Add a statement", "Withdraw the dispute"]);
  assert.deepEqual(buttons(order({ status: { type: "Refunded" }, dispute: { ...open.dispute!, outcome: "advertiser" } }), "arbiter"), ["Show the view check"]);
  assert.match(card(open, "creator"), /Disputed by the advertiser[^]*&lt;b&gt;wrong/);
});

test("when the arbiter is late the creator can collect first and the advertiser is refunded three days later", () => {
  assert.ok(buttons(disputed(Date.now() - DAY, { signature: "0x1" }), "creator").includes("Collect $250.00"));
  assert.ok(buttons(disputed(Date.now() - DAY), "creator").includes("Check views"));
  const past = { refundableAt: Date.now() - DAY };
  assert.ok(!buttons(disputed(Date.now() - 2 * DAY, past), "advertiser").includes("Take the money back"));
  assert.ok(buttons(disputed(Date.now() - 4 * DAY, past), "advertiser").includes("Take the money back"));
  assert.deepEqual(buttons(order({ status: { type: "Accepted" }, ...past }), "creator"), ["Add the post link"], "too late to dispute");
});

test("a creator reads what the post must name, and why a payment is on hold", () => {
  assert.match(card(order({ status: { type: "PaymentVerified" } }), "creator"), /has to name Acme/);
  const held = order({ verification: { checkedAt: 1, passed: false, held: true, summary: "s", postsScanned: 1, matchingPosts: 0 } });
  assert.match(card(held, "creator"), /do not look real[^]*Ask the arbiter/);
});

test("charts draw one mark per point and nothing for no data", () => {
  const points = [{ label: "a", value: 0 }, { label: "b", value: 10, warning: "odd" }];
  assert.match(html(<TimeChart name="Views" points={points} reference={{ value: 5, label: "Target" }} />), /2 points[^]*Target/);
  assert.equal(html(<TimeChart name="Views" points={[]} />), "");
  assert.match(html(<TimeChart name="Views" points={Array.from({ length: 61 }, (_, i) => ({ label: `${i}`, value: i }))} />), /<polyline/);
  assert.equal((html(<BarList points={points} />).match(/<li/g) ?? []).length, 2);
});

test("form fields tie their label and error to the control, and busy buttons cannot be pressed", () => {
  const out = html(<Field label="Amount" error="Too low">{(p) => <input {...p} />}</Field>);
  const id = out.match(/for="([^"]+)"/)![1];
  assert.ok(out.includes(`id="${id}"`) && out.includes(`aria-describedby="${id}-note"`) && out.includes('aria-invalid="true"'));
  assert.match(html(<Button busy>Go</Button>), /disabled=""[^>]*aria-busy="true"/);
  assert.match(html(<Notice tone="bad">x</Notice>), /role="alert"/);
});
