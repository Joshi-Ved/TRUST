import { json, mockFetch, restoreFetch } from "./helpers/app";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { api, ApiError, SIGNED_OUT_EVENT } from "../lib/api";
import { newOrderId, recordOrder, recoverOrders, rememberTerms } from "../lib/createOrder";
import { authenticity } from "../lib/influencers";
import { compact, formatCount, formatUsdc, shortAddress } from "../lib/utils";

// The few browser features this code uses.
const kept = new Map<string, string>();
const events: string[] = [];
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  window: { dispatchEvent: (e: Event) => events.push(e.type) },
});
beforeEach(() => (kept.clear(), (events.length = 0)));
afterEach(restoreFetch);

const OWNER = "0xAb";
const terms = (orderId: string) => ({ orderId, targetViews: 5, brief: { productName: "p", keyMessage: "k", link: "", mention: "" } });
const pending = () => JSON.parse(kept.get("trust.pendingOrders") ?? "[]").map((p: any) => p.orderId);
const age = (hours: number) => kept.set("trust.pendingOrders", JSON.stringify(JSON.parse(kept.get("trust.pendingOrders")!).map((p: any) => ({ ...p, savedAt: Date.now() - hours * 3_600_000 }))));

test("api returns the answer, and turns failures into errors written for the user", async () => {
  mockFetch((_u, init) => json({ got: init!.method, body: init!.body ?? null }));
  assert.deepEqual(await api("/x"), { got: "GET", body: null });
  assert.deepEqual(await api("/x", { method: "POST", body: { a: 1 } }), { got: "POST", body: '{"a":1}' });
  mockFetch(() => json({ error: "No.", code: "c" }, 409));
  await assert.rejects(api("/x"), (e: any) => e instanceof ApiError && e.status === 409 && e.code === "c" && e.message === "No.");
  mockFetch(() => new Response("<html>", { status: 502 }));
  await assert.rejects(api("/x"), /HTTP 502/);
  mockFetch(() => Promise.reject(new Error("refused")));
  await assert.rejects(api("/x"), /not responding/);
  mockFetch(() => Promise.reject(Object.assign(new Error(), { name: "AbortError" })));
  await assert.rejects(api("/x"), { name: "AbortError" });
});

test("an ended session is announced to the page", async () => {
  mockFetch(() => json({ error: "Sign in", code: "signed_out" }, 401));
  await assert.rejects(api("/x"));
  assert.deepEqual(events, [SIGNED_OUT_EVENT]);
});

test("order ids are unpredictable and fit the contract's 31 bytes", () => {
  const ids = new Set(Array.from({ length: 100 }, newOrderId));
  assert.equal(ids.size, 100);
  for (const id of ids) assert.match(id, /^ord_[0-9a-f]{20}$/);
});

test("terms are kept until the server has the order, and an order it already has counts as saved", async () => {
  rememberTerms(OWNER, terms("a"));
  mockFetch(() => json({ orderId: "a" }));
  assert.equal((await recordOrder(terms("a")))?.orderId, "a");
  assert.deepEqual(pending(), []);
  rememberTerms(OWNER, terms("b"));
  mockFetch(() => json({ error: "This order is already recorded." }, 409));
  assert.equal(await recordOrder(terms("b")), null);
  assert.deepEqual(pending(), []);
});

test("terms of a locked deposit survive any outage, however long ago the deposit was", async () => {
  for (const reply of [() => Promise.reject(new Error("down")), () => json({ error: "node" }, 502), () => json({ error: "indexing" }, 503), () => json({ error: "sign in" }, 401)]) {
    kept.clear();
    rememberTerms(OWNER, terms("a"));
    age(48);
    mockFetch(reply);
    assert.equal(await recoverOrders(OWNER), 0);
    assert.deepEqual(pending(), ["a"]);
  }
});

test("terms are dropped once the server has found no deposit for a day, and other wallets' terms are left alone", async () => {
  rememberTerms(OWNER, terms("a"));
  rememberTerms("0xcd", terms("other"));
  mockFetch(() => json({ error: "No funded escrow deposit exists for this order." }, 409));
  await recoverOrders(OWNER);
  assert.deepEqual(pending(), ["a", "other"], "it may still be confirming");
  age(25);
  await recoverOrders(OWNER.toLowerCase());
  assert.deepEqual(pending(), ["other"]);
  kept.set("trust.pendingOrders", "{broken");
  assert.equal(await recoverOrders(OWNER), 0);
});

test("numbers are shown the same way everywhere", () => {
  assert.equal(formatUsdc(1_234_500_000n), "$1,234.50");
  assert.equal(formatCount(null), "Not public");
  assert.equal(formatCount(0), "0");
  assert.equal(compact(68_500), "68.5K");
  assert.equal(shortAddress("0x1234567890abcdef"), "0x1234…cdef");
  assert.equal(authenticity({ botScorePct: 20 } as any), 0);
  assert.equal(authenticity({ botScorePct: 20, verified: { authenticityScore: 88 } } as any), 88);
});
