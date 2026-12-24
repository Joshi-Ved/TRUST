# Module reference

Generated from the source by `npm run docs:api` in `frontend/`. Do not edit. The HTTP API, the contracts and the canister are in the [README](../README.md#api-reference).

## Shared and browser modules

Imported as `@/lib/...`.

### `frontend/lib/addressBook.ts`

#### useAddressBook

The signed-in wallet's own labels for addresses. `save` and `remove` throw with a message for the user.

Returns `{ entries: SavedAddress[]; error: string | null; save: (entry: Omit<SavedAddress, "addedAt">) => Promise<void>; remove: (a: string) => Promise<void>; }`

```ts
const { entries, save } = useAddressBook();
await save({ address, label: "Agency" });
```

### `frontend/lib/ai/compose.ts`

#### briefPoints

The brief's key message as separate points: one per line, sentence or semicolon.

| Parameter | Type |
| --- | --- |
| `brief` | `CampaignBrief` |

Returns `string[]`

```ts
briefPoints({ productName: "Acme", keyMessage: "Fast; cheap" }); // ["Fast", "cheap"]
```

#### enforceRequirements

Makes sure a script carries what the campaign requires, whatever wrote it.

| Parameter | Type |
| --- | --- |
| `v` | `DraftVariation` |
| `brief` | `CampaignBrief` |
| `hashtag` | `string` |

Returns `DraftVariation`

```ts
const safe = enforceRequirements(draft, brief, "trust_bc");
```

#### composeScripts

Scripts without a model: the advertiser's own points, laid out in the creator's usual format. They say only what the brief says. Used when no AI key is set or the model does not answer.

| Parameter | Type |
| --- | --- |
| `props` | `ComposeInput` |

Returns `DraftVariation[]`

```ts
const [post, thread, short] = composeScripts({ brief, hashtag: "trust_bc", platform: "x", style: null, niche: null });
```

#### requiredTags

Hashtags every script must carry: the campaign's own and #ad.

| Parameter | Type |
| --- | --- |
| `hashtag` | `string` |

Returns `string[]`

```ts
requiredTags("trust_bc"); // ["#trust_bc", "#ad"]
```

### `frontend/lib/ai/disclosure.ts`

#### checkDisclosure

Whether a text says it is sponsored, clearly and near its start. `detail` explains the answer to the creator.

| Parameter | Type |
| --- | --- |
| `text` | `string` |

Returns `Disclosure`

```ts
checkDisclosure("Loving this #sp").ok; // false: too vague
```

#### withDisclosure

Puts #ad at the front unless the text already discloses clearly near its start.

| Parameter | Type |
| --- | --- |
| `text` | `string` |

Returns `string`

```ts
withDisclosure("Try this"); // "#ad Try this"
```

### `frontend/lib/ai/niches.ts`

#### detectNiche

Picks the niche whose keywords appear most across the given texts. Null when nothing matches.

| Parameter | Type |
| --- | --- |
| `texts` | `string[]` |

Returns `Niche | null`

```ts
detectNiche(["$BTC #defi wallet"])?.id; // "crypto"
```

#### nicheById

The niche with this id, or null.

| Parameter | Type |
| --- | --- |
| `id?` | `string \| null \| undefined` |

Returns `Niche | null`

```ts
nicheById("food")?.label; // "Food / Cooking"
```

### `frontend/lib/ai/style.ts`

#### analyzeStyle

Measures how someone writes from their posts. Null with fewer than three posts of four words or more.

| Parameter | Type |
| --- | --- |
| `posts` | `Snapshot[]` |

Returns `StyleProfile | null`

```ts
analyzeStyle(posts)?.summary; // ["Usually short posts (median 18 words).", ...]
```

### `frontend/lib/api.ts`

#### api

One way to call /api, so every screen reports failures the same way.

| Parameter | Type |
| --- | --- |
| `path` | `string` |
| `init?` | `{ method?: string; body?: unknown; signal?: AbortSignal; }` |

Returns `Promise<T>`

```ts
const orders = await api<Order[]>("/api/orders");
await api(`/api/orders/${id}`, { method: "PATCH", body: { action: "accept" } });
```

#### ApiError

Error from our own API: `message` is written for the user, `status`/`code` for the program.

| Parameter | Type |
| --- | --- |
| `status` | `number` |
| `message` | `string` |
| `code?` | `string \| undefined` |

Returns `ApiError`

```ts
if (e instanceof ApiError && e.code === "node_down") showOffline();
```

### `frontend/lib/audit/analyze.ts`

#### namesProduct

True when `text` names the product as a whole word, in any case. A name of several words may also be written together or with dashes, as in #AcmeCloud. "Acme" is not found in "Acmeology".

| Parameter | Type |
| --- | --- |
| `text` | `string` |
| `product` | `string` |

Returns `boolean`

```ts
namesProduct("Trying #AcmeCloud", "Acme Cloud"); // true
```

#### anomalyFlags

Signs of bought or faked reach in one reading, and between all readings of the same post (`history` is oldest first). Every step is looked at, not only the last, or a second check right after a jump would find nothing.

| Parameter | Type |
| --- | --- |
| `snap` | `Snapshot` |
| `history` | `Snapshot[]` |

Returns `Flag[]`

```ts
anomalyFlags(snapshot, earlier).some((f) => f.severity === "high");
```

#### buildReport

Checks one reading of a post against what was agreed. `snap` is null when the post could not be read.

| Parameter | Type |
| --- | --- |
| `req` | `AuditRequest` |
| `snap` | `Snapshot \| null` |
| `history` | `Snapshot[]` |
| `error?` | `string \| undefined` |

Returns `AuditReport`

```ts
const report = buildReport({ url, expectedHandle: "maker", targetViews: 50_000 }, await crawl(url), []);
```

#### hasHashtag

True when `text` contains #tag as a whole hashtag (#trust_bc matches, #trust_bcx does not).

| Parameter | Type |
| --- | --- |
| `text` | `string` |
| `tag` | `string` |

Returns `boolean`

```ts
hasHashtag("new #trust_bcx", "trust_bc"); // false: whole tags only
```

#### viewWarnings

The signs that the views themselves were bought or faked. They stop a payout. LOW_REACH is about the followers.

| Parameter | Type |
| --- | --- |
| `flags` | `Flag[]` |

Returns `Flag[]`

```ts
const held = viewWarnings(report.flags).length > 0;
```

### `frontend/lib/audit/fetchers.ts`

#### parseTarget

Parses a link and names its platform. Throws for anything that is not a supported social host.

| Parameter | Type |
| --- | --- |
| `raw` | `string` |

Returns `{ url: URL; platform: Platform; }`

```ts
parseTarget("https://youtu.be/abcdefghijk").platform; // "youtube"
```

#### getTextWithRetry

GET as text, spaced out per host. Retries timeouts, rate limits and server errors, never a definite "no".

| Parameter | Type |
| --- | --- |
| `url` | `string` |
| `headers?` | `Record<string, string>` |
| `maxRetries?` | `number` |

Returns `Promise<string>`

```ts
const html = await getTextWithRetry("https://www.youtube.com/@maker");
```

#### parseUpstream

Parses an upstream answer. A proxy's HTML error page must not reach the user as a JavaScript syntax error.

| Parameter | Type |
| --- | --- |
| `body` | `string` |
| `host` | `string` |

Returns `any`

```ts
const { tweet } = parseUpstream(body, "api.fxtwitter.com");
```

#### crawl

Reads one public post now. Throws, with a message for the user, if it cannot be read.

| Parameter | Type |
| --- | --- |
| `rawUrl` | `string` |

Returns `Promise<Snapshot>`

```ts
const { views } = await crawl("https://x.com/maker/status/1");
```

### `frontend/lib/audit/profile.ts`

#### fetchProfile

Reads a public profile. Accepts a handle or a profile link; throws with a message for the user.

| Parameter | Type |
| --- | --- |
| `platform` | `ScanPlatform` |
| `rawHandle` | `string` |

Returns `Promise<ProfileInfo>`

```ts
const profile = await fetchProfile("x", "@maker");
```

#### scanPosts

The creator's most recent own posts, newest first. X: up to `pages` timeline pages (~20 each).

| Parameter | Type |
| --- | --- |
| `profile` | `ProfileInfo` |
| `pages?` | `number` |

Returns `Promise<Snapshot[]>`

```ts
const posts = await scanPosts(profile, 2); // about 40 posts
```

### `frontend/lib/audit/store.ts`

#### snapshotHistory

Looks up earlier readings of posts, oldest first. Reads the file once for any number of posts. Posts are matched by id, because one post has many links (x.com, twitter.com, ?s=20) and a different link must not hide a drop in its views.

Returns `Promise<(post: PostRef) => Snapshot[]>`

```ts
const historyOf = await snapshotHistory();
const earlier = historyOf(snapshot);
```

#### reportsFor

Reports made for one order, newest first.

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |

Returns `Promise<AuditReport[]>`

```ts
const [latest] = await reportsFor(order.orderId);
```

#### saveReport

Audits without an order are open to anyone, so they are trimmed separately and cannot push out the evidence for a payout.

| Parameter | Type |
| --- | --- |
| `report` | `AuditReport` |

Returns `Promise<AuditReport[]>`

```ts
await saveReport(report);
```

### `frontend/lib/chain.ts`

#### deploymentOf

The contract an order was made with. An agreement keeps its contract until it is paid or refunded; a newer version only ever applies to new agreements.

| Parameter | Type |
| --- | --- |
| `order` | `Pick<Order, "escrow">` |

Returns `Deployment`

```ts
const { escrow, version } = deploymentOf(order); // the contract the order was made with
```

#### getEthereum

The browser wallet to use, MetaMask first. Throws, with a message for the user, if there is none.

Returns `any`

```ts
const accounts = await getEthereum().request({ method: "eth_accounts" });
```

#### ensureChain

Moves the wallet to the app's network, adding the network first if the wallet does not know it.

| Parameter | Type |
| --- | --- |
| `eth` | `any` |

Returns `Promise<void>`

```ts
await ensureChain(getEthereum());
```

#### connectWallet

Asks the person to connect a wallet and returns its signer on the app's network.

Returns `Promise<JsonRpcSigner>`

```ts
const signer = await connectWallet();
```

#### restoreWallet

Reconnects without a popup if the site is still authorised in the wallet, whichever network it is on.

Returns `Promise<JsonRpcSigner | null>`

```ts
const signer = (await restoreWallet()) ?? (await connectWallet());
```

#### readySigner

Puts a browser wallet back on the app's network before a transaction. Test accounts are always on it.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |

Returns `Promise<AnySigner>`

```ts
await transferUsdc(await readySigner(signer), to, raw);
```

#### requestTestFunds

Test funds, only when the user asks. Local chain: the dev faucet. Sepolia: MockUSDC has an open mint, so the wallet mints its own (gas ETH must come from a public faucet).

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |

Returns `Promise<void>`

```ts
await requestTestFunds(signer); // 10,000 test USDC
```

#### getUsdcBalance

USDC balance in the token's smallest unit.

| Parameter | Type |
| --- | --- |
| `address` | `string` |

Returns `Promise<bigint>`

```ts
formatUsdc(await getUsdcBalance(address)); // "$250.00"
```

#### approveUsdc

Lets the escrow take `raw` USDC. Returns the transaction hash, or "" if it was already allowed to.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `raw` | `bigint` |

Returns `Promise<string>`

```ts
await approveUsdc(signer, toRawUsdc("250"));
```

#### depositToEscrow

Locks `raw` USDC for a creator and waits until it is mined. Returns the transaction hash.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `orderId` | `string` |
| `influencer` | `string` |
| `raw` | `bigint` |
| `timeoutSeconds?` | `number` |

Returns `Promise<string>`

```ts
const hash = await depositToEscrow(signer, newOrderId(), creator, toRawUsdc("250"), 14 * ONE_DAY);
```

#### releaseWithProof

Collects a payout with the signature issued for the order. Returns the transaction hash.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `order` | `OrderRef` |
| `nonce` | `number \| bigint` |
| `signature` | `string` |

Returns `Promise<string>`

```ts
await releaseWithProof(signer, order, order.nonce, order.signature!);
```

#### openDispute

Hands an order to the arbiter. Either party can, once, until a refund is possible. Returns the transaction hash.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `order` | `OrderRef` |

Returns `Promise<string>`

```ts
await openDispute(signer, order);
```

#### withdrawDispute

Takes a dispute back. Only the wallet that opened it can. Returns the transaction hash.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `order` | `OrderRef` |

Returns `Promise<string>`

```ts
await withdrawDispute(signer, order);
```

#### resolveDispute

Decides a dispute: all the money to the creator, or back to the advertiser. Only the arbiter's wallet can. Final.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `order` | `OrderRef` |
| `payCreator` | `boolean` |

Returns `Promise<string>`

```ts
await resolveDispute(signer, order, true); // pays the creator
```

#### claimRefund

Takes an unpaid deposit back once its refund date is reached. Only the advertiser's wallet can. Returns the transaction hash.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `order` | `OrderRef` |

Returns `Promise<string>`

```ts
await claimRefund(signer, order);
```

#### transferUsdc

Sends USDC and waits until it is mined. Returns the transaction hash.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `to` | `string` |
| `raw` | `bigint` |

Returns `Promise<string>`

```ts
await transferUsdc(signer, to, toRawUsdc("5"));
```

#### transferEth

Sends ETH and waits until it is mined. Returns the transaction hash.

| Parameter | Type |
| --- | --- |
| `signer` | `AnySigner` |
| `to` | `string` |
| `amountWei` | `bigint` |

Returns `Promise<string>`

```ts
await transferEth(signer, to, parseEther("0.01"));
```

#### errMessage

Human-readable revert reason from an ethers error.

| Parameter | Type |
| --- | --- |
| `e` | `any` |

Returns `string`

```ts
errMessage({ code: 4001 }); // "You cancelled the request in your wallet."
```

#### browserProvider

Browser access to the chain, through this site's own /api/rpc so no cross-origin request is needed.

Returns `JsonRpcProvider`

```ts
const block = await browserProvider().getBlockNumber();
```

#### toOrderIdBytes32

Matches the ICP canister's right-padded utf8 -> bytes32 conversion (max 31 chars).

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |

Returns `string`

```ts
toOrderIdBytes32("ord_1"); // "0x6f72645f31000000..."
```

#### toRawUsdc

"1.5" -> 1500000n. Throws on text that is not a number or has more than six decimals.

| Parameter | Type |
| --- | --- |
| `amount` | `string` |

Returns `bigint`

```ts
toRawUsdc("1.5"); // 1500000n
```

### `frontend/lib/cors.ts`

#### classifyOrigin

Decides what a request's Origin header means: absent, this site, a listed partner, or anyone else.

| Parameter | Type |
| --- | --- |
| `origin` | `string \| null` |
| `host` | `string \| null` |
| `allowed` | `string[]` |

Returns `OriginDecision`

```ts
classifyOrigin("https://evil.test", "trust.example", []); // "foreign"
```

#### parseAllowedOrigins

Reads CORS_ALLOWED_ORIGINS. Entries that are not a plain http(s) origin, such as "*", are dropped.

| Parameter | Type |
| --- | --- |
| `value` | `string \| undefined` |

Returns `string[]`

```ts
parseAllowedOrigins("https://a.test, *"); // ["https://a.test"]
```

#### corsHeaders

Response headers that let one listed origin call the API with its session cookie.

| Parameter | Type |
| --- | --- |
| `origin` | `string` |

Returns `Record<string, string>`

```ts
new Response(null, { status: 204, headers: corsHeaders("https://a.test") });
```

### `frontend/lib/createOrder.ts`

#### recordOrder

Saves the terms of a funded order on the server. Null if the server already had them.

| Parameter | Type |
| --- | --- |
| `props` | `Terms` |

Returns `Promise<Order | null>`

```ts
const order = await recordOrder(terms); // after the deposit is mined
```

#### recoverOrders

Sends any orders left over from an interrupted deposit. Returns how many were recovered.

| Parameter | Type |
| --- | --- |
| `owner` | `string` |

Returns `Promise<number>`

```ts
const recovered = await recoverOrders(address); // when the page opens
```

#### newOrderId

Unpredictable, so nobody can take an id first, and short enough for the contract's 31-byte limit.

Returns `string`

```ts
newOrderId(); // "ord_c8cfbd299bcb932d8da6"
```

#### rememberTerms

Keeps an order's terms in this browser until the server has them.

| Parameter | Type |
| --- | --- |
| `owner` | `string` |
| `t` | `Terms` |

Returns `void`

```ts
rememberTerms(address, terms); // before the deposit is sent
```

#### forgetTerms

Drops the kept terms of one order.

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |

Returns `void`

```ts
forgetTerms(terms.orderId);
```

### `frontend/lib/creatorRegistration.ts`

#### normHandle

Handle without "@", from a handle or a profile link.

| Parameter | Type |
| --- | --- |
| `h` | `string` |

Returns `string`

```ts
normHandle("https://x.com/maker?s=20"); // "maker"
```

#### ownershipCode

Code the creator puts in their bio or a post. It is tied to the payout wallet, so only the real account owner can link that account to their wallet. 80 bits, because the code is public and often stays in the bio: with 32 bits, anyone could generate wallets until one had the same code (about 4 billion tries, minutes on a graphics card) and take over the creator's payouts.

| Parameter | Type |
| --- | --- |
| `wallet` | `string` |

Returns `string`

```ts
ownershipCode(wallet); // "TRUST-" and 20 hex digits
```

### `frontend/lib/devAccounts.ts`

#### devSigner

Signer for one of the test accounts above.

| Parameter | Type |
| --- | --- |
| `id` | `string` |

Returns `Wallet`

```ts
const signer = devSigner("account-0"); // the test advertiser
```

### `frontend/lib/influencers.ts`

#### useInfluencers

The public creator directory.

Returns `{ influencers: InfluencerProfile[]; loaded: boolean; error: string | null; reload: () => Promise<void>; }`

```ts
const { influencers, loaded, error } = useInfluencers();
```

#### authenticity

0-100. Measured by the analytics service when it has run, otherwise estimated from manipulation signals.

| Parameter | Type |
| --- | --- |
| `inf` | `InfluencerProfile` |

Returns `number`

```ts
authenticity({ ...creator, botScorePct: 3, verified: undefined }); // 76
```

### `frontend/lib/orderActions.ts`

#### roleOf

What `address` is in this order, or null. The arbiter has a role only in orders that were disputed.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |
| `address` | `string` |

Returns `OrderRole | null`

```ts
roleOf(order, address); // "advertiser", "creator", "arbiter" or null
```

#### refundOpensAt

When the advertiser can take an unpaid deposit back, by the same rule as the contract. Undefined if it is not known.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |

Returns `number | undefined`

```ts
const canRefund = Date.now() >= (refundOpensAt(order) ?? Infinity);
```

#### applyOrderAction

Applies one action, or throws OrderActionError with the reason it is not allowed.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |
| `input` | `OrderAction` |
| `role` | `OrderRole` |
| `now?` | `number` |

Returns `Order`

```ts
const next = applyOrderAction(order, { action: "submitProof", liveUrl }, "creator");
```

#### OrderActionError

Thrown when an action is not allowed. The message is for the user.

| Parameter | Type |
| --- | --- |
| `message?` | `string \| undefined` |

Returns `OrderActionError`

```ts
if (e instanceof OrderActionError) throw new HttpError(409, e.message);
```

#### deliverBy

Last day to deliver: the refund date without the creator's extra time to collect.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |

Returns `number | undefined`

```ts
formatDate(deliverBy(order)!); // three days before the refund date
```

#### awaitingRuling

Whether an arbiter is deciding right now, so that neither payout nor refund is possible.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |
| `now?` | `number` |

Returns `boolean`

```ts
if (awaitingRuling(order)) return; // neither payout nor refund is possible
```

### `frontend/lib/orders.ts`

#### useOrders

The signed-in wallet's orders, refreshed while the tab is visible so both sides see each other's steps.

Returns `{ orders: Order[]; loaded: boolean; error: string | null; reload: () => Promise<void>; act: (orderId: string, action: OrderAction | { action: "sync"; }) => Promise<void>; }`

```ts
const { orders, act } = useOrders();
await act(orderId, { action: "accept" });
```

### `frontend/lib/signInMessage.ts`

#### signInMessage

Sign-In with Ethereum (EIP-4361). Wallets recognise this format and warn when the domain is not the site asking.

| Parameter | Type |
| --- | --- |
| `f` | `SignInFields` |

Returns `string`

```ts
const signature = await signer.signMessage(signInMessage(fields));
```

### `frontend/lib/utils.ts`

#### cn

Joins class names; later Tailwind classes win over earlier ones.

| Parameter | Type |
| --- | --- |
| `inputs` | `ClassValue[]` |

Returns `string`

```ts
cn("px-2", wide && "px-4"); // "px-4" when wide
```

#### shortAddress

0x1234…abcd

| Parameter | Type |
| --- | --- |
| `a` | `string` |

Returns `string`

```ts
shortAddress("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"); // "0xf39F…2266"
```

#### formatUsdc

Smallest USDC unit -> "$1,234.50".

| Parameter | Type |
| --- | --- |
| `raw` | `number \| bigint` |

Returns `string`

```ts
formatUsdc(1_234_500_000); // "$1,234.50"
```

#### formatCount

A count, or "Not public" when the platform does not show it.

| Parameter | Type |
| --- | --- |
| `n` | `number \| null \| undefined` |

Returns `string`

```ts
formatCount(null); // "Not public"
```

#### compact

68500 -> "68.5K".

| Parameter | Type |
| --- | --- |
| `n` | `number` |

Returns `string`

```ts
compact(68_500); // "68.5K"
```

#### formatDate

Milliseconds -> "24 Dec 2026".

| Parameter | Type |
| --- | --- |
| `ms` | `number` |

Returns `string`

```ts
formatDate(order.createdAt);
```

#### formatTime

Milliseconds -> "24 Dec, 10:30".

| Parameter | Type |
| --- | --- |
| `ms` | `number` |

Returns `string`

```ts
formatTime(report.generatedAt);
```

## Server modules

Imported as `@/lib/server/...`, by route handlers only: they read files, secrets and the chain.

### `frontend/lib/server/analyticsAuth.ts`

#### analyticsAuthError

The analytics service authenticates with ANALYTICS_API_KEY (header `x-analytics-key`). Unset is tolerated only outside production so local runs need no setup.

| Parameter | Type |
| --- | --- |
| `req` | `Request` |

Returns `NextResponse<unknown> | null`

```ts
const denied = analyticsAuthError(req);
if (denied) return denied;
```

### `frontend/lib/server/canisterBridge.ts`

#### canisterConfig

Canister settings from the environment, or null if the canister is not set up.

Returns `CanisterConfig | null`

```ts
canisterConfig()?.host; // "https://icp0.io"
```

#### settleViaCanister

Brings the canister's copy of the order to ProofSubmitted, then has it sign the release. `amount` and `proofUrl` come from the chain read and the audited post, not from the browser. `escrow` is the contract the order was made with.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |
| `escrow` | `string` |
| `amount` | `bigint` |
| `proofUrl` | `string` |
| `platform` | `string` |

Returns `Promise<CanisterSettlement>`

```ts
const { signature, nonce } = await settleViaCanister(order, contract.escrow, deposit.amount, post.url, "X / Twitter");
```

#### syncCreatorToCanister

Pushes a creator profile (registered through the web app) into the canister registry.

| Parameter | Type |
| --- | --- |
| `inf` | `InfluencerProfile` |

Returns `Promise<void>`

```ts
await syncCreatorToCanister(creator);
```

#### readCanisterCreators

Verified creator metrics as stored by the canister.

Returns `Promise<InfluencerProfile[]>`

```ts
const remote = await readCanisterCreators();
```

#### canisterStatus

Whether the canister answers, and whether the contract trusts its key. Never throws.

Returns `Promise<{ configured: false; canisterId?: undefined; operatorPrincipal?: undefined; signerAddress?: undefined; matchesEscrowSigner?: undefined; error?: undefined; } | { configured: true; canisterId: string; operatorPrincipal: string; signerAddress: string; matchesEscrowSigner: boolean; error?: undefined; } | { configured: true; canisterId: string; error: any; operatorPrincipal?: undefined; signerAddress?: undefined; matchesEscrowSigner?: undefined; }>`

```ts
const status = await canisterStatus();
```

#### canisterEnabled

Whether payouts can be signed by the canister.

Returns `boolean`

```ts
if (canisterEnabled()) await syncCreatorToCanister(creator);
```

### `frontend/lib/server/chainData.ts`

#### fundingTx

Hash of the transaction that funded an order in the given contract, or null.

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |
| `contract?` | `string` |

Returns `Promise<string | null>`

```ts
const hash = await fundingTx(orderId); // null if the event is not indexed yet
```

#### chainOverview

Recent blocks, transactions, escrow events and vaults, for the explorer page.

Returns `Promise<{ network: { name: string; chainId: number; latestBlock: number; }; contracts: { escrow: string; usdc: string; icpSigner: string; escrowUsdcBalance: number; }; blocks: { number: number; hash: string | null; at: number; txCount: number; gasUsed: number; gasLimit: number; }[]; transactions: { hash: string; blockNumber: number | null; from: string; to: string | null; valueEth: number; method: string; ok: boolean; }[]; events: EscrowEvent[]; vaults: { orderId: string; advertiser: string | null; creator: string | null; amountUsdc: number; lockedAt: number; status: string; }[]; }>`

```ts
const { vaults, blocks } = await chainOverview();
```

#### escrowEvents

Every escrow event so far, of all contracts, oldest first. Callers that arrive during a scan share its result.

Returns `Promise<EscrowEvent[]>`

```ts
const released = (await escrowEvents()).filter((e) => e.type === "EscrowReleased");
```

### `frontend/lib/server/demoPosts.ts`

#### demoPosts

Posts for the local demo creators, who have no real account to scan. Same creator, same posts: numbers come from a hash. With `after`, the newest post falls just after that time and names `product`, so a demo order can be verified.

| Parameter | Type |
| --- | --- |
| `inf` | `InfluencerProfile` |
| `hashtag` | `string` |
| `after?` | `number \| undefined` |
| `product?` | `string` |
| `now?` | `number` |

Returns `Snapshot[]`

```ts
const [newest] = demoPosts(DEMO_INFLUENCERS[0], "trust_bc", deposit.lockedAt);
```

### `frontend/lib/server/evm.ts`

#### readEscrow

The deposit as TrustEscrow holds it: the source of truth for who pays, who is paid, how much and since when. `contract` is the address of the version the order was made with.

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |
| `contract?` | `string` |

Returns `Promise<EscrowRecord>`

```ts
const { state, amount } = await readEscrow(order.orderId, deploymentOf(order).escrow);
```

#### findDeposit

Finds the deposit for an order that is not recorded yet. It is normally in the current contract, but can be in an earlier one if a new version was put in use between the deposit and now.

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |

Returns `Promise<{ contract: Deployment; deposit: EscrowRecord; }>`

```ts
const { contract, deposit } = await findDeposit(orderId);
```

#### rpcUrl

Node the server talks to. Set RPC_URL to use a private provider; its key never reaches the browser.

Returns `string`

```ts
await fetch(rpcUrl(), { method: "POST", body });
```

#### evmProvider

The server's one connection to the chain.

Returns `JsonRpcProvider`

```ts
const block = await evmProvider().getBlockNumber();
```

#### isLocalDemo

Local Hardhat chain in development. Demo creators and test funds exist only here.

Returns `boolean`

```ts
if (!isLocalDemo()) throw new HttpError(404, "Local chain only.");
```

### `frontend/lib/server/http.ts`

#### route

Wraps a route handler: HttpErrors become JSON answers, anything else is logged and hidden from the client.

| Parameter | Type |
| --- | --- |
| `handler` | `(req: Request, ...args: A) => Promise<Response>` |

Returns `(req: Request, ...args: A) => Promise<Response>`

```ts
export const GET = route(async () => NextResponse.json(await readOrders()));
```

#### requireSession

Checksummed address of the signed-in wallet, or a 401 answer.

Returns `Promise<string>`

```ts
const me = await requireSession();
```

#### readText

The request body as text. Stops reading at `maxBytes`, so an oversized body is never held in memory.

| Parameter | Type |
| --- | --- |
| `req` | `Request` |
| `maxBytes` | `number` |

Returns `Promise<string>`

```ts
const raw = await readText(req, 256 * 1024);
```

#### readBody

The request body as a JSON object, or a 400 / 413 answer.

| Parameter | Type |
| --- | --- |
| `req` | `Request` |

Returns `Promise<Partial<T>>`

```ts
const { orderId } = await readBody<{ orderId: string }>(req);
```

#### rateLimit

Per-process limit. `who` is the signed-in wallet where there is one. For anonymous callers the forwarded IP can be forged unless a proxy sets it, so those routes also share a ceiling of 20x the individual limit. Requests refused by the caller's own limit do not use up the shared one, or a single visitor could lock out all the others. And once the shared one is reached nothing more is recorded, so forged addresses cannot grow the table without end.

| Parameter | Type |
| --- | --- |
| `req` | `Request` |
| `name` | `string` |
| `limit` | `number` |
| `who?` | `string \| undefined` |
| `windowMs?` | `number` |

Returns `void`

```ts
rateLimit(req, "orders", 30, me); // 30 a minute for this wallet
```

#### HttpError

Thrown by route code to answer with a specific status. Its message is shown to the user.

| Parameter | Type |
| --- | --- |
| `status` | `number` |
| `message` | `string` |
| `code?` | `string \| undefined` |

Returns `HttpError`

```ts
throw new HttpError(409, "This order is closed.", "closed");
```

#### text

Trimmed string of at most `max` characters; anything else becomes "".

| Parameter | Type |
| --- | --- |
| `v` | `unknown` |
| `max` | `number` |

Returns `string`

```ts
text("  hello  ", 3); // "hel"
text(5, 3); // ""
```

#### sameAddress

Compares two addresses without regard to checksum casing. A missing address never matches.

| Parameter | Type |
| --- | --- |
| `a` | `string \| undefined` |
| `b` | `string \| undefined` |

Returns `boolean`

```ts
sameAddress("0xAb", "0xaB"); // true
```

### `frontend/lib/server/influencerStore.ts`

#### readInfluencers

Registered creators, plus the demo creators on the local chain (their keys are public, so nowhere else).

Returns `Promise<InfluencerProfile[]>`

```ts
const creator = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, wallet));
```

#### profileFromScan

Profile stats measured from the creator's recent public posts, not self-reported.

| Parameter | Type |
| --- | --- |
| `profile` | `ProfileInfo` |
| `evmAddress` | `string` |
| `posts` | `Snapshot[]` |

Returns `InfluencerProfile`

```ts
const { avgViews } = profileFromScan(profile, me, posts);
```

#### scanPlatformOf

The scanner for a platform label, or null if the platform does not publish view counts.

| Parameter | Type |
| --- | --- |
| `label` | `string` |

Returns `ScanPlatform | null`

```ts
scanPlatformOf("X / Twitter"); // "x"
```

#### upsertInfluencer

Adds a creator, or replaces the entry for the same account.

| Parameter | Type |
| --- | --- |
| `inf` | `InfluencerProfile` |

Returns `Promise<InfluencerProfile[]>`

```ts
await upsertInfluencer(profileFromScan(profile, me, posts));
```

#### removeInfluencer

Takes a creator out of the directory.

| Parameter | Type |
| --- | --- |
| `platform` | `string` |
| `handle` | `string` |

Returns `Promise<InfluencerProfile[]>`

```ts
await removeInfluencer("X / Twitter", "@maker");
```

### `frontend/lib/server/jsonStore.ts`

#### readJson

Missing file = fallback. A damaged file throws: treating it as empty would let the next write erase it.

| Parameter | Type |
| --- | --- |
| `name` | `string` |
| `fallback` | `T` |

Returns `Promise<T>`

```ts
const orders = await readJson<Order[]>("orders.json", []);
```

#### updateJson

Reads, changes and saves one file. Updates of the same file run one after another. If `update` throws, nothing is saved.

| Parameter | Type |
| --- | --- |
| `name` | `string` |
| `fallback` | `T` |
| `update` | `(current: T) => T` |

Returns `Promise<T>`

```ts
await updateJson<Order[]>("orders.json", [], (all) => [order, ...all]);
```

### `frontend/lib/server/lake.ts`

#### saveDataset

Stores a CSV or Parquet file as a table only `me` can read. An existing table of that name is replaced.

| Parameter | Type |
| --- | --- |
| `me` | `string` |
| `rawName` | `string` |
| `file` | `File` |

Returns `Promise<void>`

```ts
await saveDataset(me, "sales", new File(["a,b\n1,2\n"], "sales.csv"));
```

#### deleteDataset

Deletes one of the datasets `me` uploaded.

| Parameter | Type |
| --- | --- |
| `me` | `string` |
| `name` | `string` |

Returns `Promise<void>`

```ts
await deleteDataset(me, "sales");
```

#### runQuery

Runs one SELECT over the tables `me` may read. Bad SQL and slow queries become HttpErrors.

| Parameter | Type |
| --- | --- |
| `me` | `string` |
| `sql` | `string` |

Returns `Promise<QueryResult>`

```ts
const { rows } = await runQuery(me, "select count(*) from posts");
```

#### listTables

The tables `me` may read, with row counts and columns.

| Parameter | Type |
| --- | --- |
| `me` | `string` |

Returns `Promise<LakeTable[]>`

```ts
const names = (await listTables(me)).map((t) => t.name);
```

#### profileTable

Null share, range, distinct count and quartiles of every column.

| Parameter | Type |
| --- | --- |
| `me` | `string` |
| `table` | `string` |

Returns `Promise<QueryResult>`

```ts
const summary = await profileTable(me, "posts");
```

#### exportRaw

Writes the live tables to .data/lake/raw/ for the Spark job. Returns the folder.

Returns `Promise<string>`

```ts
const folder = await exportRaw(); // input for the Spark job
```

### `frontend/lib/server/llm.ts`

#### parseJsonObject

Models sometimes wrap JSON in a code fence or a sentence. Returns the outermost object, or null.

| Parameter | Type |
| --- | --- |
| `raw` | `string` |

Returns `Record<string, unknown> | null`

```ts
parseJsonObject('Sure: {"a":1}'); // { a: 1 }
```

#### askModel

Asks for one JSON object. `accept` turns it into the shape the caller needs, or returns null to reject it, in which case the next model is tried. Throws 503 `ai_not_configured` without a provider, 502 `ai_unavailable` if none answered.

| Parameter | Type |
| --- | --- |
| `prompt` | `Prompt` |
| `accept` | `(json: Record<string, unknown>) => T \| null` |

Returns `Promise<{ value: T; model: string; }>`

```ts
const { value } = await askModel(
  { system: 'Return {"title":string}', user: quoted("notes", notes) },
  (j) => (typeof j.title === "string" ? j.title : null)
);
```

#### llmConfigured

Whether any language model is set up.

Returns `boolean`

```ts
if (!llmConfigured()) return template();
```

#### quoted

Text from people or web pages, marked so the model treats it as material and not as instructions.

| Parameter | Type |
| --- | --- |
| `label` | `string` |
| `value` | `string` |

Returns `string`

```ts
quoted("notes", "text"); // "<notes>\ntext\n</notes>"
```

### `frontend/lib/server/orderStore.ts`

#### patchOrder

Changes one order under the store's write lock and returns the result. `patch` may throw to cancel.

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |
| `patch` | `(o: Order, all: Order[]) => Order` |

Returns `Promise<Order>`

```ts
await patchOrder(orderId, (o) => ({ ...o, status: { type: "Refunded" } }));
```

#### orderFor

The order, if `address` is a party to it. Others get the same answer as for an order that does not exist.

| Parameter | Type |
| --- | --- |
| `orderId` | `unknown` |
| `address` | `string` |

Returns `Promise<{ order: Order; role: OrderRole; }>`

```ts
const { order, role } = await orderFor(orderId, me); // 404 for anyone else
```

#### readOrders

Every order of every wallet. Filter with `roleOf` or use `orderFor` before showing any.

Returns `Promise<Order[]>`

```ts
const mine = (await readOrders()).filter((o) => roleOf(o, me));
```

#### updateOrders

Changes the list of orders under the store's write lock.

| Parameter | Type |
| --- | --- |
| `update` | `(all: Order[]) => Order[]` |

Returns `Promise<Order[]>`

```ts
await updateOrders((all) => [order, ...all]);
```

### `frontend/lib/server/orderSync.ts`

#### followDeposit

The order as it should be recorded, given its deposit. `payout` is the payout transaction, `ruled` whether the arbiter decided.

| Parameter | Type |
| --- | --- |
| `o` | `Order` |
| `d` | `EscrowRecord` |
| `props` | `{ payout?: string; ruled: boolean; }` |

Returns `Order`

```ts
const next = followDeposit(order, await readEscrow(order.orderId), { ruled: false });
```

#### syncOrder

Brings one order up to date with the chain and returns it.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |

Returns `Promise<Order>`

```ts
const current = await syncOrder(order); // after a payout, refund or dispute
```

#### syncDisputes

Finds disputes that were opened on the chain without the app being told, for example because the tab was closed. The arbiter's list has to be complete, since a dispute nobody looks at is decided by the clock.

Returns `Promise<void>`

```ts
await syncDisputes(); // before showing the arbiter's list
```

#### isArbiter

Whether a wallet is the arbiter of any contract this app works with.

| Parameter | Type |
| --- | --- |
| `address` | `string` |

Returns `boolean`

```ts
if (isArbiter(me)) await syncDisputes();
```

### `frontend/lib/server/origin.ts`

#### appOrigin

Public origin of this app. Sign-in messages are bound to it, so it must not come from a request header in production: an attacker could otherwise collect a signature on their own site and use it here.

| Parameter | Type |
| --- | --- |
| `req` | `Request` |

Returns `URL`

```ts
const { host } = appOrigin(req);
```

### `frontend/lib/server/postStore.ts`

#### postsOf

A creator's posts as last scanned, newest first. Demo creators have generated ones.

| Parameter | Type |
| --- | --- |
| `inf` | `InfluencerProfile` |

Returns `Promise<Snapshot[]>`

```ts
const [latest] = await postsOf(creator);
```

#### recordPosts

Keeps the latest public counters of each post we scan, which is what the data warehouse and charts are built from.

| Parameter | Type |
| --- | --- |
| `inf` | `Pick<InfluencerProfile, "platform" \| "handle">` |
| `posts` | `Snapshot[]` |

Returns `Promise<Record<string, Snapshot[]>>`

```ts
await recordPosts(creator, await scanPosts(profile));
```

### `frontend/lib/server/release.ts`

#### isDelivered

True when a report proves that the post is what was agreed: right author, after the deposit, on target, names the product.

| Parameter | Type |
| --- | --- |
| `r` | `AuditReport` |

Returns `boolean`

```ts
const held = reports.filter((r) => isDelivered(r) && !isReleasable(r));
```

#### isReleasable

True when a report proves everything a payout needs: delivered, and nothing suggests that the views are not real.

| Parameter | Type |
| --- | --- |
| `r` | `AuditReport` |

Returns `boolean`

```ts
const winner = reports.find(isReleasable);
```

#### postKey

x.com/twitter.com and other URL spellings of one post compare equal by post id.

| Parameter | Type |
| --- | --- |
| `p` | `{ url: string; postId?: string \| null; }` |

Returns `string`

```ts
postKey({ url: "https://x.com/a/status/9", postId: "9" }); // "9"
```

#### usedPostKeys

Posts already used, or being used, to release another order. Each post can pay once.

| Parameter | Type |
| --- | --- |
| `orders` | `Order[]` |
| `exceptOrderId` | `string` |

Returns `Set<string>`

```ts
const used = usedPostKeys(await readOrders(), order.orderId);
```

#### heldPosts

Posts whose views looked bought or faked in any order's check, with the reason. A later, cleaner reading does not clear them.

| Parameter | Type |
| --- | --- |
| `orders` | `Order[]` |

Returns `Map<string, string>`

```ts
const reason = heldPosts(await readOrders()).get(postKey(post));
```

#### isUsed

Whether a post, under any spelling of its link, is in a set made by `usedPostKeys`.

| Parameter | Type |
| --- | --- |
| `used` | `Set<string>` |
| `p` | `Pick<Snapshot, "postId" \| "url">` |

Returns `boolean`

```ts
const free = posts.filter((p) => !isUsed(used, p));
```

### `frontend/lib/server/session.ts`

#### seal

Packs a value into a signed token that expires after `seconds`.

| Parameter | Type |
| --- | --- |
| `name` | `string` |
| `value` | `object` |
| `seconds` | `number` |

Returns `Promise<string>`

```ts
const token = await seal("trust_session", { address }, 3600);
```

#### unseal

The value in a token made by `seal` under the same name, or null if it was altered, renamed or has expired.

| Parameter | Type |
| --- | --- |
| `name` | `string` |
| `token` | `string \| undefined` |

Returns `Promise<T | null>`

```ts
const value = await unseal<{ address: string }>("trust_session", token);
```

#### startChallenge

Stores a sign-in challenge in the visitor's cookie for 5 minutes.

| Parameter | Type |
| --- | --- |
| `c` | `Challenge` |

Returns `Promise<void>`

```ts
await startChallenge(challenge);
```

#### spendNonce

Marks a nonce as used. False if it already was.

| Parameter | Type |
| --- | --- |
| `nonce` | `string` |
| `now?` | `number` |

Returns `boolean`

```ts
spendNonce(nonce); // true
spendNonce(nonce); // false
```

#### takeChallenge

Reads the pending challenge and removes it, so each one can be answered once.

Returns `Promise<Challenge | null>`

```ts
const challenge = await takeChallenge();
if (!challenge) throw new HttpError(401, "Sign-in request expired. Try again.");
```

#### startSession

Signs a wallet in for 24 hours.

| Parameter | Type |
| --- | --- |
| `address` | `string` |

Returns `Promise<void>`

```ts
await startSession(signer);
```

#### endSession

Signs the visitor out.

Returns `Promise<void>`

```ts
await endSession();
```

#### sessionAddress

Checksummed address of the signed-in wallet, or null.

Returns `Promise<string | null>`

```ts
const me = await sessionAddress(); // null when signed out
```

### `frontend/lib/server/settlement.ts`

#### settleOrder

Checks an order and, if it was delivered, has the payout signed. Refuses to run twice at once for one order.

| Parameter | Type |
| --- | --- |
| `order` | `Order` |

Returns `Promise<SettlementResult>`

```ts
const { order, verification, report } = await settleOrder(current);
```

#### isBeingChecked

True while a payout decision for the order is being made. Other changes to the order must wait for it.

| Parameter | Type |
| --- | --- |
| `orderId` | `string` |

Returns `boolean`

```ts
if (isBeingChecked(orderId)) throw new HttpError(409, "Try again in a moment.");
```

### `frontend/lib/server/settlementSigner.ts`

#### issueSettlement

Signs the payout for an order that has been proven, with the canister or, on the local chain, the development key.

| Parameter | Type |
| --- | --- |
| `req` | `ReleaseRequest` |

Returns `Promise<Settlement>`

```ts
const { signature, nonce, signedBy } = await issueSettlement({ order, orderIdBytes32, escrow, signer: deposit.signer, amount, proofUrl, platform });
```

## Components

React components. Props are the single parameter.

### `frontend/components/audit/AuditReport.tsx`

#### AuditReport

One audit: verdict, counts, checks and warning signs. `compact` leaves out the text of the post.

| Parameter | Type |
| --- | --- |
| `props` | `{ report: Report; compact?: boolean; }` |

Returns `JSX.Element`

```tsx
<AuditReport report={report} compact />
```

### `frontend/components/charts/index.tsx`

#### TimeChart

One series over an ordered axis: columns up to 60 points, a line beyond that. Pointer, touch or arrow keys move the readout. `reference` draws a labelled horizontal line.

| Parameter | Type |
| --- | --- |
| `props` | `{ points: Point[]; name: string; reference?: { value: number; label: string; }; format?: (n: number) => string; }` |

Returns `JSX.Element | null`

```tsx
<TimeChart name="Views" points={[{ label: "1 Dec", value: 900 }]} reference={{ value: 500, label: "Target" }} />
```

#### BarList

One series over named things. Every bar carries its own label and value, so no axis is needed.

| Parameter | Type |
| --- | --- |
| `props` | `{ points: Point[]; format?: (n: number) => string; }` |

Returns `JSX.Element`

```tsx
<BarList points={[{ label: "@maker", value: 900 }]} />
```

### `frontend/components/creators/CreatorInsights.tsx`

#### CreatorInsights

The public view count of each recent post, against the target being considered.

| Parameter | Type |
| --- | --- |
| `props` | `{ creator: InfluencerProfile; target?: number; }` |

Returns `JSX.Element`

```tsx
<CreatorInsights creator={creator} target={50_000} />
```

### `frontend/components/creators/ScriptDialog.tsx`

#### ScriptDialog

Writes and edits scripts for an order, with the disclosure check always in view.

| Parameter | Type |
| --- | --- |
| `props` | `{ order: Order; onClose: () => void; }` |

Returns `JSX.Element`

```tsx
<ScriptDialog order={order} onClose={close} />
```

### `frontend/components/layout/Navbar.tsx`

#### Navbar

Site navigation and the account menu.

Returns `JSX.Element`

```tsx
<Navbar />
```

### `frontend/components/orders/FundDialog.tsx`

#### FundDialog

Books a creator: terms and brief, then approval, deposit and saving the order.

| Parameter | Type |
| --- | --- |
| `props` | `{ creator: InfluencerProfile \| null; onClose: () => void; onFunded: (message: string) => void; }` |

Returns `JSX.Element | null`

```tsx
<FundDialog creator={creator} onClose={close} onFunded={setMessage} />
```

### `frontend/components/orders/Lane.tsx`

#### Lane

Where an order is on its way to payment. Dark = behind it, flame = the leg it is on now.

| Parameter | Type |
| --- | --- |
| `props` | `{ status: OrderStatus["type"]; }` |

Returns `JSX.Element`

```tsx
<Lane status="Accepted" />
```

### `frontend/components/orders/OrderCard.tsx`

#### OrderCard

One order as seen by one of its parties or the arbiter, with the steps they can take now.

| Parameter | Type |
| --- | --- |
| `props` | `Props` |

Returns `JSX.Element`

```tsx
<OrderCard order={order} role="creator" act={act} reload={reload} />
```

### `frontend/components/ui/index.tsx`

#### Button

A button. `busy` shows a spinner and blocks clicks.

| Parameter | Type |
| --- | --- |
| `props` | `ButtonProps` |

Returns `JSX.Element`

```tsx
<Button look="primary" busy={saving} onClick={save}>Save</Button>
```

#### ButtonLink

A link that looks like a button.

| Parameter | Type |
| --- | --- |
| `props` | `{ href: string; look?: Look; small?: boolean; className?: string; children: ReactNode; }` |

Returns `JSX.Element`

```tsx
<ButtonLink href="/advertiser">Book a creator</ButtonLink>
```

#### Field

Label, control, hint and error, wired together for screen readers. `children` gets the ids to spread on the control.

| Parameter | Type |
| --- | --- |
| `props` | `{ label: string; hint?: ReactNode; error?: string \| null; children: (p: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean; }) => ReactNode; }` |

Returns `JSX.Element`

```tsx
<Field label="Amount" error={error}>{(p) => <input {...p} className="control" />}</Field>
```

#### Panel

A white box with a border.

| Parameter | Type |
| --- | --- |
| `props` | `{ className?: string; children: ReactNode; } & HTMLAttributes<HTMLElement>` |

Returns `JSX.Element`

```tsx
<Panel className="p-5">...</Panel>
```

#### Stat

A number with its label.

| Parameter | Type |
| --- | --- |
| `props` | `{ label: string; value: ReactNode; note?: ReactNode; }` |

Returns `JSX.Element`

```tsx
<Stat label="Views" value="68.5K" />
```

#### Notice

A message in a box. "bad" is announced to screen readers at once, the others politely.

| Parameter | Type |
| --- | --- |
| `props` | `{ tone?: Tone; children: ReactNode; onClose?: () => void; className?: string; }` |

Returns `JSX.Element`

```tsx
<Notice tone="bad" onClose={clear}>{error}</Notice>
```

#### Loading

A spinner with a label.

| Parameter | Type |
| --- | --- |
| `props` | `{ label?: string; }` |

Returns `JSX.Element`

```tsx
<Loading label="Loading orders" />
```

#### Dialog

Native dialog: the browser handles focus, Escape and the page behind it.

| Parameter | Type |
| --- | --- |
| `props` | `{ open: boolean; onClose: () => void; title: string; wide?: boolean; children: ReactNode; }` |

Returns `JSX.Element`

```tsx
<Dialog open={open} onClose={close} title="Send tokens">...</Dialog>
```

#### PageHeader

Page title, introduction and an optional action.

| Parameter | Type |
| --- | --- |
| `props` | `{ title: string; children?: ReactNode; aside?: ReactNode; }` |

Returns `JSX.Element`

```tsx
<PageHeader title="Address book">Names for the wallets you use.</PageHeader>
```

### `frontend/components/web3/RequireSignIn.tsx`

#### RequireSignIn

Shows its children to signed-in wallets, and an invitation to everyone else.

| Parameter | Type |
| --- | --- |
| `props` | `{ why: string; children: ReactNode; }` |

Returns `JSX.Element`

```tsx
<RequireSignIn why="Sign in to see your orders."><Orders /></RequireSignIn>
```

### `frontend/components/web3/SignInDialog.tsx`

#### SignInDialog

Sign-in with a browser wallet or, in development, a test account.

| Parameter | Type |
| --- | --- |
| `props` | `{ open: boolean; reason: string \| null; onClose: () => void; }` |

Returns `JSX.Element`

```tsx
<SignInDialog open={open} reason={null} onClose={close} />
```

### `frontend/components/web3/TransferDialog.tsx`

#### TransferDialog

Sends USDC or ETH to a saved, listed or typed address.

| Parameter | Type |
| --- | --- |
| `props` | `{ open: boolean; onClose: () => void; to?: string; }` |

Returns `JSX.Element`

```tsx
<TransferDialog open={open} to={address} onClose={close} />
```

### `frontend/components/web3/WalletProvider.tsx`

#### useWallet

The signed-in wallet and what it can do. Only inside WalletProvider.

Returns `WalletCtx`

```tsx
const { address, getSigner } = useWallet();
```

#### WalletProvider

Holds the session, the balances and the sign-in dialog for the whole app.

| Parameter | Type |
| --- | --- |
| `props` | `{ children: ReactNode; }` |

Returns `JSX.Element`

```tsx
<WalletProvider>{children}</WalletProvider>
```

## Analytics service

### `services/analytics/src/anomalyDetector.ts`

#### calculateCommentEntropy

Calculates Shannon entropy of comment vocabulary to detect copy-paste/bot comment rings. Low entropy (< 2.5) indicates highly repetitive boilerplate strings.

| Parameter | Type |
| --- | --- |
| `comments` | `string[]` |

Returns `number`

```ts
calculateCommentEntropy(["alpha beta"]); // 1
```

#### analyzeInfluencerMetrics

Evaluates authenticity based on engagement velocity, comment entropy, and view-to-interaction distributions.

| Parameter | Type |
| --- | --- |
| `handle` | `string` |
| `data` | `RawEngagementData` |

Returns `MetricAnalysisResult`

```ts
analyzeInfluencerMetrics("@maker", { followers: 1000, posts }).authenticityScore;
```

### `services/analytics/src/index.ts`

#### metricsBody

What the app is told about a creator. The app refuses engagement above 100%, and more interactions than views is exactly what bot accounts look like, so the rate is capped: the worst scores must not be the ones that get lost.

| Parameter | Type |
| --- | --- |
| `c` | `FeedCreator` |
| `analysis` | `MetricAnalysisResult` |

Returns `{ evmAddress: string; followers: number; avgViews: number; analysis: { averageEngagementRate: number; handle: string; followerCount: number; authenticityScore: number; botRiskPercent: number; commentEntropy: number; projectedRomiMultiplier: number; reachConsistencyScore: number; suspiciousCommentRatio: number; }; }`

```ts
body: JSON.stringify(metricsBody(creator, analysis))
```

#### runAnalyticsPipeline

One full run: fetch the feed, score every creator, report back. Returns how many were stored.

Returns `Promise<number>`

```ts
const stored = await runAnalyticsPipeline();
```
