# TRUST: Blockchain-Based Smart Escrow & Transparent Settlement Platform for Influencer Marketing

TRUST is a hybrid EVM + Internet Computer (ICP) trustless settlement network designed to eliminate influencer payment defaults, escrow lock friction, and fake engagement fraud in influencer marketing.

## Monorepo Architecture Overview

```
TRUST/
├── contracts/                  # EVM Smart Contracts (Hardhat)
│   ├── contracts/
│   │   ├── TrustEscrow.sol     # Production USDC Escrow with t-ECDSA Release & Refund locks
│   │   └── MockUSDC.sol        # Testnet ERC20 USDC mock
│   ├── scripts/
│   │   └── deploy.ts           # Deployment script (Localhost & Sepolia)
│   └── test/
│       └── TrustEscrow.test.ts # Hardhat tests (11 comprehensive test suites)
├── icp-canisters/              # ICP Rust Canisters (State Machine & t-ECDSA Signer)
│   ├── src/
│   │   └── trust_order_engine/
│   │       ├── Cargo.toml
│   │       ├── src/
│   │       │   ├── lib.rs      # Order FSM, stable memory upgrades, t-ECDSA signing
│   │       │   └── types.rs
│   ├── dfx.json
│   └── trust_canister.did
│   ├── prisma/
│   │   └── schema.prisma       # PostgreSQL schema (Influencer, Order, AuditReport)
│   ├── src/
│   │   ├── index.ts            # Express API service
│   │   └── routes/             # Orders, influencers, and audit routes
│   ├── package.json
│   └── tsconfig.json
├── services/
│   └── analytics/              # Influencer authenticity & anomaly detection service
│       ├── src/
│       │   ├── anomalyDetector.ts # Shannon entropy vocabulary & bot detection
│       │   ├── bigdata/           # HDFS, Sqoop, Hadoop MapReduce, and Apache Hive engine
│       │   │   ├── hdfs.ts        # Distributed filesystem namespace & partition manager
│       │   │   ├── sqoop.ts       # RDBMS <-> HDFS bi-directional import/export engine
│       │   │   ├── mapreduce.ts   # Distributed MapReduce computation framework
│       │   │   ├── hive.ts        # Hive Metastore & HiveQL query execution engine
│       │   │   └── cli.ts         # Unified Big Data CLI runner
│       │   └── index.ts           # CLI runner & scheduler
│       ├── test/
│       │   ├── anomalyDetector.test.ts
│       │   └── bigdata.test.ts    # HDFS, Sqoop, MapReduce, and Hive integration tests
│       ├── package.json
│       └── tsconfig.json
├── frontend/                   # Next.js 16 App Router Interface
│   ├── app/
│   │   ├── layout.tsx          # Dark protocol layout & wallet provider
│   │   ├── page.tsx            # Protocol overview & architectural walkthrough
│   │   ├── advertiser/         # Discovery engine, escrow vault deposit, dispute & refund
│   │   ├── influencer/         # Creator Studio, Kanban pipeline, proof submission, claim
│   │   ├── audit/              # Social post crawler & heuristic audit engine
│   │   └── api/                # AI draft generation & audit proof endpoints
│   ├── components/
│   │   ├── advertiser/         # AnalyticsVisualizer
│   │   ├── audit/              # AuditReport certificate
│   │   ├── layout/             # Protocol Navbar
│   │   └── ui/                 # ThreeDCard (3D perspective tilt) & LaserBeamBorder
│   ├── lib/
│   │   ├── chain.ts            # Ethers v6 contract bindings (approve, deposit, release, refund)
│   │   ├── contracts.ts        # ABI definitions
│   │   ├── icp-agent.ts        # Shared order/creator types & demo seed data
│   │   └── server/canisterBridge.ts  # Server-side ICP canister client (order mirroring, t-ECDSA voucher, creator registry)
│   │   └── audit/              # Crawler fetchers (X, YouTube, TikTok) & analyzer
│   ├── styles/
│   │   └── globals.css         # Dark cyberpunk/fintech protocol tokens (#07090e, cyan, emerald)
│   ├── tailwind.config.ts
│   └── package.json
└── summary.md                  # Project status & completed deliverables
```

## Quickstart & Local Setup

### Prerequisites
- Node.js v20+ or v24+
- npm v10+

### 1. Smart Contracts (EVM)
```bash
cd contracts
npm install
npm test            # Runs all 11 unit & security tests
npm run node        # Starts local Hardhat JSON-RPC node on port 8545
npm run deploy:local # Deploys MockUSDC and TrustEscrow to local network
```

### 2. Frontend Development Server
```bash
cd frontend
npm install
npm run dev         # Starts Next.js server on http://localhost:3000
```
Visit [http://localhost:3000](http://localhost:3000) to access the landing page, [http://localhost:3000/advertiser](http://localhost:3000/advertiser) for the Advertiser Portal, and [http://localhost:3000/influencer](http://localhost:3000/influencer) for Creator Studio.

### 3. Analytics Service & Big Data Pipeline (Hadoop, Sqoop, Hive)
```bash
cd services/analytics
npm test            # Runs anomaly detection & Big Data (HDFS, Sqoop, MapReduce, Hive) tests
npm run sqoop:import -- --table influencers -m 4    # Imports relational tables into HDFS splits
npm run hadoop:mr                                  # Runs distributed Shannon entropy MapReduce job
npm run hive:query -- "SHOW TABLES"                # Runs HiveQL query against data warehouse
npm run hive:query -- "SELECT handle, AVG(views), SUM(likes) FROM social_engagements GROUP BY handle"
npm run hdfs:ls /user/trust/warehouse              # Lists HDFS data lake partitions
```

Run the analytics against live data (the app must be running; `ANALYTICS_API_KEY` must match the app's):
```bash
cd services/analytics
TRUST_API_URL=http://localhost:3000 ANALYTICS_API_KEY=... ANALYTICS_INTERVAL_MIN=60 npm start
```
It pulls every registered creator's recent public posts from `GET /api/analytics/feed`, scores authenticity, and reports back to
`POST /api/analytics/metrics`. The app stores the result (advertiser discovery shows it as "verified") and, when the canister is
configured, pushes it to the canister registry. In the app, the Sqoop console imports the real `influencers`, `orders` and `audits`
tables from `frontend/.data` into HDFS and registers them in Hive as `app_influencers`, `app_orders`, `app_audits`; a Sqoop export
writes analytics columns (`botScorePct`) back to registered creators. The HDFS/Sqoop/MapReduce/Hive engines have a single
implementation in `services/analytics/src/bigdata`, imported by the frontend.

**Bring your own data (Kaggle).** The Data page's *Datasets* tab ingests a real CSV: either download from Kaggle by slug
(`owner/dataset-name`, using `KAGGLE_USERNAME`/`KAGGLE_KEY` or `KAGGLE_API_TOKEN` on the server, `~/.kaggle/kaggle.json`, or
credentials typed into the form and never stored) or upload a CSV/zip. Columns are typed automatically, rows are written to HDFS
part-files, registered in Hive as `ds_<name>`, and saved under `frontend/.data/datasets` so they survive restarts. The
*Experiments* tab then runs a column profile, a logistic-regression classifier (train/test split, accuracy vs. baseline,
precision/recall/F1/AUC, confusion matrix, loss curve) or k-means clustering as iterative MapReduce-style jobs, and keeps a run history
in `frontend/.data/experiments.json`. Large files are capped at 200,000 rows by default.

### 4. ICP Canister (settlement signer)
```bash
cd icp-canisters
dfx start --background
dfx deploy
dfx canister call trust_order_engine get_evm_signer_address   # deploy TrustEscrow with this as ICP_SIGNER_ADDRESS
dfx canister call trust_order_engine set_operator '(principal "<principal printed by GET /api/icp/status>")'
```
Then set in `frontend/.env.local`: `ICP_CANISTER_ID`, `ICP_HOST` (e.g. `http://127.0.0.1:4943` locally), and `ICP_OPERATOR_SEED_HEX`
(32 random bytes of hex; it derives the server's operator principal). With those set, `/api/verify-release` mirrors the order into the
canister and returns the canister's t-ECDSA voucher (`signedBy: "icp-canister"`). Without them the app uses a clearly labelled local
dev signer (`signedBy: "dev-wallet"`), which is refused in production. `canister.verify_payment` makes an HTTPS outcall to the EVM RPC,
so for a local Hardhat chain keep `SETTLEMENT_SIGNER=dev`; on Sepolia use the canister. `GET /api/icp/status` reports which signer is active
and whether the canister's key matches the escrow's trusted signer.

## Security Model
- **Non-Custodial Escrow**: Funds are locked directly in `TrustEscrow.sol`. Neither advertiser nor influencer can arbitrarily withdraw without satisfying the milestone conditions.
- **t-ECDSA Cryptographic Gate**: Releases require an EIP-712 signature generated by the ICP Canister's threshold ECDSA key (`sign_with_ecdsa`), preventing single-point-of-failure oracle attacks.
- **Unilateral 7-Day Timelock**: If content deliverables are unfulfilled, the advertiser can unilaterally reclaim 100% of escrowed USDC after the timeout duration expires.
- **Independent Scraping Engine**: Post metrics are scraped directly from the host platforms (X, YouTube, etc.) to detect fake impressions, abnormal like-to-view ratios, and hashtag non-compliance.
