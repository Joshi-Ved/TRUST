import { ADVERTISER, call, jar, signedInAs, STRANGER } from "./helpers/app";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Wallet } from "ethers";
import { POST as nonce } from "../app/api/auth/nonce/route";
import { DELETE as signOut, GET as session, POST as signIn } from "../app/api/auth/session/route";
import { DELETE as removeAddress, GET as addresses, POST as saveAddress } from "../app/api/addresses/route";
import { analyticsAuthError } from "../lib/server/analyticsAuth";
import { seal, sessionAddress, spendNonce } from "../lib/server/session";

beforeEach(() => jar.clear());
const wallet = Wallet.createRandom();
const challenge = async (address = wallet.address) => (await call(nonce, { body: { address } })).data.message as string;

test("a wallet signs in by answering its challenge, and signs out again", async () => {
  const message = await challenge();
  assert.match(message, new RegExp(`^localhost:3000 wants you to sign in with your Ethereum account:\n${wallet.address}\n`));
  assert.deepEqual(await call(signIn, { body: { signature: await wallet.signMessage(message) } }), { status: 200, data: { address: wallet.address } });
  assert.equal((await call(session)).data.address, wallet.address);
  await call(signOut, { method: "DELETE" });
  assert.equal((await call(session)).data.address, null);
});

test("a copied challenge cookie and signature cannot be used a second time", async () => {
  const signature = await wallet.signMessage(await challenge());
  const copied = new Map(jar);
  assert.equal((await call(signIn, { body: { signature } })).status, 200);
  jar.clear();
  for (const [k, v] of copied) jar.set(k, v);
  assert.equal((await call(signIn, { body: { signature } })).status, 401);
  assert.equal(await sessionAddress(), null);
});

test("another wallet's signature, a broken signature and a missing challenge are all refused", async () => {
  const other = Wallet.createRandom();
  assert.match((await call(signIn, { body: { signature: await other.signMessage(await challenge()) } })).data.error, /different wallet/);
  await challenge();
  assert.match((await call(signIn, { body: { signature: "0x12" } })).data.error, /not a valid signature/);
  assert.match((await call(signIn, { body: { signature: "0x12" } })).data.error, /expired/);
  assert.equal((await call(nonce, { body: { address: "0x123" } })).status, 400);
  assert.equal((await call(nonce, { body: { address: 5 } })).status, 400);
});

test("a nonce is spent once and forgotten after it would have expired anyway", () => {
  assert.equal(spendNonce("n1", 1_000), true);
  assert.equal(spendNonce("n1", 2_000), false);
  assert.equal(spendNonce("n1", 1_000 + 5 * 60_000 + 1), true);
});

test("a session token edited by hand is worthless", async () => {
  jar.set("trust_session", await seal("trust_challenge", { address: ADVERTISER }, 60));
  assert.equal(await sessionAddress(), null);
  jar.set("trust_session", "a.b.c");
  assert.equal(await sessionAddress(), null);
});

test("address books are private to each wallet, and saving an address again replaces its label", async () => {
  assert.equal((await call(addresses)).status, 401);
  await signedInAs(ADVERTISER);
  await call(saveAddress, { body: { address: STRANGER.toLowerCase(), label: "Old" } });
  const { data } = await call(saveAddress, { body: { address: STRANGER, label: " New ", note: "n" } });
  assert.deepEqual(data.map((e: any) => [e.address, e.label, e.note]), [[STRANGER, "New", "n"]]);
  assert.equal((await call(saveAddress, { body: { address: "nope", label: "x" } })).status, 400);
  assert.equal((await call(saveAddress, { body: { address: STRANGER, label: " " } })).status, 400);
  await signedInAs(STRANGER);
  assert.deepEqual((await call(addresses)).data, []);
  await call(removeAddress, { method: "DELETE", path: `/api/addresses?address=${STRANGER}` });
  await signedInAs(ADVERTISER);
  assert.equal((await call(addresses)).data.length, 1, "another wallet cannot delete from this book");
  assert.deepEqual((await call(removeAddress, { method: "DELETE", path: `/api/addresses?address=${STRANGER}` })).data, []);
});

test("an address book stops at 200 entries", async () => {
  await signedInAs(CREATOR_WITH_FULL_BOOK);
  const { updateJson } = await import("../lib/server/jsonStore");
  const full = Array.from({ length: 200 }, (_, i) => ({ address: `0x${String(i).padStart(40, "0")}`, label: "x", addedAt: 0 }));
  await updateJson<Record<string, unknown>>("addressBooks.json", {}, (all) => ({ ...all, [CREATOR_WITH_FULL_BOOK.toLowerCase()]: full }));
  assert.equal((await call(saveAddress, { body: { address: STRANGER, label: "one too many" } })).status, 409);
});
const CREATOR_WITH_FULL_BOOK = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

test("analytics key: required in production, optional in development, compared in full", () => {
  const env = process.env as Record<string, string | undefined>;
  const req = (key?: string) => new Request("http://a.test", { headers: key ? { "x-analytics-key": key } : {} });
  const before = env.NODE_ENV;
  try {
    assert.equal(analyticsAuthError(req()), null);
    env.NODE_ENV = "production";
    assert.equal(analyticsAuthError(req())?.status, 503);
    env.ANALYTICS_API_KEY = "k".repeat(32);
    assert.equal(analyticsAuthError(req())?.status, 401);
    assert.equal(analyticsAuthError(req("k"))?.status, 401);
    assert.equal(analyticsAuthError(req("k".repeat(32))), null);
  } finally {
    env.NODE_ENV = before;
    delete env.ANALYTICS_API_KEY;
  }
});
