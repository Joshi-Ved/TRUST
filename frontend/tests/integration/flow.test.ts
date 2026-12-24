import { ADVERTISER, ARBITER, call, CREATOR, orderCtx, signedInAs } from "../helpers/app";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Contract, JsonRpcProvider, NonceManager, Wallet } from "ethers";
import { POST as faucet } from "../../app/api/dev/faucet/route";
import { GET as blockchain } from "../../app/api/blockchain/route";
import { POST as createOrder } from "../../app/api/orders/route";
import { PATCH as changeOrder } from "../../app/api/orders/[orderId]/route";
import { POST as verify } from "../../app/api/verify-release/route";
import { ARBITRATION_DAYS, CHAIN, CLAIM_GRACE_DAYS, toOrderIdBytes32 } from "../../lib/chain";
import { ERC20_ABI, TRUST_ESCROW_ABI } from "../../lib/contracts";
import { newOrderId } from "../../lib/createOrder";
import { GET as listOrders } from "../../app/api/orders/route";

/**
 * The money's whole journey on a real chain: the compiled contracts on a Hardhat node, the real route handlers and real
 * signatures. Only the creator's posts are simulated. Needs `npm ci` in contracts/.
 */
const CONTRACTS = path.resolve(__dirname, "../../../contracts");
const HARDHAT = path.join(CONTRACTS, "node_modules/hardhat/internal/cli/bootstrap.js");
// Hardhat's published test keys.
const KEYS = { advertiser: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", creator: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", arbiter: "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" };
const PRICE = 250_000_000n;

let node: ChildProcess;
let provider: JsonRpcProvider;
const as = (who: keyof typeof KEYS) => new NonceManager(new Wallet(KEYS[who], provider));
const escrow = (who: keyof typeof KEYS) => new Contract(CHAIN.escrow, TRUST_ESCROW_ABI, as(who));
const usdc = (who: keyof typeof KEYS) => new Contract(CHAIN.usdc, ERC20_ABI, as(who));
const balance = (address: string): Promise<bigint> => usdc("creator").balanceOf(address);

before(async () => {
  const port = await new Promise<number>((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => ok(port));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  process.env.RPC_URL = url;
  node = spawn(process.execPath, [HARDHAT, "node", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: CONTRACTS, stdio: "ignore" });
  provider = new JsonRpcProvider(url, CHAIN.chainId, { staticNetwork: true, cacheTimeout: -1 });
  provider.pollingInterval = 50; // ethers looks for receipts every 4 seconds otherwise
  const deadline = Date.now() + 60_000;
  while (!(await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' }).then((r) => r.ok, () => false))) {
    assert.ok(node.exitCode === null && Date.now() < deadline, "the Hardhat node did not start. Run `npm ci` in contracts/ first.");
    await new Promise((r) => setTimeout(r, 200));
  }
  const out = path.join(mkdtempSync(path.join(tmpdir(), "trust-deploy-")), "deployment.json");
  const { ICP_SIGNER_ADDRESS: _signer, USDC_ADDRESS: _usdc, ARBITER_ADDRESS: _arbiter, ...env } = process.env;
  const deploy = spawnSync(process.execPath, [HARDHAT, "run", "scripts/deploy.ts", "--network", "localhost"], { cwd: CONTRACTS, env: { ...env, LOCALHOST_RPC: url, DEPLOYMENT_OUT: out }, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stderr);
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), CHAIN, "lib/deployment.json is not what a fresh local chain gives. Run `npm run dev:deploy` on a fresh chain.");
});
after(() => {
  provider?.destroy();
  node?.kill();
});

async function book(targetViews: number) {
  const orderId = newOrderId();
  await (await usdc("advertiser").approve(CHAIN.escrow, PRICE)).wait();
  await (await escrow("advertiser").depositFunds(toOrderIdBytes32(orderId), CREATOR, PRICE, 7 * 86_400)).wait();
  await signedInAs(ADVERTISER);
  const r = await call(createOrder, { body: { orderId, targetViews, brief: { productName: "Acme", keyMessage: "Fast" } } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return orderId;
}
const mined = async (tx: Promise<any>) => (await tx).wait();
const step = (orderId: string, body: object) => call(changeOrder, { method: "PATCH", body, ctx: orderCtx(orderId) });

test("fund, accept, post, verify and collect: the creator ends up with the money", async () => {
  await signedInAs(ADVERTISER);
  assert.equal((await call(faucet, { body: {} })).status, 200);
  const before = await balance(CREATOR);
  const orderId = await book(50_000);

  await signedInAs(CREATOR);
  assert.equal((await step(orderId, { action: "accept" })).data.status.type, "Accepted");
  assert.equal((await step(orderId, { action: "submitProof", liveUrl: "https://x.com/satoshi_vibes/status/1" })).data.status.type, "ProofSubmitted");
  const { data } = await call(verify, { body: { orderId } });
  assert.equal(data.order.status.type, "Approved", JSON.stringify(data));

  await assert.rejects(escrow("creator").releasePayoutWithIcpProof(toOrderIdBytes32(orderId), data.order.nonce + 1, data.order.signature), "a changed voucher is refused by the contract");
  await (await escrow("creator").releasePayoutWithIcpProof(toOrderIdBytes32(orderId), data.order.nonce, data.order.signature)).wait();
  const settled = (await step(orderId, { action: "sync" })).data;
  assert.equal(settled.status.type, "Settled");
  assert.match(settled.status.txHash, /^0x[0-9a-f]{64}$/);
  assert.equal((await balance(CREATOR)) - before, PRICE);

  const seen = (await call(blockchain)).data;
  assert.equal(seen.vaults.find((v: any) => v.orderId === orderId).status, "Released");
});

test("a dispute freezes a signed payout until the arbiter decides, and the decision moves the money", async () => {
  const contract = new Contract(CHAIN.escrow, ["function CLAIM_GRACE() view returns (uint256)", "function ARBITRATION_PERIOD() view returns (uint256)", "function VERSION() view returns (uint256)"], provider);
  assert.deepEqual([await contract.CLAIM_GRACE(), await contract.ARBITRATION_PERIOD(), await contract.VERSION()], [CLAIM_GRACE_DAYS, ARBITRATION_DAYS, 0].map((d) => BigInt(d * 86_400)).with(2, BigInt(CHAIN.version)), "the app shows the contract's own dates");

  for (const payCreator of [true, false]) {
    const orderId = await book(50_000);
    const id = toOrderIdBytes32(orderId);
    const { order } = (await call(verify, { body: { orderId } })).data;
    assert.equal(order.status.type, "Approved");
    await mined(escrow("advertiser").openDispute(id));
    assert.equal((await step(orderId, { action: "sync" })).data.status.type, "Disputed");
    await step(orderId, { action: "statement", text: "Not what we agreed." });
    await assert.rejects(escrow("creator").releasePayoutWithIcpProof(id, order.nonce, order.signature), /being decided/);
    await assert.rejects(escrow("creator").resolveDispute(id, true), /not the arbiter/);

    await signedInAs(ARBITER);
    assert.ok((await call(listOrders)).data.some((o: any) => o.orderId === orderId));
    const winner = payCreator ? CREATOR : ADVERTISER;
    const before = await balance(winner);
    await mined(escrow("arbiter").resolveDispute(id, payCreator));
    const { data } = await step(orderId, { action: "sync" });
    assert.deepEqual([data.status.type, data.dispute.outcome], payCreator ? ["Settled", "creator"] : ["Refunded", "advertiser"]);
    assert.equal((await balance(winner)) - before, PRICE);
  }
});

test("a missed target pays nobody, and the advertiser gets the money back after the deadline", async () => {
  const orderId = await book(1_000_000_000);
  const { data } = await call(verify, { body: { orderId } });
  assert.equal(data.verification.passed, false);
  assert.equal(data.order.signature, undefined);

  const refund = async () => (await escrow("advertiser").claimRefundAfterTimeout(toOrderIdBytes32(orderId))).wait();
  await assert.rejects(refund(), /refund lock timer/);
  const before = await balance(ADVERTISER);
  await provider.send("evm_increaseTime", [7 * 86_400]);
  await assert.rejects(refund(), /refund lock timer/, "the creator still has time to collect or object");
  await provider.send("evm_increaseTime", [3 * 86_400]);
  await refund();
  assert.equal((await balance(ADVERTISER)) - before, PRICE);
  assert.equal((await step(orderId, { action: "sync" })).data.status.type, "Refunded");
});
