# Features

Three features were proposed because each closes a gap that cost one side of a deal money ([audit #10 to #13](AUDIT.md#high)). The first two were decided and
built on 24 December 2026. What was left out of them is listed here. The third is still a proposal.

| | Feature | State | Left to do |
| --- | --- | --- | --- |
| 1 | Delivery checks against the brief | Built: the product's name | About 3 days |
| 2 | Disputes that end | Built: arbiter, dates, contract version 2 | About 1 week, and a contract audit |
| 3 | Milestone payments | Proposed | Large, about 3 weeks |

Times are for one developer who knows the code.

---

## 1. Delivery checks against the brief

**Built.** A post must contain the product's name. `namesProduct` in `lib/audit/analyze.ts` decides, `isDelivered` in `lib/server/release.ts` requires it, and
the creator reads it on the order before accepting. Scripts written by the app always contain it.

**Not built**, in order of use:

1. *Check a draft first.* `POST /api/orders/{id}/check-draft` with `{ text }`, answered by the same function as the payout, and shown in the script dialog.
2. *Require the link, tag or hashtag*, chosen at booking and stored in `CampaignTerms`, so that later changes never affect existing orders. X replaces links
   with `t.co`, so the first redirect has to be read, and only from `t.co`.
3. *Names that are only spoken or shown* in a video are not found, because only its title and description are read. The arbiter decides those today.

## 2. Disputes that end

**Built.** The rules are in the [README](../README.md#architecture): one dispute for each side, 14 days for the arbiter, then the normal rules again. The contract
holds the money and the dates, `lib/server/orderSync.ts` copies the outcome, and `app/arbiter/` is the arbiter's page.

It differs from the proposal in three ways. The arbiter sends a transaction instead of signing a message, which needs no second key format. The money goes to one
side, not in parts. And when the arbiter is late the evidence counts instead of half each, because a split would reward a dispute without grounds.

**Not built:**

1. *An audit of the contract by someone outside the project.* Before it holds real money.
2. *Sign-in for multisig wallets* (EIP-1271), so that two of three people can be the arbiter and still use the page.
3. *Reminders* before the 14 days are over. Needs the [background worker](REFACTORING.md#4-scan-in-the-background).
4. *A fee for the losing side*, so that blocking a payout costs something. Today it costs only the gas.
5. *Published rules.* Somebody has to be the arbiter, and holding that role may have legal consequences.

---

## 3. Milestone payments

### Problem

Payment is all or nothing and depends on one reading. A post that reaches 48,000 of 50,000 views earns nothing. A post that reaches 50,000 with bought views earns everything, and it does not matter that the platform removes them a day later.

### User story

> As a **creator**, I want to be paid in steps as views grow, so that a near miss is not worth nothing.
>
> As an **advertiser**, I want to pay only for views that last, so that views bought for an hour are wasted money.

Accepted when: an order can have up to five steps; each pays once; a step counts only after its views have held for 24 hours; whatever was not earned goes back after the deadline.

### Technical design

**Contract**, as version 3, for new agreements only:

```solidity
mapping(bytes32 => uint256) public released; // per order, always <= amount

/// ReleaseMilestone(bytes32 orderId, address influencer, uint256 totalEarned, uint256 nonce)
/// Pays totalEarned minus what was already paid.
function releaseUpTo(bytes32 orderId, uint256 totalEarned, uint256 nonce, bytes calldata signature) external;
```

Signing the *total* earned, not the step, makes vouchers safe to lose, repeat or use out of order: an old one pays nothing. The refund returns `amount - released`.

**Data.**

```ts
interface Milestone {
  views: number; // increasing
  shareBps: number; // of the whole amount; all steps add up to 10,000
  reachedAt?: number; // first reading at or above `views`
  paidAt?: number;
}
interface CampaignTerms {
  milestones?: Milestone[]; // missing: one step at targetViews
}
```

plus a table of readings, one row per post and scan, filled by the [background scanner](REFACTORING.md#4-scan-in-the-background).

**Logic.** A step is earned when every reading for 24 hours, at least four of them, is at or above its views. If the count falls below, `reachedAt` is cleared and the wait starts again.

**API.** `POST /api/orders` accepts `milestones`. `POST /api/verify-release` returns `{ earnedBps, next: { views, holdsUntil } }`. New: `GET /api/orders/{id}/progress` with the readings for a chart.

**Modules.** `lib/server/milestones.ts` as a pure function from readings and terms to `earnedBps`. `releaseUpTo` in `chain.ts`. `ReleaseMilestone` in `evm.rs`. `TimeChart` can already draw the readings.

### Implementation plan

1. `milestones.ts` with tests, before anything calls it.
2. Store readings from the scanner. Useful by itself: it feeds the audit's view history.
3. `releaseUpTo`, and refund and dispute that count what was already paid, in a new contract version. Best before the outside audit, so that one audit covers both.
4. The new digest in the canister and the development signer, tied together by a shared test value.
5. Steps in the booking form, with "one step" as the default and presets such as 25/25/50.
6. Progress chart and "collect what you have earned" on the order card.

### Test plan

- *Unit:* exactly at the views, held for 23:59 and 24:00, a dip in the middle, a gap in the readings, two steps passed at once, rounding with 3 steps and 1 raw unit.
- *Contract:* vouchers in every order, repeated, and for more than the deposit; refund after a partial payout; the sum paid out never exceeds the deposit.
- *Integration:* two steps reached and collected, the third missed, the rest refunded.
- *Load:* 500 creators scanned within one 15-minute round.

### Complexity: large

About 3 weeks. The main risk is the scanner: if it stops, nobody earns anything. It needs an alert, and a rule that extends the deadline by the time it was down.
