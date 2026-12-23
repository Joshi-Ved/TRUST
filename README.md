# TRUST

Escrow for sponsored posts. An advertiser locks USDC in a smart contract with a view target. The creator publishes the post.
When the public view count reaches the target, a payout signature is issued and the creator collects the money. If it does
not, the advertiser takes the money back after the deadline.

| Part | Folder | What it does |
| --- | --- | --- |
| Smart contracts | `contracts/` | `TrustEscrow.sol` holds the money. `MockUSDC.sol` is a test token. Hardhat. |
| ICP canister | `icp-canisters/` | Rust canister that signs payouts with a threshold ECDSA key. |
| Web app | `frontend/` | Next.js 16: the site, the API, the AI features and the data lake. |
| Analytics service | `services/analytics/` | Scores creators' authenticity from their recent posts. |
| Spark job | `services/spark/` | Daily aggregates, unusual posts and creator segments at scale. |

## Run it locally

You need Node.js 22 or newer.

```bash
npm run setup        # once: installs everything
npm run dev:chain    # terminal 1: a local blockchain
npm run dev:deploy   # terminal 2: deploys the contracts (repeat after every restart of the chain)
npm run dev          # terminal 2: http://localhost:3000
```

Open the site and choose **Sign in**. Use MetaMask, or one of the test accounts that are offered in development. For a
complete run, sign in as *Test advertiser*, add test funds from the account menu and book `@satoshi_vibes`. Then sign in as
that creator in a private window, accept the job, add a link, check the views and collect the money. The demo creators and
their posts are simulated, labelled as such, and exist only on the local chain.

Restarting the chain erases its deposits. Orders made before that will say so when they are checked.

## Generative AI

Copy `frontend/.env.example` to `frontend/.env.local` and add a `GEMINI_API_KEY`. OpenAI also works, and so does any
OpenAI-compatible server, such as a local Ollama. It is used for:

- turning an advertiser's notes into a brief, using only facts in the notes;
- writing scripts in the creator's own style, measured from their posts, and editing them;
- turning a question about the data into SQL, which is shown next to the answer.

Without a key, scripts are laid out from the brief and the other two say that AI is not set up. The check that a script
discloses the sponsorship is a fixed rule, not a model.

## Big data

The **Data** page queries Parquet files with DuckDB: live creators, posts and escrow events, tables made by Spark, and your
own CSV or Parquet uploads of up to 50 MB, which only your wallet can see.

The Spark job needs Python 3.10 to 3.13 and Java 21 or 25.

```bash
cd frontend && npm run lake:export              # creators, posts and escrow events -> .data/lake/raw
cd ../services/spark
pip install -r requirements.txt                 # in a virtual environment
python engagement_job.py                        # results appear on the Data page
python engagement_job.py --synthetic 1000000    # the same job on a million generated posts
```

It flags posts that are far from the creator's own normal with a modified z-score, and groups creators with k-means. The
synthetic run plants fake-view posts and reports how many were found. Those have 12 times the normal views, so the result
shows that the job works, not how it would do against subtle fraud. Set `SPARK_MASTER` to use a cluster.

The analytics service reads the app and reports scores back:

```bash
cd services/analytics
TRUST_API_URL=http://localhost:3000 ANALYTICS_API_KEY=... npm start    # the key must match the app's
```

## Deploying

1. **Canister.** `cd icp-canisters && dfx deploy`, then `dfx canister call trust_order_engine get_evm_signer_address`.
2. **Contracts.** Fill in `contracts/.env` from `.env.example`, with that address as `ICP_SIGNER_ADDRESS`, and run
   `npm run deploy:sepolia`. Deployment to a public network is refused without it.
3. **Connect the canister to the contract.** It will not verify or sign anything until this is done. The RPC address must be
   https, and `key_name` is `test_key_1` or `key_1` on mainnet:
   ```bash
   dfx canister call trust_order_engine set_settlement_config '(record {
     chain_id = 11155111 : nat64; escrow_address = "0x..."; evm_rpc_url = "https://..."; key_name = "test_key_1" })'
   dfx canister call trust_order_engine set_operator '(principal "...")'
   ```
4. **App.** Set `SESSION_SECRET`, `APP_ORIGIN`, `ANALYTICS_API_KEY` and the `ICP_*` values, then `npm run build` and
   `npm start` in `frontend/`. Put it behind a proxy that sets `X-Forwarded-For`, which the rate limits use.

Orders and creators are stored as JSON files in `frontend/.data`, and rate limits are kept in memory. That suits one server.
Move both to a shared database before running several.

## Security

- **Sign-in** is EIP-4361: the wallet signs a one-time message tied to this site. The session is a signed, httpOnly cookie.
- **Orders** are created only from a deposit that exists on the chain. Each step can be taken only by the right party.
- **Payouts** need a post by the right creator, published after the deposit, at the target, without strong signs of
  manipulation. One post can pay for one order.
- **CORS** is closed unless an origin is in `CORS_ALLOWED_ORIGINS`. Writes from other sites are refused.
- **SQL**, whether typed or written by AI, runs as one read-only query in a locked, separate database.
- The view check trusts what X and YouTube publish, X through the third-party service fxtwitter.
- The contracts have not been audited. Do not use them with real money.

## Tests

```bash
npm test                                              # contracts, web app, analytics
cd icp-canisters/src/trust_order_engine && cargo test
cd services/spark && python test_engagement_job.py
```
