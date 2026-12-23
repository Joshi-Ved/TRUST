import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyOrigin, corsHeaders, parseAllowedOrigins } from "../lib/cors";
import { applyOrderAction, roleOf } from "../lib/orderActions";
import type { Order } from "../lib/icp-agent";
import { rateLimit, route } from "../lib/server/http";
import { seal, unseal } from "../lib/server/session";
import { isUsed, usedPostKeys } from "../lib/server/release";

test("CORS: same site passes, listed origins pass, everyone else is foreign", () => {
  const allowed = parseAllowedOrigins("https://partner.test, https://b.test");
  assert.equal(classifyOrigin("http://localhost:3000", "localhost:3000", allowed), "same");
  assert.equal(classifyOrigin("https://partner.test", "app.test", allowed), "allowed");
  for (const o of ["https://evil.test", "https://partner.test.evil.test", "null", "https://app.test:444"]) assert.equal(classifyOrigin(o, "app.test", allowed), "foreign", o);
  assert.equal((corsHeaders("https://partner.test") as Record<string, string>)["Access-Control-Allow-Origin"], "https://partner.test");
});

test("a session cannot be forged, altered, reused under another name or kept past its end", async () => {
  const token = await seal("trust_session", { address: "0xabc" }, 60);
  assert.equal((await unseal<{ address: string }>("trust_session", token))?.address, "0xabc");
  assert.equal(await unseal("trust_challenge", token), null);
  const [body, mac] = token.split(".");
  const other = Buffer.from(JSON.stringify({ address: "0xdef", exp: Date.now() + 60_000 })).toString("base64url");
  assert.equal(await unseal("trust_session", `${other}.${mac}`), null);
  assert.equal(await unseal("trust_session", `${body}.`), null);
  assert.equal(await unseal("trust_session", undefined), null);
  assert.equal(await unseal("trust_session", await seal("trust_session", { address: "0xabc" }, -1)), null);
});

const order = (type: string, extra = {}): Order => ({
  orderId: "ord_1", evmTxHash: "0x", advertiserAddress: "0xAAA", influencerAddress: "0xBBB", amountUsdcRaw: 1, createdAt: 0, nonce: 0, status: { type, ...extra } as any,
});

test("orders move only along allowed steps, by the right party", () => {
  assert.equal(roleOf(order("Accepted"), "0xaaa"), "advertiser");
  assert.equal(roleOf(order("Accepted"), "0xccc"), null);
  assert.equal(applyOrderAction(order("PaymentVerified"), { action: "accept" }, "creator").status.type, "Accepted");
  assert.throws(() => applyOrderAction(order("PaymentVerified"), { action: "accept" }, "advertiser"));
  assert.throws(() => applyOrderAction(order("Settled"), { action: "accept" }, "creator"));
  assert.throws(() => applyOrderAction(order("Accepted"), { action: "toString" } as any, "creator"));
  for (const liveUrl of ["javascript:alert(1)", "http://127.0.0.1/x", "https://evil.test/status/1", ""]) {
    assert.throws(() => applyOrderAction(order("Accepted"), { action: "submitProof", liveUrl }, "creator"), undefined, liveUrl);
  }
  const posted = applyOrderAction(order("Accepted"), { action: "submitProof", liveUrl: "https://x.com/a/status/1" }, "creator", 5);
  const disputed = applyOrderAction(posted, { action: "dispute", reason: "wrong link" }, "advertiser");
  assert.deepEqual(applyOrderAction(disputed, { action: "withdrawDispute" }, "advertiser").status, posted.status);
});

test("one post cannot pay two orders", () => {
  const paid = { ...order("Approved"), verification: { checkedAt: 1, passed: true, summary: "", postsScanned: 1, matchingPosts: 1, bestPost: { url: "https://x.com/a/status/9", postId: "9", views: 1, likes: 1, postedAt: 1 } } } as Order;
  const snap = { platform: "x", postId: "9", url: "https://twitter.com/a/status/9" } as any;
  assert.equal(isUsed(usedPostKeys([paid], "ord_2"), snap), true);
  assert.equal(isUsed(usedPostKeys([paid], "ord_1"), snap), false);
});

test("rate limits count per wallet, and unexpected errors stay on the server", async () => {
  const req = new Request("http://app.test/api/x");
  for (let i = 0; i < 3; i++) rateLimit(req, "t", 3, "0xa");
  assert.throws(() => rateLimit(req, "t", 3, "0xa"), (e: any) => e.status === 429);
  rateLimit(req, "t", 3, "0xb");
  const log = console.error;
  console.error = () => {};
  const res = await route(async () => { throw new Error("password=hunter2"); })(req);
  console.error = log;
  assert.equal(res.status, 500);
  assert.doesNotMatch(await res.text(), /hunter2/);
});
