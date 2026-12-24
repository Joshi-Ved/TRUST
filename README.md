# TRUST

Escrow for sponsored posts. An advertiser locks USDC in a smart contract with a view target. The creator publishes the post.
When the post names the product and its public view count reaches the target, a payout signature is issued and the creator
collects the money. If it does not, the advertiser takes the money back after the deadline. If the two disagree, a neutral arbiter
decides who gets it.

> The contracts have not been audited. Do not use them with real money. Known open problems are in [docs/AUDIT.md](docs/AUDIT.md).

- [Architecture](#architecture) · [Setup](#setup) · [Configuration](#configuration) · [API reference](#api-reference) ·
  [Deploying](#deploying) · [Security](#security) · [Troubleshooting](#troubleshooting)
- [Contributing](CONTRIBUTING.md) · [Module reference](docs/API.md) · [Audit](docs/AUDIT.md) ·
  [Refactoring plan](docs/REFACTORING.md) · [Proposed features](docs/FEATURES.md)

## Architecture

| Part | Folder | What it does |
| --- | --- | --- |
| Smart contracts | `contracts/` | `TrustEscrow.sol` holds the money. `MockUSDC.sol` is a test token. Hardhat. |
| ICP canister | `icp-canisters/` | Rust canister that signs payouts with a threshold ECDSA key. |
| Web app | `frontend/` | Next.js 16: the site, the API, the AI features and the data lake. |
| Analytics service | `services/analytics/` | Scores creators' authenticity from their recent posts. |
| Spark job | `services/spark/` | Daily aggregates, unusual posts and creator segments at scale. |

```
            advertiser's browser                       creator's browser
          (wallet signs every tx)                   (wallet signs every tx)
                 |        \                              /        |
     approve +   |         \  sign-in cookie, JSON API  /         |  releasePayoutWithIcpProof
     deposit     |          v                          v          |  (anyone may send it)
                 |     +----------------------------------+       |
                 |     |  Web app (frontend/)             |       |        X, YouTube
                 |     |   proxy.ts      CORS, CSRF, CSP  |       |      (public pages)
                 |     |   app/api/*     routes           |-------|------------^
                 |     |   settlement    check -> claim   |       |   read view counts
                 |     |                 -> sign          |-------|------> Gemini / OpenAI
                 |     |   .data/        JSON, Parquet    |       |        (text only)
                 |     +----+-----------+------------+----+       |
                 |          |           |            ^            |
                 |     read deposits    | mirror     | scores     |
                 |     and events       | order,     |            |
                 v          v           | get voucher|            v
           +----------------------+     |     +------+-----------------+
           |  TrustEscrow (EVM)   |     |     | services/analytics     |
           |  holds the USDC      |     |     | services/spark         |
           |  verifies the voucher|     |     | (Parquet in .data/lake)|
           +----------^-----------+     |     +------------------------+
                      |                 v
                      |     +------------------------+
       reads the      |     |  ICP canister (Rust)   |
       deposit's  <---+-----|  own copy of the order |
       receipt              |  signs with t-ECDSA    |
                            +------------------------+
```

**Who decides what.** The contract is the only holder of money and the source of truth for amount, creator and lock time. The
web app decides whether a post earned the payout. The canister signs only for a deposit it has seen on the chain itself, and only
for the one contract it was configured for. The contract accepts only that signature, for that order, amount and creator. In a dispute both the payout and the refund stop,
and the arbiter stored with the deposit decides.

**An order's life**

```
Created -> PaymentVerified -> Accepted -> ProofSubmitted -> Approved -> Settled
              |                              |     ^
              v                              v     |
           Rejected                        Disputed        any unpaid order, after the refund date -> Refunded
```

**Dates.** The advertiser picks 1 to 365 days to deliver. After that the creator has 3 more days to collect or to object, and then the
advertiser can take the money back.

**What a post needs to be paid.** It is by the booked creator, was published after the deposit, contains the product's name, has
reached the agreed views, and has not paid for another order. If its views look bought or faked, payment is held, and later readings
do not lift that. Then only the arbiter can have it paid.

**Disputes.** Either side can hand a funded order to the arbiter once. Both can state their case, and the arbiter sees the brief, the
statements and the view check on the *Disputes* page. The decision moves the money and is final. If there is none after 14 days, the
normal rules apply again: a proven post can be collected at once, and 3 days later the money can be taken back. So neither side gains
by waiting, and no deposit can get stuck.

**Contract versions.** A deposit's signer, arbiter and dates are fixed when it is made. The owner can change the signer and arbiter for
later deposits only. A new contract version is a new address that new bookings use. Orders that already exist stay with the contract
they were made with until they are paid or refunded; `lib/deployment.json` lists earlier contracts under `previous`.

## Setup

You need Node.js 22 or newer.

```bash
npm run setup        # once: installs everything
npm run dev:chain    # terminal 1: a local blockchain
npm run dev:deploy   # terminal 2: deploys the contracts (repeat after every restart of the chain)
npm run dev          # terminal 2: http://localhost:3000
```

Open the site and choose **Sign in**. Use MetaMask, or one of the test accounts that are offered in development. For a
complete run, sign in as *Test advertiser*, add test funds from the account menu and book `@satoshi_vibes`. Then sign in as
that creator in a private window, accept the job, add a link, check the views and collect the money. To try a dispute, press *Report a problem* or *Ask the arbiter*
and sign in as *Test arbiter*. The demo creators and
their posts are simulated, labelled as such, and exist only on the local chain.

Restarting the chain erases its deposits. Orders made before that will say so when they are checked.

### Optional parts

**Generative AI.** Copy `frontend/.env.example` to `frontend/.env.local` and add a `GEMINI_API_KEY`. OpenAI also works, and so
does any OpenAI-compatible server, such as a local Ollama. It turns notes into a brief, writes scripts in the creator's own style
and turns questions into SQL. Without a key, scripts are laid out from the brief and the other two say that AI is not set up. The
check that a script discloses the sponsorship is a fixed rule, not a model.

**Spark job.** Needs Python 3.10 to 3.13 and Java 21 or 25.

```bash
cd frontend && npm run lake:export              # creators, posts and escrow events -> .data/lake/raw
cd ../services/spark
pip install -r requirements.txt                 # in a virtual environment
python engagement_job.py                        # results appear on the Data page
python engagement_job.py --synthetic 1000000    # the same job on a million generated posts
```

The synthetic run plants fake-view posts and reports how many were found. Those have 12 times the normal views, so the result
shows that the job works, not how it would do against subtle fraud.

**Analytics service.** Reads the app and reports scores back.

```bash
cd services/analytics
TRUST_API_URL=http://localhost:3000 ANALYTICS_API_KEY=... npm start    # the key must match the app's
```

### Tests

```bash
npm test                    # contracts, web app, analytics
npm run test:integration    # the whole journey of the money on a real local chain
npm run coverage            # the same tests, failing below 80%
cd icp-canisters && cargo test
cd services/spark && python test_engagement_job.py && python test_engagement_cli.py
```

## Configuration

Local development works without any of these.

### Web app: `frontend/.env.local`

| Variable | Default | Meaning |
| --- | --- | --- |
| `SESSION_SECRET` | created in `.data/` in development | Signs the login cookies. **Required in production**, 32 characters or more. |
| `APP_ORIGIN` | the request's host in development | Public address of the site. Login messages are tied to it. **Required in production.** |
| `ANALYTICS_API_KEY` | none | Shared with the analytics service. **Required in production** for its routes. |
| `RPC_URL` | public node of the deployed network | Node the server uses. Never sent to the browser. |
| `ICP_CANISTER_ID` | none | The canister that signs payouts. Without it nothing can be paid out in production. |
| `ICP_HOST` | `https://icp0.io` | ICP gateway. |
| `ICP_OPERATOR_SEED_HEX` | none | 32 random bytes as hex: the server's identity on the canister. **Secret.** |
| `SETTLEMENT_SIGNER` | the canister when configured | `canister` or `dev`. `dev` works only on the local chain. |
| `ICP_DEV_SIGNER_KEY` | Hardhat's public account 19 | Key of the development signer. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | none, `gemini-flash-latest` | First choice for the AI features. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | none, `gpt-4o-mini` | Used when Gemini is missing or does not answer. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Any OpenAI-compatible server. |
| `CORS_ALLOWED_ORIGINS` | none | Other sites that may call the API, separated by commas. |
| `DEV_ORIGINS` | none | Extra host names for `next dev`, such as a tunnel. |
| `DATA_DIR` | `frontend/.data` | Orders, creators and the data lake. |

### Contracts: `contracts/.env`

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEPLOYER_PRIVATE_KEY` | none | Wallet that deploys and becomes owner. **Secret.** |
| `SEPOLIA_RPC` | a public node | Node used for the deployment. |
| `ICP_SIGNER_ADDRESS` | the public test key on the local chain | The canister's Ethereum address. Required on public networks. |
| `ARBITER_ADDRESS` | Hardhat's account 5 on the local chain | Who decides disputes. Required on public networks, and neither the deployer nor the signer. |
| `USDC_ADDRESS` | deploys `MockUSDC` | An existing token. |
| `LOCALHOST_RPC` | `http://127.0.0.1:8545` | Another local node. |
| `DEPLOYMENT_OUT` | `frontend/lib/deployment.json` | Where the addresses are written. The app is built with that file. |

### Services

| Variable | Default | Meaning |
| --- | --- | --- |
| `TRUST_API_URL` | `http://localhost:3000` | The app, for the analytics service. |
| `ANALYTICS_INTERVAL_MIN` | unset: run once | Minutes to wait between runs. |
| `SPARK_MASTER`, `SPARK_DRIVER_MEMORY` | `local[*]`, `2g` | Where and how Spark runs. |

## API reference

Every exported TypeScript function and component, with parameters, return types and examples, is in [docs/API.md](docs/API.md).

### HTTP API

JSON in and out. Errors are `{ "error": "text for the user", "code": "for_programs" }`. **Session** means the cookie set by
`POST /api/auth/session`; without it the answer is `401 signed_out`. Limits are per minute, per wallet or address; above them the
answer is `429 rate_limited`.

| Route | Access, limit | Parameters | Returns |
| --- | --- | --- | --- |
| `POST /api/auth/nonce` | public, 20 | `address` | `{ message }` to sign, valid 5 minutes, once |
| `POST /api/auth/session` | public, 20 | `signature` | `{ address }` and the session cookie, 24 hours |
| `GET`, `DELETE /api/auth/session` | public | | `{ address }`, null when signed out. `DELETE` signs out |
| `GET /api/orders` | session | | `Order[]` of the signed-in wallet. For the arbiter, the disputed ones |
| `POST /api/orders` | session, 30 | `orderId`, `targetViews`, `brief: { productName, keyMessage, link?, mention? }` | `201 Order`. `productName` is required and the deposit must exist. `503 deposit_not_indexed`: try again |
| `PATCH /api/orders/{id}` | a party or the arbiter, 30 | `action`: `accept`, `reject` (`reason?`), `submitProof` (`liveUrl`), `statement` (`text`), `sync` | `Order`. `409` if the step is not allowed now. `sync` copies payouts, refunds and disputes from the chain |
| `POST /api/verify-release` | a party, 10 | `orderId` | `{ order, verification, report }`. When the post passes, `order.signature` is the voucher. `verification.held` means the views look faked. `409 disputed` while the arbiter decides |
| `POST /api/audit` | public, 10 | `url`, `expectedHandle?`, `targetViews?`, `claimedViews?`, `requirements?`, `orderId?` | `AuditReport` |
| `GET /api/audit?orderId=` | a party or the arbiter | | `AuditReport[]`, newest first |
| `GET /api/influencers` | public | | `InfluencerProfile[]` |
| `POST /api/influencers` | session, 6 | `platform`: `x` or `youtube`, `handle`, `niche?` | `InfluencerProfile`. `403 code_missing` until the code is in the bio or a post |
| `DELETE /api/influencers` | session | | `{ ok }`. Removes your own profile |
| `GET /api/influencers/preview?platform=&handle=` | session, 10 | | What would be measured |
| `GET /api/influencers/posts?address=` | public, 60 | | `{ simulated, posts }` |
| `GET`, `POST`, `DELETE /api/addresses` | session, 60 | `address`, `label`, `note?`; `DELETE ?address=` | `SavedAddress[]`, your own |
| `GET /api/lake` | session, 40 | | `LakeTable[]` you can query |
| `POST /api/lake/query` | session, 40 | `sql`: one `SELECT` | `{ columns, rows, truncated, ms }`, up to 1,000 rows. `400 sql_error`, `422 timeout`, `503 busy` |
| `GET /api/lake/profile?table=` | session, 40 | | Statistics of every column |
| `POST /api/lake/datasets` | session, 10 | form: `file` (CSV or Parquet, 50 MB), `name?` | `201 LakeTable[]` |
| `DELETE /api/lake/datasets?name=` | session | | `LakeTable[]` |
| `POST /api/ai/ask` | session, 15 shared | `question` | `{ sql, note, model, result }`. `422 unanswerable` |
| `POST /api/ai/smart-brief` | session, 15 shared | `about`, `creator?` | `{ productName, keyMessage, missing, model }` |
| `POST /api/ai/generate-draft` | a party, 15 shared | `orderId`, `tone?`, `request?` | `{ variations, basis }` |
| `POST /api/ai/script-doctor` | session, 15 shared | `hook`, `body`, `action`: `hook`, `shorten`, `simplify`, `technical`, `disclosure` | `{ hook, body, changes, disclosure }` |
| `GET /api/blockchain` | public, 60 | | Blocks, transactions, events and vaults |
| `GET /api/icp/status` | public, 20 | | `{ signer, canister }` |
| `POST /api/rpc` | public, 600 | one JSON-RPC call, or up to 50 | The node's answer. Reads and signed transactions only |
| `GET /api/analytics/feed` | `x-analytics-key` | | `{ generatedAt, creators }`. Scans every creator, so it is slow |
| `POST /api/analytics/metrics` | `x-analytics-key` | `evmAddress`, `followers`, `avgViews?`, `analysis` | `InfluencerProfile` |
| `POST /api/dev/faucet` | session, local chain only, 10 | `address?` | `{ ok }` |

```bash
curl -X POST localhost:3000/api/audit -H 'Content-Type: application/json' \
  -d '{"url":"https://x.com/maker/status/1","targetViews":50000}'
# { "verdict": "verified", "summary": "...", "checks": [...], "flags": [], "authenticityScore": 100, ... }
```

### TrustEscrow (Solidity)

| Function | Who | What it does |
| --- | --- | --- |
| `depositFunds(bytes32 orderId, address influencer, uint256 amount, uint256 timeoutDuration)` | anyone, after `approve` | Locks `amount`. The id must be new, the timeout 1 to 365 days in seconds. |
| `releasePayoutWithIcpProof(bytes32 orderId, uint256 nonce, bytes signature)` | anyone | Pays the creator, if the signature is the deposit's signer's EIP-712 `ReleasePayout`. Not while a dispute is being decided. |
| `claimRefundAfterTimeout(bytes32 orderId)` | the advertiser | Returns an unpaid deposit from `refundableAt`: the deadline plus `CLAIM_GRACE`, 3 days. |
| `openDispute(bytes32 orderId)` | either party, once each, before `refundableAt` | Stops payout and refund. |
| `withdrawDispute(bytes32 orderId)` | who opened it | Continues. The time it took is added to `refundableAt`. |
| `resolveDispute(bytes32 orderId, bool payInfluencer)` | the deposit's arbiter | Pays the creator or refunds the advertiser. Final. |
| `getEscrowDetails(bytes32 orderId) view returns (EscrowDeposit)` | anyone | Status 0 none, 1 funded, 2 released, 3 refunded, 4 disputed. |
| `updateIcpSignerThresholdAddress(address)`, `updateArbiter(address)` | the owner | Another signer or arbiter for new deposits. Existing ones keep theirs. |
| `transferOwnership(address)`, `acceptOwnership()` | the owner, then the new owner | Two-step handover. |

Events: `EscrowFunded`, `EscrowReleased`, `EscrowRefunded`, `DisputeOpened`, `DisputeWithdrawn`, `DisputeResolved`, `ArbiterUpdated`, `IcpSignerUpdated`, `OwnershipTransferStarted`, `OwnershipTransferred`.

```ts
await usdc.approve(escrow, 250_000_000n);
await escrowContract.depositFunds(encodeBytes32String("ord_1"), creator, 250_000_000n, 14 * 86_400);
```

### trust_order_engine (canister)

Every update returns `variant { Ok; Err : text }`. *Operator* means the web app's principal or the admin.

| Method | Who | What it does |
| --- | --- | --- |
| `initiate_order(CreateOrderArgs)` | operator | Registers an order with the contract that holds its deposit. The transaction hash must be complete. |
| `verify_payment(order_id)` | operator | Fetches the receipt and requires this order's `EscrowFunded` event from our contract. |
| `accept_order(order_id, creator)`, `submit_proof(SubmitProofArgs, creator)` | operator | Move the order on. |
| `approve_and_release(order_id, advertiser, chain_id, contract)` | operator | Returns the signed voucher. The same one if called again. |
| `get_evm_signer_address()` | anyone | Ethereum address of the canister's key. |
| `upsert_influencer(...)`, `update_influencer_metrics(...)` | operator | Creator registry. |
| `set_operator(principal)`, `set_settlement_config(SettlementConfig)` | admin | Who may call, and which chain and contract new orders belong to. Orders of earlier contracts on that chain keep theirs. |
| `get_order(order_id)`, `list_orders()`, `list_influencers()` | anyone, query | Read the stored records. |

```bash
dfx canister call trust_order_engine get_order '("ord_1")'
```

### Spark job (Python)

`python engagement_job.py [--synthetic N] [--segments 4] [--seed 7] [--master local[*]]`

| Function | Returns |
| --- | --- |
| `synthetic_posts(spark: SparkSession, rows: int, seed: int)` | `DataFrame` of generated posts, 2% of them planted fakes |
| `creator_daily(posts: DataFrame)` | `DataFrame`: one row per creator and day, with a 7-day average |
| `post_scores(posts: DataFrame)` | `DataFrame`: posts with modified z-scores and a `reason` for the unusual ones |
| `creator_segments(posts: DataFrame, k: int, seed: int)` | `DataFrame` with a `segment`, or `None` with too few creators |
| `save(df: DataFrame, table: str)` | `int`: rows written to `.data/lake/shared/<table>/` |

```python
unusual = post_scores(posts).where("reason is not null")
```

## Deploying

1. **Canister.** `cd icp-canisters && dfx deploy`, then `dfx canister call trust_order_engine get_evm_signer_address`.
2. **Contracts.** Fill in `contracts/.env` from `.env.example`, with that address as `ICP_SIGNER_ADDRESS` and the
   arbiter's wallet as `ARBITER_ADDRESS`, and run `npm run deploy:sepolia`. Deployment to a public network is refused without them. The
   same command deploys a later version: the present contract moves to `previous` and keeps its orders.
3. **Connect the canister to the contract.** It will not verify or sign anything until this is done. The RPC address must be
   https, and `key_name` is `test_key_1` or `key_1` on mainnet:
   ```bash
   dfx canister call trust_order_engine set_settlement_config '(record {
     chain_id = 11155111 : nat64; escrow_address = "0x..."; evm_rpc_url = "https://..."; key_name = "test_key_1" })'
   dfx canister call trust_order_engine set_operator '(principal "...")'
   ```
4. **App.** Commit the new `frontend/lib/deployment.json`: the app is built with those addresses. Set the variables marked
   *required in production* and the `ICP_*` ones. Then either `npm run build` and `npm start` in `frontend/`, or let the pipeline
   build `frontend/Dockerfile` and deploy it. [CONTRIBUTING.md](CONTRIBUTING.md#pipeline-and-deployment) describes the pipeline.
   Put the app behind a proxy that sets `X-Forwarded-For`, which the rate limits use.

Run one instance only. Orders and creators are JSON files, and rate limits and locks are in memory.

## Security

- **Sign-in** is EIP-4361: the wallet signs a one-time message tied to this site. The session is a signed, httpOnly cookie.
- **Creators** prove an account by showing a code made from their wallet's address in its bio or a post.
- **Orders** are created only from a deposit that exists on the chain. Each step can be taken only by the right party.
- **Payouts** need a post by the right creator, published after the deposit, that names the product, at the target, with views that
  look real. One post can pay for one order. The signs of faked views are rules of thumb: they can miss fraud and stop an honest post,
  which is what the arbiter is for. The rest of the brief is not checked.
- **The arbiter** is trusted. They can only send a disputed deposit to its creator or its advertiser, but nobody can appeal, so choose
  someone both sides accept.
- **CORS** is closed unless an origin is in `CORS_ALLOWED_ORIGINS`. Writes from other sites are refused.
- **SQL**, whether typed or written by AI, runs as one read-only query in a locked, separate database.
- The view check trusts what X and YouTube publish, X through the third-party service fxtwitter.

## Troubleshooting

| What you see | Why, and what to do |
| --- | --- |
| "The local blockchain is not running" | Start `npm run dev:chain` and leave it open. |
| "No contract at 0x… on this network" | The chain was restarted, or still has the contract from before disputes were added. Restart it and run `npm run dev:deploy`. |
| "Payment is on hold" | The views look bought or faked. Either side can hand the order to the arbiter. |
| "No deposit exists on this chain for the order" | The order is older than the last restart. Make a new one. |
| MetaMask: nonce too high, or a transaction that hangs | It remembers the old chain. Settings, Advanced, *Clear activity tab data*. |
| The page shows but no button works | `next dev` was opened through a host name it does not know. Add it to `DEV_ORIGINS`. |
| "The deposit is still being indexed" | The node has not returned the event yet. The app keeps the terms and tries again. |
| "The payout could not be signed" | The cause is in the server log under `[settlement]`. Usually the canister is not configured, or its address is not the contract's signer. The order keeps its post, so trying again is safe. |
| "TRUST-… is not in @…'s bio or recent posts" | Codes are now 20 characters. Copy the current one from the page, wait a minute, try again. |
| "AI is not set up on this server" | Add `GEMINI_API_KEY` to `frontend/.env.local` and restart. |
| `SESSION_SECRET must be set`, `APP_ORIGIN is not configured` | Both are required when `NODE_ENV` is production. |
| Signing in works but you stay signed out | In production the cookie needs https. |
| `… is not valid JSON. Repair or remove it.` | A file in `.data/` is damaged. The app stops rather than overwrite it. |
| Spark: Python worker failed to connect | Java or Python is the wrong version. Needs Java 21 or 25 and Python 3.10 to 3.13. |
| `dfx deploy`: could not find `Cargo.toml` | Run it in `icp-canisters/`, not in the crate's folder. |
