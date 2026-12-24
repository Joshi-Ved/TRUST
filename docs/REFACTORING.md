# Refactoring plan

The five structural changes that would help most, in the order to make them. **1 and 2 are done.** The code for 3 to 5 is a working demonstration: it was
run against this repository, but is not part of it.

| | Change | State | Effort | Risk |
| --- | --- | --- | --- | --- |
| 1 | Settlement as a service, not a route | Done | | Low |
| 2 | Canister rules apart from the canister | Done | | Low |
| 3 | A database for orders | Proposed | 3 days | Medium: data migration |
| 4 | Scan in the background | Proposed | 2 days | Low |
| 5 | One source for the contract interface | Proposed | 1 day | Low |

## 1. Settlement as a service, not a route

**Problem.** `app/api/verify-release/route.ts` was 156 lines in which one function read the chain, scanned the profile, judged the posts, wrote the order, called the
signer and dealt with errors. The rule that protects the money, *a post is claimed before anything is signed and never given back*, was spread over three
places, and two of them were wrong ([audit #5 and #7](AUDIT.md#high)). It could only be tested through HTTP.

**Target.** `lib/server/settlement.ts` with one function for each step, and a route that checks the session and calls it.

**Files.** `app/api/verify-release/route.ts`, `lib/server/settlement.ts` (new), `lib/server/release.ts`, `app/api/orders/[orderId]/route.ts`, `lib/icp-agent.ts`.

**Code**, as it is now:

```ts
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
```

**Trade-offs.** *Gained:* the order of the steps is visible, 24 tests cover it, and other callers, such as a scheduled check, can use it. *Lost:* one more file to open, and a
post stays claimed when signing fails for good, so the creator needs another post for another order. *Migration risk:* low. The HTTP answers are the same,
except that the cause of a signing failure now goes to the log. `claimedPosts` is optional, so stored orders still load.

## 2. Canister rules apart from the canister

**Problem.** All 790 lines were in `lib.rs`. The rules sat inside update methods that call `ic_cdk::caller()` and `time()`, which only exist in a running canister, so none of the
state changes had a test. That is how the overwrite after `await` ([#21](AUDIT.md#medium)) stayed unnoticed.

**Target.** `orders.rs` has the state machine and `evm.rs` everything that must match Ethereum byte for byte, both without system calls. `lib.rs` checks the caller, looks up
the order and applies one step.

**Files.** `lib.rs`, `orders.rs` (new), `evm.rs` (new), `icp-canisters/Cargo.toml` (new).

**Code**, as it is now:

```rust
/// Records a proven deposit. Does nothing to an order that has already moved on: other calls can run while the receipt
/// is being fetched, and their progress must not be undone.
pub fn mark_paid(order: &mut Order) {
    if order.status == OrderStatus::Created {
        order.status = OrderStatus::PaymentVerified;
    }
}

/// Approves the payout and fixes its nonce. Approving again keeps the nonce, so the same voucher is signed again, which
/// recovers a lost answer. `next_nonce` is only called for a first approval.
pub fn approve(order: &mut Order, advertiser_address: &str, next_nonce: impl FnOnce() -> u64) -> Result<(), String> {
    if !same_address(&order.advertiser_address, advertiser_address) {
        return Err("Advertiser does not match this order".to_string());
    }
    match order.status {
        OrderStatus::ProofSubmitted { .. } => {
            order.nonce = next_nonce();
            order.status = OrderStatus::Approved;
            Ok(())
        }
        OrderStatus::Approved => Ok(()),
        _ => Err("Order does not have proof submitted for approval".to_string()),
    }
}
```

**Trade-offs.** *Gained:* 97% line coverage of the rules, and a proof that the digest equals the one the contract checks. *Lost:* nothing much; two more modules. The endpoints themselves are
still untested until there are PocketIC tests. *Migration risk:* low. The Candid interface and the stored state are unchanged, so an upgrade keeps the orders.

## 3. A database for orders

**Problem.** Orders, creators, posts and audits are JSON files. Every change parses and rewrites the whole file, every page asks for its orders every 5 seconds, and safety depends on a
promise queue inside one process. A second instance would overwrite the first one's orders. *One post pays one order* is upheld by code that looks through all orders.

**Target.** SQLite, which is part of Node 22 and later and still needs no server. Orders get indexes, writes get transactions, and the rule about posts becomes a primary key that no code path can
get around. The function names stay, so most callers do not change. If several servers are needed one day, the same schema moves to PostgreSQL.

**Files.** `lib/server/orderStore.ts`, `lib/server/settlement.ts` (`claim`), `lib/server/release.ts`, `app/api/orders/route.ts`, `app/api/orders/[orderId]/route.ts`, `lib/server/influencerStore.ts`,
`lib/server/postStore.ts`, `lib/audit/store.ts`, `app/api/addresses/route.ts`, a one-time import script, and the tests that write `orders.json`.

**Code:** the whole of `lib/server/orderStore.ts`:

```ts
import path from "path";
import { DatabaseSync } from "node:sqlite";
import type { Order } from "@/lib/icp-agent";
import { roleOf, type OrderRole } from "@/lib/orderActions";
import { HttpError } from "./http";
import { DATA_DIR } from "./jsonStore";

const db = new DatabaseSync(path.join(DATA_DIR, "trust.db"));
db.exec(`
  pragma journal_mode = wal;
  pragma busy_timeout = 5000;
  pragma foreign_keys = on;
  create table if not exists orders (
    order_id   text primary key,
    advertiser text not null,
    creator    text not null,
    body       text not null check (json_valid(body))
  ) strict;
  create index if not exists orders_by_advertiser on orders (advertiser);
  create index if not exists orders_by_creator on orders (creator);
  -- One post pays one order: the primary key makes the database refuse the second one, whoever asks.
  create table if not exists claimed_posts (
    post_key text primary key,
    order_id text not null references orders (order_id)
  ) strict;
`);

function transaction<T>(work: () => T): T {
  db.exec("begin immediate"); // takes the write lock now, so what `work` reads cannot change before it writes
  try {
    const result = work();
    db.exec("commit");
    return result;
  } catch (e) {
    db.exec("rollback");
    throw e;
  }
}

const parse = (row: unknown) => JSON.parse((row as { body: string }).body) as Order;
const find = (orderId: string) => {
  const row = db.prepare("select body from orders where order_id = ?").get(orderId);
  return row ? parse(row) : null;
};

/** The orders a wallet is a party to, without reading anyone else's. */
export const ordersOf = (address: string): Order[] =>
  db.prepare("select body from orders where advertiser = ?1 or creator = ?1").all(address.toLowerCase()).map(parse);

export function addOrder(o: Order): void {
  const added = db
    .prepare("insert into orders values (?, ?, ?, ?) on conflict do nothing")
    .run(o.orderId, o.advertiserAddress.toLowerCase(), o.influencerAddress.toLowerCase(), JSON.stringify(o));
  if (!added.changes) throw new HttpError(409, "This order is already recorded.");
}

/** Changes one order in a transaction. `patch` may throw to cancel. */
export const patchOrder = (orderId: string, patch: (o: Order) => Order): Order =>
  transaction(() => {
    const current = find(orderId);
    if (!current) throw new HttpError(404, "Order not found.");
    const next = patch(current);
    db.prepare("update orders set body = ? where order_id = ?").run(JSON.stringify(next), orderId);
    return next;
  });

/** Reserves a post for an order. Safe to repeat for the same order; refused for any other. */
export function claimPost(orderId: string, postKey: string): void {
  db.prepare("insert into claimed_posts values (?, ?) on conflict do nothing").run(postKey, orderId);
  const owner = db.prepare("select order_id from claimed_posts where post_key = ?").get(postKey) as { order_id: string };
  if (owner.order_id !== orderId) throw new HttpError(409, "That post was just used to release another order.");
}

export function orderFor(orderId: unknown, address: string): { order: Order; role: OrderRole } {
  const order = typeof orderId === "string" ? find(orderId) : null;
  const role = order ? roleOf(order, address) : null;
  if (!order || !role) throw new HttpError(404, "Order not found.");
  return { order, role };
}
```

**Trade-offs.** *Gained:* reads cost the same with 100 orders or 100,000, crashes cannot leave half a change, two processes can share the file, and sessions and daily limits get a home. *Lost:* data can no longer be read
and repaired in a text editor. `node:sqlite` is young, needs `@types/node` 22, and blocks the event loop, for well under a millisecond per call here. *Migration risk:* medium. Stop the app, import the
files in one transaction, compare the counts, and keep the files. An older order in which two orders share a post would be refused by the new key: list such cases first and decide by hand.

## 4. Scan in the background

**Problem.** Reading a profile takes 2 to 10 seconds and happens inside requests: checking an order, writing scripts, and the analytics feed, which reads *every* creator before it answers and will exceed
any proxy's limit at a few hundred ([#34](AUDIT.md#medium)). View history, needed to notice purged views, exists only for posts that somebody happened to check.

**Target.** A worker reads every registered creator every 15 minutes and stores the counts. Requests use what is stored. Only a payout decision still insists on a fresh reading.

**Files.** `lib/server/scanner.ts` (new), `scripts/scan-worker.ts` (new), `app/api/analytics/feed/route.ts`, `app/api/ai/generate-draft/route.ts`, `lib/server/settlement.ts` (`readPosts`), `lib/server/postStore.ts`,
`package.json`, `scripts/deploy.sh`.

**Code:** the whole of `lib/server/scanner.ts`:

```ts
import { fetchProfile, scanPosts } from "@/lib/audit/profile";
import type { InfluencerProfile } from "@/lib/icp-agent";
import { readInfluencers, scanPlatformOf } from "./influencerStore";
import { postsOf, recordPosts } from "./postStore";

const EVERY_MS = 15 * 60_000;
const PARALLEL = 4;

const inFlight = new Map<string, Promise<void>>();

/** Reads a creator's posts now. Callers that ask for the same creator at the same time share one scan. */
export function scanCreator(inf: InfluencerProfile, pages = 2): Promise<void> {
  const key = `${inf.platform}:${inf.handle}`.toLowerCase();
  const running = inFlight.get(key);
  if (running) return running;
  const scan = (async () => {
    const platform = scanPlatformOf(inf.platform);
    if (platform) await recordPosts(inf, await scanPosts(await fetchProfile(platform, inf.handle), pages));
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, scan);
  return scan;
}

/** Stored posts if they were read within `maxAgeMs`, otherwise a new scan. Payouts ask for 0. */
export async function freshPosts(inf: InfluencerProfile, maxAgeMs: number) {
  const stored = await postsOf(inf);
  if (maxAgeMs > 0 && stored.some((p) => Date.now() - p.fetchedAt < maxAgeMs)) return stored;
  await scanCreator(inf, 3);
  return postsOf(inf);
}

/** One round over every registered creator. A creator that cannot be read is logged and does not stop the others. */
export async function scanAll(): Promise<{ ok: number; failed: number }> {
  const queue = (await readInfluencers()).filter((i) => i.registered);
  const result = { ok: 0, failed: 0 };
  const worker = async () => {
    for (let inf = queue.shift(); inf; inf = queue.shift()) {
      try {
        await scanCreator(inf);
        result.ok++;
      } catch (e: any) {
        result.failed++;
        console.error(`[scanner] ${inf.handle}: ${e?.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return result;
}

/** Entry point of scripts/scan-worker.ts: rounds never overlap, however long one takes. */
export async function run(signal: AbortSignal) {
  while (!signal.aborted) {
    const { ok, failed } = await scanAll();
    console.info(`[scanner] ${ok} scanned, ${failed} failed`);
    await new Promise<void>((done) => {
      const timer = setTimeout(done, EVERY_MS);
      signal.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
    });
  }
}
```

**Trade-offs.** *Gained:* fast answers, an even load on the platforms, and a view history for every post, which makes bought views much easier to see. *Lost:* a second process to run and watch, and numbers up to 15 minutes old outside
payouts. *Migration risk:* low once 3 is done. Before that the worker and the app would write `posts.json` from two processes, which the file store does not allow, so do 3 first.

## 5. One source for the contract interface

**Problem.** The same interface is written by hand in five places: `lib/contracts.ts`, the EIP-712 types in `settlementSigner.ts`, the strings in `evm.rs`, `trust_canister.did`, and two files of canister
declarations. A changed event argument compiles everywhere and fails at run time: deposits are not found, or payouts revert.

**Target.** The app's ABI is generated from the compiled contract, and the canister's declarations from the `.did` file (`dfx generate`). CI fails if they are out of date. The digest test in `evm.rs` ties the third copy to the contract.

**Files.** `contracts/scripts/export-abi.ts` (new), `contracts/package.json`, `frontend/lib/contracts.ts`, `frontend/src/declarations/`, `.github/workflows/ci.yml`.

**Code:** the whole of `contracts/scripts/export-abi.ts`:

```ts
import { artifacts, ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

const OUT = path.resolve(__dirname, "../../frontend/lib/contracts.ts");
/** The app gets only what it calls. A name that no longer exists in the contract stops the build here. */
const USED = {
  TRUST_ESCROW_ABI: ["TrustEscrow", ["EscrowFunded", "EscrowReleased", "EscrowRefunded", "DisputeOpened", "DisputeWithdrawn", "DisputeResolved", "depositFunds", "releasePayoutWithIcpProof", "claimRefundAfterTimeout", "openDispute", "withdrawDispute", "resolveDispute", "getEscrowDetails"]],
  ERC20_ABI: ["MockUSDC", ["approve", "transfer", "mint", "allowance", "balanceOf"]],
} as const;

export async function render(): Promise<string> {
  const parts = ["/** Generated from contracts/ by `npm run export-abi`. Do not edit. */"];
  for (const [name, [contract, members]] of Object.entries(USED)) {
    const abi = new ethers.Interface((await artifacts.readArtifact(contract)).abi);
    const lines = members.map((m) => {
      const fragment = abi.getFunction(m) ?? abi.getEvent(m);
      if (!fragment) throw new Error(`${contract} has no member "${m}"`);
      return `  ${JSON.stringify(fragment.format("full"))},`;
    });
    parts.push(`export const ${name} = [\n${lines.join("\n")}\n];`);
  }
  return parts.join("\n\n") + "\n";
}

async function main() {
  const next = await render();
  if (!process.argv.includes("--check") && !process.env.CHECK) return fs.writeFileSync(OUT, next);
  if (fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") !== next) throw new Error("frontend/lib/contracts.ts is out of date. Run `npm run export-abi`.");
}

if (require.main === module) main().catch((e) => (console.error(e), process.exit(1)));
```

**Trade-offs.** *Gained:* a contract change that the app does not follow stops the build instead of a payout. *Lost:* one more command after changing a contract, and generated code in reviews. *Migration risk:* low. The generated ABI is
equivalent to the present one but formatted differently, so the first run changes the file once.
