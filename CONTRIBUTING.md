# Contributing

## Before you start

Run `npm run setup` once, then follow [Setup](README.md#setup). Look at [docs/AUDIT.md](docs/AUDIT.md) for problems that are known
and still open.

## Code style

**Everywhere**

- Say *why* in comments, not *what*. Every exported function has a docstring; `npm run docs:api -- --check` fails without one.
- Text that users read is plain and says what to do next. No stack traces, host names or keys in it.
- No new dependency for something the platform or an existing one does.

**TypeScript** (`frontend/`, `contracts/`, `services/analytics/`). Strict mode, two spaces, double quotes, long lines are fine.

- Route handlers are wrapped in `route()`. They check the session, then the rate limit, then the input, and leave the work to
  `lib/server`. Expected failures are `throw new HttpError(status, message, code)`.
- Nothing from the browser is trusted about money. Amount, creator and lock time come from `readEscrow`.
- Payouts, refunds and disputes are recorded only by `syncOrder`, which copies them from the chain.
- An order belongs to the contract it was made with. Use `deploymentOf(order)`, never `CHAIN.escrow`, for an order that exists.
- Read-then-write goes through `updateJson`, `updateOrders` or `patchOrder`, with the check *inside* the callback. A check before it
  can be out of date by the time of the write.
- After every `await` in code that changes an order, assume the order has changed.
- Text from people or web pages goes into a model's prompt through `quoted()`, never into the instructions.

**Rust.** Rules that decide something go into `orders.rs` or `evm.rs` as plain functions with tests. `lib.rs` only connects them to the
canister. Never store a value that was read before an `await`. `cargo clippy --all-targets -- -D warnings` must be clean.

**Solidity.** Checks, then state changes, then transfers. Every `require` has a message and a test. A change to `TrustEscrow.sol` is a
new version for new agreements: raise `VERSION`, never touch deposits that exist, and keep what the app calls or give the version its own
ABI. `lib/contracts.ts`, `evm.rs` and `settlementSigner.ts` have to match it.

**Python.** `ruff check services/spark`.

## Tests

| Part | Command | Notes |
| --- | --- | --- |
| Contracts | `npm test --prefix contracts` | Hardhat, Mocha, Chai |
| App | `npm test --prefix frontend` | Node's own test runner. Routes run for real against a fake chain: see `tests/helpers/` |
| Integration | `npm run test:integration` | Starts its own Hardhat node on a free port |
| Analytics | `npm test --prefix services/analytics` | |
| Canister | `cd icp-canisters && cargo test` | |
| Spark | `python test_engagement_job.py`, `python test_engagement_cli.py` | The two can run at the same time |

- Name a test after the behaviour: *"a dispute during signing is refused rather than silently overwritten"*.
- A bug fix comes with a test that fails without the fix. Check that it does.
- Tests never use the network or a running chain. `mockFetch` answers for X, YouTube and the AI.
- Line coverage must stay at 80% or more in every part. React hooks and components, and the canister's endpoints in `lib.rs`, are not
  measured, so check those by hand.

## Commits

[Conventional Commits](https://www.conventionalcommits.org), as in the existing history: `type(scope): summary`, in the imperative, up to
72 characters.

- Types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `chore`, `ci`.
- Scopes: `app`, `contracts`, `canister`, `analytics`, `spark`.
- One change per commit. The body says why. A breaking change has `!` after the scope and a `BREAKING CHANGE:` line that says what
  to do.

```
fix(app): keep a post claimed when signing fails

The canister may have signed and only the answer got lost. Freeing the post let it pay for a second order.
```

## Pull request checklist

- [ ] `npm run lint`, `npm test` and, for anything that touches orders or contracts, `npm run test:integration` pass
- [ ] New behaviour and every fixed bug has a test
- [ ] `npm run docs:api --prefix frontend` was run if an exported function changed
- [ ] README tables are current if a route, variable or contract function changed
- [ ] No secrets, `.env` files or data from `.data/`. Hardhat's public test keys are the only keys allowed
- [ ] `frontend/lib/deployment.json` is changed only on purpose. `npm run dev:deploy` rewrites it
- [ ] For changes to money, sign-in or permissions: the description says what an attacker could try, and why it fails

## Pipeline and deployment

`.github/workflows/ci.yml` runs on every pull request and on `main`:

```
lint -> unit tests + coverage (80%) -> build -> integration -> image -> staging -> approval -> production
```

Coverage reports are kept for 14 days. The contract ABIs, the canister's wasm and their checksums are kept for 90. npm, pip, cargo, Next,
Solidity compiler and Docker layers are cached.

The last three steps are off until you turn them on. They assume one Linux server per environment, because the app keeps its data in
files. To set them up:

1. On each server: install Docker, log in to `ghcr.io` with a token that can read packages, and write `/etc/trust/app.env` from
   `frontend/.env.example`. Put a proxy with https in front of port 3000 that sets `X-Forwarded-For`.
2. In the repository settings, create the environments `staging` and `production`. Add **required reviewers** to `production`: that is the
   manual approval. Without reviewers it deploys straight away.
3. In both environments, set the variable `APP_URL` and the secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` and
   `DEPLOY_KNOWN_HOSTS` (the output of `ssh-keyscan <host>`, compared with the server's real fingerprint).
4. Set the repository variable `DEPLOY_ENABLED` to `true`.

`scripts/deploy.sh` starts the new image, waits for it to answer, and goes back to the previous one if it does not. Production gets the
image that ran on staging, by digest. Both use the contract addresses in `lib/deployment.json`, so staging works with the same chain and
contracts as production, with its own orders.

Contracts and the canister are deployed by hand. They hold money and keys, and a mistake cannot be rolled back.
