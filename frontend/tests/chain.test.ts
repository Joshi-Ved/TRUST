import { ADVERTISER, call, CREATOR, quietly, signedInAs, STRANGER } from "./helpers/app";
import { FakeChain } from "./helpers/fakeChain";
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { GET as blockchain } from "../app/api/blockchain/route";
import { POST as faucet } from "../app/api/dev/faucet/route";
import { CHAIN, errMessage, toRawUsdc } from "../lib/chain";
import { chainOverview, escrowEvents, fundingTx } from "../lib/server/chainData";
import { isLocalDemo, readEscrow } from "../lib/server/evm";

const chain = new FakeChain();
before(() => chain.start());
after(() => chain.stop());
afterEach(() => void (chain.before = null));

test("an escrow record is read in the app's own units", async () => {
  chain.fund({ orderId: "ord_read", advertiser: ADVERTISER, influencer: CREATOR, lockedAt: 1_800_000_000_000, timeout: 60 });
  assert.deepEqual(await readEscrow("ord_read"), { state: "Funded", advertiser: ADVERTISER, influencer: CREATOR, amount: 250_000_000n, lockedAt: 1_800_000_000_000, timeoutSeconds: 60, signer: CHAIN.icpSigner, arbiter: CHAIN.arbiter, refundableAt: 1_800_000_060_000 + 3 * 86_400_000, dispute: null });
  assert.equal((await readEscrow("ord_none")).state, "None");
  await assert.rejects(readEscrow("x".repeat(32)), /less than 32 bytes/);
});

test("events carry both parties, and later scans only read recent blocks", async () => {
  chain.block += 50;
  chain.finish("ord_read", "Released");
  const events = await escrowEvents();
  assert.deepEqual(events.map((e) => [e.type, e.advertiser, e.creator, e.amountUsdc]), [["EscrowFunded", ADVERTISER, CREATOR, 250], ["EscrowReleased", ADVERTISER, CREATOR, 250]]);
  assert.equal((await escrowEvents()).length, 2, "re-reading recent blocks does not repeat events");
});

test("an event from a block that was replaced disappears", async () => {
  chain.fund({ orderId: "ord_reorg", advertiser: ADVERTISER, influencer: CREATOR });
  assert.ok(await fundingTx("ord_reorg"));
  chain.logs.pop();
  chain.block += 2;
  assert.equal(await fundingTx("ord_reorg"), null);
});

test("a restarted chain starts the event list over", async () => {
  chain.fork++;
  chain.logs = [];
  chain.block = 9;
  assert.deepEqual(await escrowEvents(), []);
});

test("the overview lists vaults with their final state", async () => {
  chain.fund({ orderId: "ord_v1", advertiser: ADVERTISER, influencer: CREATOR });
  chain.fund({ orderId: "ord_v2", advertiser: ADVERTISER, influencer: CREATOR });
  chain.finish("ord_v1", "Refunded");
  const o = await chainOverview();
  assert.deepEqual(o.vaults.map((v) => [v.orderId, v.status]), [["ord_v2", "Funded"], ["ord_v1", "Refunded"]]);
  assert.equal(o.network.latestBlock, chain.block);
  assert.equal(o.blocks[0].number, chain.block);
  assert.equal(o.events[0].type, "EscrowRefunded");
});

test("visitors of the explorer share one set of node calls, and a dead node gives 502", async () => {
  chain.calls = [];
  const [a, b] = await Promise.all([call(blockchain), call(blockchain)]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(chain.calls.filter((c) => c === "eth_call").length, 1);
  await new Promise((r) => setTimeout(r, 3_050));
  chain.before = () => { throw new Error("down"); };
  assert.deepEqual((await quietly(() => call(blockchain))).result.data.code, "node_down");
});

test("test funds need a session and the local chain, and a node failure is explained", async () => {
  await signedInAs(null);
  assert.equal((await call(faucet, { body: {} })).status, 401);
  await signedInAs(STRANGER);
  assert.equal((await call(faucet, { body: { address: "0x1" } })).status, 400);
  assert.deepEqual((await quietly(() => call(faucet, { body: {} }))).result.data.code, "node_down");
  const env = process.env as Record<string, string | undefined>;
  const was = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    assert.equal(isLocalDemo(), false);
    assert.equal((await call(faucet, { body: {} })).status, 404);
  } finally {
    env.NODE_ENV = was;
  }
});

test("wallet errors become sentences, and amounts keep six decimals", () => {
  assert.match(errMessage({ code: 4001 }), /cancelled/);
  assert.match(errMessage({ info: { error: { code: 4001 } } }), /cancelled/);
  assert.match(errMessage({ code: -32002 }), /already has a request/);
  assert.match(errMessage({ code: "BAD_DATA" }), new RegExp(CHAIN.escrow));
  assert.equal(errMessage({ reason: "r", message: "m" }), "r");
  assert.equal(errMessage(undefined), "Transaction failed");
  assert.equal(toRawUsdc("1.000001"), 1_000_001n);
  assert.throws(() => toRawUsdc("1.0000001"));
});
