import { call, json, mockFetch, quietly, restoreFetch } from "./helpers/app";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { NextRequest } from "next/server";
import { HttpError, rateLimit, readBody, readText, route, sameAddress, text } from "../lib/server/http";
import { appOrigin } from "../lib/server/origin";
import { proxy } from "../proxy";
import { POST as rpc } from "../app/api/rpc/route";

afterEach(restoreFetch);
const from = (ip?: string) => new Request("http://app.test/x", ip ? { headers: { "x-forwarded-for": ip } } : undefined);
const refused = (job: () => void) => {
  try {
    job();
    return false;
  } catch (e: any) {
    return e.status === 429;
  }
};

test("rate limit: one visitor over their limit does not use up the allowance of the others", () => {
  for (let i = 0; i < 500; i++) refused(() => rateLimit(from("9.9.9.9"), "shared", 5));
  assert.equal(refused(() => rateLimit(from("9.9.9.9"), "shared", 5)), true);
  assert.equal(refused(() => rateLimit(from("1.2.3.4"), "shared", 5)), false);
});

test("rate limit: forged addresses together stop at 20 times the individual limit", () => {
  let accepted = 0;
  for (let i = 0; i < 500; i++) if (!refused(() => rateLimit(from(`10.0.${i >> 8}.${i & 255}`), "forged", 2))) accepted++;
  assert.equal(accepted, 40);
});

test("rate limit: refused forged addresses are not remembered, so the table cannot grow without end", () => {
  const table = (globalThis as any).__trustHits as Map<string, unknown>;
  for (let i = 0; i < 300; i++) refused(() => rateLimit(from(`f-${i}`), "grow", 1));
  assert.ok([...table.keys()].filter((k) => k.startsWith("grow:")).length <= 21);
});

test("rate limit: uses the address added by the nearest proxy, and frees the caller when the window ends", async () => {
  rateLimit(from("spoofed, 7.7.7.7"), "window", 1, undefined, 30);
  assert.equal(refused(() => rateLimit(from("other, 7.7.7.7"), "window", 1, undefined, 30)), true);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(refused(() => rateLimit(from("7.7.7.7"), "window", 1, undefined, 30)), false);
});

test("request bodies over the limit are refused with 413, whether or not the size is declared", async () => {
  const post = (body: string, headers?: Record<string, string>) => new Request("http://a.test", { method: "POST", body, headers });
  await assert.rejects(readText(post("12345", { "content-length": "5" }), 4), (e: any) => e.status === 413);
  await assert.rejects(readText(post("12345"), 4), (e: any) => e.status === 413);
  assert.equal(await readText(post("héllo"), 6), "héllo", "exactly at the limit, counted in bytes");
  assert.equal(await readText(new Request("http://a.test"), 4), "");
});

test("JSON bodies must be objects", async () => {
  for (const body of ["[1]", '"x"', "null", "{", ""]) {
    await assert.rejects(readBody(new Request("http://a.test", { method: "POST", body })), (e: any) => e.status === 400, body);
  }
  assert.deepEqual(await readBody(new Request("http://a.test", { method: "POST", body: '{"a":1}' })), { a: 1 });
});

test("route answers HttpErrors with their status and code, and hides anything else", async () => {
  assert.deepEqual(await call(route(async () => { throw new HttpError(418, "teapot", "tea"); })), { status: 418, data: { error: "teapot", code: "tea" } });
  const { result, log } = await quietly(() => call(route(async () => { throw new Error("db password"); })));
  assert.equal(result.status, 500);
  assert.doesNotMatch(JSON.stringify(result.data), /password/);
  assert.match(log, /db password/);
});

test("text trims and cuts strings and drops everything else, and a missing address never matches", () => {
  assert.equal(text("  abcdef ", 3), "abc");
  assert.equal(text(5, 3), "");
  assert.equal(sameAddress(undefined, undefined), false);
  assert.equal(sameAddress("0xAb", "0xaB"), true);
});

test("the sign-in origin never comes from a header in production", () => {
  const env = process.env as Record<string, string | undefined>;
  const req = new Request("http://x.test", { headers: { host: "evil.test" } });
  assert.equal(appOrigin(req).host, "evil.test", "development accepts any host name of this machine");
  const before = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    assert.throws(() => appOrigin(req), (e: any) => e.status === 503);
    env.APP_ORIGIN = "https://trust.example";
    assert.equal(appOrigin(req).host, "trust.example");
  } finally {
    env.NODE_ENV = before;
    delete env.APP_ORIGIN;
  }
});

test("proxy: writes from other sites are refused, reads pass, and pages get a fresh script nonce", async () => {
  const api = (method: string, origin?: string) => proxy(new NextRequest("http://app.test/api/orders", { method, headers: { host: "app.test", ...(origin ? { origin } : {}) } }));
  assert.equal(api("POST", "https://evil.test").status, 403);
  assert.equal(api("OPTIONS", "https://evil.test").status, 403);
  assert.equal(api("OPTIONS", "http://app.test").status, 204);
  assert.equal(api("POST", "http://app.test").status, 200);
  assert.equal(api("GET", "https://evil.test").headers.get("access-control-allow-origin"), null);
  const page = () => proxy(new NextRequest("http://app.test/data")).headers.get("content-security-policy")!;
  assert.match(page(), /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  assert.match(page(), /frame-ancestors 'none'/);
  assert.notEqual(page(), page());
});

const forwarded: any[] = [];
const node = () => {
  forwarded.length = 0;
  mockFetch((_url, init) => (forwarded.push(JSON.parse(String(init!.body))), json({ jsonrpc: "2.0", id: 1, result: "0x1" })));
};

test("rpc: an allowed call reaches the node and its answer comes back", async () => {
  node();
  const r = await call(rpc, { body: { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] } });
  assert.deepEqual([r.status, r.data.result], [200, "0x1"]);
  assert.deepEqual(forwarded, [{ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }]);
});

test("rpc: a forbidden method is never forwarded, however it is hidden", async () => {
  node();
  const bad = { id: 1, method: "hardhat_setBalance", params: [] };
  for (const body of [bad, [bad], [null, bad], [0, bad], ["", bad], [false, bad], [{ id: 1, method: "eth_chainId" }, bad], [[bad]], { method: ["eth_call"] }, { method: "toString" }]) {
    assert.ok([400, 403].includes((await call(rpc, { body })).status), JSON.stringify(body));
  }
  assert.equal(forwarded.length, 0);
});

test("rpc: fields the node might read differently are stripped", async () => {
  node();
  await call(rpc, { body: '{"id":1,"method":"eth_call","Method":"debug_traceCall","params":[]}' });
  assert.deepEqual(forwarded, [{ jsonrpc: "2.0", id: 1, method: "eth_call", params: [] }]);
});

test("rpc: bad JSON, empty and oversized batches, and a dead node each get a clear status", async () => {
  node();
  assert.equal((await call(rpc, { body: "{" })).status, 400);
  assert.equal((await call(rpc, { body: [] })).status, 400);
  assert.equal((await call(rpc, { body: Array(51).fill({ method: "eth_chainId" }) })).status, 400);
  assert.equal((await call(rpc, { body: `"${"x".repeat(256 * 1024)}"` })).status, 413);
  mockFetch(() => Promise.reject(new Error("ECONNREFUSED")));
  assert.deepEqual((await call(rpc, { body: { method: "eth_chainId" } })).data.code, "node_down");
});
