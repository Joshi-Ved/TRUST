# TRUST: status

| Area | State |
| --- | --- |
| Smart contracts | Working on the local chain. 39 tests, 99.2% line coverage. Not audited. |
| ICP canister | 19 unit tests pass. Not yet deployed to a replica or mainnet in this version. |
| Web app | Full flow works on the local chain: sign in, book, accept, script, verify, collect, refund, dispute and arbitration. |
| Generative AI | Briefs, scripts, script edits and questions about the data. Needs an API key. |
| Big data | DuckDB lake on Parquet, a PySpark job and the analytics service. |
| CI/CD | Lint, tests with an 80% coverage gate, build, integration, and an optional deployment. |

## Known limits

- Reach can be verified on X and YouTube only. The other platforms do not publish view counts reliably.
- The signs of bought views are rules of thumb. A held payment needs the arbiter.
- The arbiter is one wallet. A multisig can decide on the chain, but cannot sign in to the app yet.
- Storage is JSON files on one server.
- The Hardhat tooling has open npm advisories that need a breaking upgrade. It is used for development only.
- A post's view count is read once, when someone checks it. Views the platform removes later do not reverse a payout.
