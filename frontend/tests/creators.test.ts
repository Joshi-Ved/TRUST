import { ADVERTISER, call, CREATOR, json, mockFetch, quietly, restoreFetch, signedInAs, STRANGER } from "./helpers/app";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { Actor } from "@dfinity/agent";
import { Principal } from "@dfinity/principal";
import { GET as feed } from "../app/api/analytics/feed/route";
import { POST as metrics } from "../app/api/analytics/metrics/route";
import { DELETE as leave, GET as directory, POST as register } from "../app/api/influencers/route";
import { GET as posts } from "../app/api/influencers/posts/route";
import { GET as preview } from "../app/api/influencers/preview/route";
import { normHandle, ownershipCode } from "../lib/creatorRegistration";
import { canisterStatus } from "../lib/server/canisterBridge";
import { demoPosts } from "../lib/server/demoPosts";
import { profileFromScan, readInfluencers, scanPlatformOf, upsertInfluencer } from "../lib/server/influencerStore";
import { readJson, updateJson } from "../lib/server/jsonStore";
import { postsOf, recordPosts } from "../lib/server/postStore";
import { DEMO_INFLUENCERS } from "../lib/icp-agent";

const realCreateActor = Actor.createActor;
beforeEach(async () => {
  (globalThis as any).__trustHits?.clear();
  await updateJson("influencers.json", [], () => []);
});
afterEach(() => {
  restoreFetch();
  Actor.createActor = realCreateActor;
  delete process.env.ICP_CANISTER_ID;
  delete process.env.ICP_OPERATOR_SEED_HEX;
});

/** An X account with this bio and three posts. */
const account = (handle: string, bio: string) =>
  mockFetch((url) =>
    url.includes("/statuses")
      ? json({ results: [1, 2, 3].map((id) => ({ type: "status", id, url: `https://x.com/${handle}/status/${id}`, text: `gm builders shipping onchain defi wallet number ${id}`, created_timestamp: 1_800_000_000 + id, views: 1000 * id, likes: 30 * id, reposts: 1, replies: 1, author: { screen_name: handle, followers: 50 } })) })
      : json({ user: { screen_name: handle, name: "N", followers: 50, description: bio } })
  );
const join = (handle: string, niche?: string) => call(register, { body: { platform: "x", handle, niche } });
const registered = async () => (await readInfluencers()).filter((i) => i.registered);

test("the ownership code is long enough that nobody can generate a wallet with the same one", () => {
  const code = ownershipCode(ADVERTISER);
  assert.match(code, /^TRUST-[0-9A-F]{20}$/);
  assert.equal(ownershipCode(ADVERTISER.toLowerCase()), code);
  assert.notEqual(ownershipCode(STRANGER), code);
});

test("handles are read from names and links", () => {
  for (const h of ["a_b", "@a_b", " https://x.com/a_b?s=1 ", "https://www.youtube.com/@a_b/videos"]) assert.equal(normHandle(h), "a_b", h);
});

test("a creator who shows the code is listed with measured numbers", async () => {
  assert.equal((await join("maker")).status, 401);
  await signedInAs(STRANGER);
  account("maker", "no code here");
  assert.deepEqual((await join("maker")).data.code, "code_missing");
  account("maker", `hi ${ownershipCode(STRANGER).toLowerCase()}`);
  const { status, data } = await join("@maker");
  assert.equal(status, 200, JSON.stringify(data));
  assert.deepEqual([data.handle, data.evmAddress, data.avgViews, data.engagementRateBps, data.niche], ["@maker", STRANGER, 2000, 300, "crypto"]);
  assert.ok((await call(directory)).data.some((i: any) => i.handle === "@maker"));
  assert.equal((await postsOf(data)).length, 3);
  assert.equal((await call(leave, { method: "DELETE" })).status, 200);
  assert.equal((await call(leave, { method: "DELETE" })).status, 404);
});

test("another wallet's code does not hand over an account", async () => {
  await signedInAs(STRANGER);
  account("maker", ownershipCode(STRANGER));
  await join("maker");
  await signedInAs(CREATOR);
  assert.notEqual((await join("maker")).status, 200);
  assert.equal((await registered())[0].evmAddress, STRANGER);
});

test("one wallet stands for one creator, even when two registrations arrive together", async () => {
  const base = { ...DEMO_INFLUENCERS[0], demo: undefined, evmAddress: STRANGER, registered: { addedAt: 1, profileUrl: "u", scannedAt: 1, postsSampled: 1 } };
  const results = await Promise.allSettled([upsertInfluencer({ ...base, handle: "@one" }), upsertInfluencer({ ...base, handle: "@two" })]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((await registered()).length, 1);
  await signedInAs(STRANGER);
  account("three", ownershipCode(STRANGER));
  assert.match((await join("three")).data.error, /already belongs to/);
});

test("platforms without public view counts and unreadable profiles are refused with a reason", async () => {
  await signedInAs(STRANGER);
  assert.equal((await call(register, { body: { platform: "tiktok", handle: "a" } })).status, 400);
  mockFetch(() => json({ code: 404 }));
  assert.match((await join("ghost")).data.error, /No public X profile/);
  assert.equal((await call(preview, { path: "/x?platform=tiktok&handle=a" })).status, 400);
  assert.equal((await call(preview, { path: "/x?platform=x&handle=ghost" })).status, 422);
});

test("the preview shows measured numbers and writing style without registering anyone", async () => {
  await signedInAs(STRANGER);
  account("maker", "");
  const { data } = await call(preview, { path: "/x?platform=x&handle=maker" });
  assert.deepEqual([data.handle, data.medianViews, data.postsSampled, data.detectedNiche], ["maker", 2000, 3, "crypto"]);
  assert.ok(data.style.length > 0);
  assert.equal((await registered()).length, 0);
});

test("scanned numbers ignore posts without views, and an empty profile gives zeros instead of NaN", () => {
  const p = { platform: "x" as const, handle: "h", name: null, followers: null, profileUrl: "u", bio: "" };
  const empty = profileFromScan(p, STRANGER, []);
  assert.deepEqual([empty.avgViews, empty.engagementRateBps, empty.botScorePct, empty.followers], [0, 0, 0, 0]);
  const s = demoPosts(DEMO_INFLUENCERS[0], "t").slice(0, 2);
  const two = profileFromScan(p, STRANGER, [{ ...s[0], views: 10, likes: null }, { ...s[1], views: 20, likes: 3 }, { ...s[1], views: null }]);
  assert.deepEqual([two.avgViews, two.engagementRateBps], [15, 1000]);
  assert.equal(scanPlatformOf("TikTok"), null);
});

test("creator charts serve demo posts without links, and unknown wallets get 404", async () => {
  const { data } = await call(posts, { path: `/x?address=${CREATOR}` });
  assert.equal(data.simulated, true);
  assert.equal(data.posts.length, 20);
  assert.ok(data.posts.every((p: any) => p.url === null));
  assert.equal((await call(posts, { path: "/x?address=0x0" })).status, 404);
});

test("demo creators exist only on the local chain in development", async () => {
  const env = process.env as Record<string, string | undefined>;
  assert.ok((await readInfluencers()).some((i) => i.demo));
  const was = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    assert.equal((await readInfluencers()).length, 0);
  } finally {
    env.NODE_ENV = was;
  }
});

test("the post store keeps the latest reading of each post, newest first, up to 200", async () => {
  const inf = { ...DEMO_INFLUENCERS[0], demo: undefined, handle: "@store" };
  const [p] = demoPosts(DEMO_INFLUENCERS[0], "t");
  await recordPosts(inf, Array.from({ length: 205 }, (_, i) => ({ ...p, postId: String(i), postedAt: i })));
  await recordPosts(inf, [{ ...p, postId: "204", postedAt: 204, views: 7 }]);
  const all = await postsOf(inf);
  assert.deepEqual([all.length, all[0].postId, all[0].views], [200, "204", 7]);
});

test("a damaged data file stops writes instead of being replaced by an empty one", async () => {
  const { writeFile, mkdir } = await import("fs/promises");
  const { DATA_DIR } = await import("../lib/server/jsonStore");
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(`${DATA_DIR}/broken.json`, "{oops");
  await assert.rejects(readJson("broken.json", {}), /not valid JSON/);
  await assert.rejects(updateJson("broken.json", {}, () => ({})), /not valid JSON/);
  assert.deepEqual(await readJson("missing.json", { a: 1 }), { a: 1 });
  const adds = Array.from({ length: 20 }, () => updateJson("count.json", { n: 0 }, (c) => ({ n: c.n + 1 })));
  await Promise.all(adds);
  assert.deepEqual(await readJson("count.json", {}), { n: 20 }, "concurrent updates all count");
});

const analysis = { averageEngagementRate: 5, authenticityScore: 90, botRiskPercent: 4, commentEntropy: 3, projectedRomiMultiplier: 2 };
async function member() {
  await signedInAs(STRANGER);
  account("maker", ownershipCode(STRANGER));
  await join("maker");
}

test("analytics results are stored on the creator, and impossible numbers are refused", async () => {
  await member();
  const ok = await call(metrics, { body: { evmAddress: STRANGER, followers: 60, avgViews: 1234.4, analysis } });
  assert.deepEqual([ok.status, ok.data.followers, ok.data.avgViews, ok.data.engagementRateBps, ok.data.verified.authenticityScore], [200, 60, 1234, 500, 90]);
  const { result } = await quietly(async () => {
    const seen = [];
    for (const [k, v] of [["authenticityScore", 101], ["botRiskPercent", -1], ["averageEngagementRate", "5"], ["commentEntropy", null]] as const) seen.push((await call(metrics, { body: { evmAddress: STRANGER, followers: 1, analysis: { ...analysis, [k]: v } } })).status);
    return seen;
  });
  assert.deepEqual(result, [400, 400, 400, 400]);
  assert.equal((await call(metrics, { body: { evmAddress: ADVERTISER, followers: 1, analysis } })).status, 404);
  assert.equal((await call(metrics, { body: { followers: 1 } })).status, 400);
});

test("the analytics feed lists every registered creator, and one failing scan does not stop the others", async () => {
  await member();
  const good = await call(feed);
  assert.deepEqual(good.data.creators.map((c: any) => [c.handle, c.posts.length, c.error]), [["@maker", 3, undefined]]);
  mockFetch(() => new Response("", { status: 404 }));
  const bad = await call(feed);
  assert.deepEqual([bad.status, bad.data.creators[0].posts, bad.data.creators[0].error], [200, [], "api.fxtwitter.com responded 404"]);
});

test("canister numbers are laid over the directory, and its errors are not shown to visitors", async () => {
  Object.assign(process.env, { ICP_CANISTER_ID: "aaaaa-aa", ICP_OPERATOR_SEED_HEX: "a".repeat(64) });
  const synced: any[] = [];
  let fail = false;
  Actor.createActor = (() => ({
    upsert_influencer: async (...a: any[]) => (synced.push(a), fail ? { Err: "host 10.0.0.1 said no" } : { Ok: true }),
    list_influencers: async () => [{ principal: Principal.anonymous(), evm_address: STRANGER.toLowerCase(), handle: "@maker", platform: "X / Twitter", followers: 999n, avg_views: 1n, engagement_rate_bps: 77, bot_score_pct: 5 }],
    get_evm_signer_address: async () => { throw new Error("unreachable"); },
  })) as any;
  await member();
  assert.equal(synced.length, 1);
  const mine = async () => (await call(directory)).data.find((i: any) => i.handle === "@maker");
  assert.deepEqual([(await mine()).followers, (await mine()).engagementRateBps, (await mine()).canisterSync.ok], [999, 77, true]);
  fail = true;
  const { result } = await quietly(() => join("maker"));
  assert.equal(result.data.canisterSync.ok, false);
  assert.doesNotMatch(JSON.stringify(result.data), /10\.0\.0\.1/);
  assert.match((await canisterStatus() as any).error, /unreachable/);
});

test("a malformed operator seed is reported, not used", async () => {
  assert.deepEqual(await canisterStatus(), { configured: false });
  Object.assign(process.env, { ICP_CANISTER_ID: "aaaaa-aa", ICP_OPERATOR_SEED_HEX: "abcd" });
  assert.match((await canisterStatus() as any).error, /32 bytes/);
});
