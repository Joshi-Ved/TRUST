# TRUST: status

| Area | State |
| --- | --- |
| Smart contracts | Working on the local chain. 14 tests. Not audited. |
| ICP canister | 7 unit tests pass. Not yet deployed to a replica or mainnet in this version. |
| Web app | Full flow works on the local chain: sign in, book, accept, script, verify, collect, refund. |
| Generative AI | Briefs, scripts, script edits and questions about the data. Needs an API key. |
| Big data | DuckDB lake on Parquet, a PySpark job and the analytics service. |
| CI | Contracts, web app, canister, analytics and Spark. |

## Known limits

- Reach can be verified on X and YouTube only. The other platforms do not publish view counts reliably.
- Storage is JSON files on one server.
- The Hardhat tooling has open npm advisories that need a breaking upgrade. It is used for development only.
- A post's view count is read once, when someone checks it. Views the platform removes later do not reverse a payout.
