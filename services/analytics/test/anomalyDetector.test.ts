import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeInfluencerMetrics, calculateCommentEntropy, RawEngagementData } from "../src/anomalyDetector";

type Post = RawEngagementData["posts"][number];
const post = (over: Partial<Post> = {}): Post => ({ views: 45_000, likes: 1_800, reposts: 250, comments: [], ...over });
const score = (posts: Post[], followers = 100_000) => analyzeInfluencerMetrics("@c", { followers, posts });
const said = (...texts: string[]) => texts.map((text) => ({ text }));

test("varied comments have high entropy and copied ones have low entropy", () => {
  const varied = calculateCommentEntropy([
    "This is a great protocol architecture",
    "Escrow contracts on EVM with ICP state machines make total sense",
    "How does the threshold signature verification compare to oracles?",
  ]);
  assert.ok(varied > 3, `${varied}`);
  assert.ok(calculateCommentEntropy(["dm for promo", "dm for promo", "dm for promo"]) < 2);
});

test("entropy of nothing, of short words and of one repeated word is zero", () => {
  assert.equal(calculateCommentEntropy([]), 0);
  assert.equal(calculateCommentEntropy(["a b !!", ""]), 0);
  assert.equal(calculateCommentEntropy(["wow wow", "WOW!"]), 0);
  assert.equal(calculateCommentEntropy(["alpha beta"]), 1);
});

test("an ordinary creator scores high with low bot risk", () => {
  const m = score([post({ comments: said("Awesome project breakdown", "Waiting to test this on Sepolia") })]);
  assert.ok(m.authenticityScore >= 80 && m.botRiskPercent <= 25, JSON.stringify(m));
});

test("spam comments and impossible engagement score low with high bot risk", () => {
  const m = score([post({ views: 2_000, likes: 1_900, reposts: 2_500, comments: [{ text: "telegram group link in bio", isSuspectedBot: true }, { text: "crypto promo dm" }] })]);
  assert.equal(m.suspiciousCommentRatio, 1);
  assert.ok(m.botRiskPercent > 30 && m.authenticityScore < 40, JSON.stringify(m));
});

test("a creator without readable comments is not punished for it", () => {
  const m = score([post({ replies: 40 })]);
  assert.deepEqual([m.commentEntropy, m.suspiciousCommentRatio, m.authenticityScore], [3, 0, 95]);
});

test("engagement counts replies when comment texts are missing, and followers when views are", () => {
  assert.equal(score([post({ views: 1_000, likes: 10, reposts: 0, replies: 10 })]).averageEngagementRate, 2);
  assert.equal(score([post({ views: 0, likes: 10, reposts: 0 })], 1_000).averageEngagementRate, 1);
  assert.equal(score([post({ views: 0, likes: 1, reposts: 0 })], 0).averageEngagementRate, 100, "no division by zero");
});

test("steady reach is more consistent than one lucky post, and scores stay inside their ranges", () => {
  const steady = score([post(), post(), post()]);
  const spiky = score([post({ views: 100 }), post({ views: 100 }), post({ views: 5_000_000 })]);
  assert.equal(steady.reachConsistencyScore, 100);
  assert.ok(spiky.reachConsistencyScore < steady.reachConsistencyScore);
  for (const m of [steady, spiky]) assert.ok(m.authenticityScore >= 10 && m.authenticityScore <= 99 && m.botRiskPercent >= 1 && m.botRiskPercent <= 90 && m.reachConsistencyScore >= 20);
});

test("a creator without posts gets the neutral default", () => {
  assert.deepEqual([score([]).averageEngagementRate, score([]).authenticityScore], [0, 70]);
});
