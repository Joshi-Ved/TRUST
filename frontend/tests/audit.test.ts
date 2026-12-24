import { ADVERTISER, call, CREATOR, json, mockFetch, restoreFetch, signedInAs, STRANGER } from "./helpers/app";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { GET as reports, POST as audit } from "../app/api/audit/route";
import { anomalyFlags, buildReport, hasHashtag, namesProduct } from "../lib/audit/analyze";
import { crawl, getTextWithRetry, parseTarget } from "../lib/audit/fetchers";
import { fetchProfile, scanPosts } from "../lib/audit/profile";
import { snapshotHistory, saveReport } from "../lib/audit/store";
import type { Snapshot } from "../lib/audit/types";
import { updateOrders } from "../lib/server/orderStore";
import { isReleasable } from "../lib/server/release";

beforeEach(() => (globalThis as any).__trustHits?.clear());
afterEach(restoreFetch);
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  fetchedAt: 1_000_000, platform: "x", source: "test", url: "https://x.com/a/status/1", postId: "1", author: "a", authorFollowers: 1_000, text: "hello #ad", postedAt: 500, views: 10_000, likes: 300, reposts: 20, replies: 10, ...over,
});
const codes = (s: Snapshot, history: Snapshot[] = []) => anomalyFlags(s, history).map((f) => f.code);
const terms = { url: "https://x.com/a/status/1", expectedHandle: "@A", orderCreatedAt: 400, targetViews: 10_000 };
const [open, plainSnap] = [terms, snap];

test("anomaly signs appear exactly past their thresholds", () => {
  assert.deepEqual(codes(snap()), []);
  assert.deepEqual(codes(snap({ likes: 1_500 })), [], "15% is still accepted");
  assert.deepEqual(codes(snap({ likes: 1_501 })), ["LIKE_RATIO_HIGH"]);
  assert.deepEqual(codes(snap({ likes: 4, reposts: 0, replies: 0 })), ["LIKE_RATIO_LOW"]);
  assert.deepEqual(codes(snap({ reposts: 301 })), ["REPOST_RATIO"]);
  assert.deepEqual(codes(snap({ replies: 181 })), ["REPLY_RATIO"]);
  assert.deepEqual(codes(snap({ authorFollowers: 2_000_000 })), ["LOW_REACH"]);
  assert.deepEqual(codes(snap({ views: 300_000, likes: 9_000, authorFollowers: 5_000 })), ["BOOSTED"]);
  assert.deepEqual(codes(snap({ views: 999, likes: 999 })), [], "too few views to judge");
  assert.deepEqual(codes(snap({ views: null })), []);
});

test("a falling or jumping view count is noticed against the previous reading", () => {
  const before = snap({ views: 20_000, fetchedAt: 1_000_000 - 3_600_000 });
  assert.deepEqual(codes(snap({ views: 19_000, likes: 600 }), [before]), []);
  assert.deepEqual(codes(snap({ views: 18_999, likes: 600 }), [before]), ["COUNT_DROPPED"]);
  assert.deepEqual(codes(snap({ views: 60_001, likes: 2_000 }), [before]), ["VIEW_SPIKE"]);
  assert.deepEqual(codes(snap({ views: 60_001, likes: 2_000 }), [{ ...before, fetchedAt: 1_000_000 - 25 * 3_600_000 }]), []);
});

test("the report never says there are no warning signs when it lists some", () => {
  const r = buildReport(terms, snap({ views: 1_000_000, likes: 10, reposts: 40, authorFollowers: 100 }), []);
  assert.ok(r.flags.length >= 2);
  assert.doesNotMatch(r.summary, /No manipulation/);
  assert.deepEqual([r.verdict, r.summary], ["flagged", "Issues found: like ratio low; repost ratio."]);
  const mild = buildReport(terms, snap({ authorFollowers: 2_000_000 }), []);
  assert.deepEqual([mild.verdict, /1 warning sign found/.test(mild.summary)], ["verified", true], "few views for the following says nothing about the views");
  assert.match(buildReport(terms, snap(), []).summary, /10,000 views\. No manipulation signals detected\./);
});

test("a payout needs author, date, target and product proven, and views that look real", () => {
  const terms = { ...open, requirements: { productName: "Acme" } };
  const snap = (over: Partial<Snapshot> = {}) => plainSnap({ text: "Acme is great #ad", ...over });
  assert.equal(isReleasable(buildReport(terms, snap(), [])), true);
  assert.equal(isReleasable(buildReport(open, snap(), [])), false, "an order without a product to look for");
  for (const over of [{ author: null }, { author: "b" }, { postedAt: null }, { postedAt: 399 }, { views: 9_999 }, { views: null }, { likes: 5_000 }, { likes: 4, reposts: 0, replies: 0 }, { reposts: 301 }, { text: "great #ad" }, { text: "Acmeology" }]) {
    assert.equal(isReleasable(buildReport(terms, snap(over), [])), false, JSON.stringify(over));
  }
  assert.equal(isReleasable(buildReport({ url: terms.url }, snap(), [])), false, "a report without terms proves nothing");
  assert.equal(isReleasable(buildReport(terms, null, [], "gone")), false);
});

test("requirements, claims and a swapped post are each checked", () => {
  const r = buildReport({ ...terms, claimedViews: 12_000, requirements: { hashtags: ["ad"], mentions: ["acme"], links: ["https://acme.test"], productName: "Acme" } }, snap(), [snap({ postId: "2" })]);
  const failed = r.checks.filter((c) => c.pass === false).map((c) => c.id);
  assert.deepEqual(failed, ["mention:acme", "link:https://acme.test", "product", "claim", "same-post"]);
  assert.equal(buildReport({ ...terms, claimedViews: 5 }, snap({ views: null }), []).checks.find((c) => c.id === "claim")?.pass, null);
  assert.equal(hasHashtag("see #trust_bc!", "#trust_bc"), true);
  assert.equal(hasHashtag("see #trust_bcx", "trust_bc"), false);
  assert.equal(hasHashtag("see #a.b", "axb"), false);
});

test("a product is found as a whole name, in any case, also as a tag or in another script", () => {
  const found: [string, string][] = [["I use ACME daily", "Acme"], ["Acme's new thing", "acme"], ["try #AcmeCloud!", "Acme Cloud"], ["acme-cloud is live", "Acme Cloud"], ["@acme_cloud", "Acme Cloud"], ["Acme\u00a0Cloud", "Acme Cloud"], ["learn C++ now", "C++"], ["кофе Лавка рядом", "лавка"], ["v2.0/beta out", "v2.0/beta"]];
  for (const [text, product] of found) assert.equal(namesProduct(text, product), true, `${product} in ${text}`);
  const missing: [string, string][] = [["Acmeology", "Acme"], ["my acme2", "Acme"], ["Acme and the Cloud", "Acme Cloud"], ["axb", "a.b"], ["", "Acme"], ["anything", ""], ["anything", " - "]];
  for (const [text, product] of missing) assert.equal(namesProduct(text, product), false, `${product} in ${text}`);
});

test("auditing a post again after a jump does not hide the jump", async () => {
  const hour = 3_600_000;
  const at = (h: number, views: number) => snap({ postId: "88", url: "https://x.com/a/status/88", fetchedAt: 1e9 + h * hour, views, likes: views * 0.03 });
  const save = (s: Snapshot) => saveReport(buildReport({ url: s.url }, s, []));
  await save(at(0, 2_000));
  await save(at(100, 2_050)); // unchanged for days, so the last quiet reading has to be kept as well
  for (let i = 0; i < 40; i++) await save(at(101 + i / 60, 90_000 + i));
  const now = at(102, 90_100);
  const history = (await snapshotHistory())(now);
  assert.deepEqual(history.map((s) => s.views), [2_000, 2_050, 90_000, 90_039]);
  assert.deepEqual(codes(now, history), ["VIEW_SPIKE"]);
});

test("the report hash changes with its content and does not depend on the server's language", () => {
  const { reportHash, id } = buildReport(terms, snap(), []);
  assert.equal(id, reportHash.slice(0, 18));
  assert.notEqual(buildReport(terms, snap({ views: 10_001 }), []).reportHash, reportHash);
  assert.match(buildReport({ ...terms, targetViews: 1_000_000 }, snap({ views: 1_000_000, likes: 30_000 }), []).summary, /1,000,000/);
});

test("earlier readings are found under any link to the same post, and are capped", async () => {
  for (let i = 0; i < 25; i++) await saveReport(buildReport({ url: "https://twitter.com/a/status/77?s=20" }, snap({ postId: "77", url: "https://twitter.com/a/status/77", fetchedAt: i, views: 1_000 * 2 ** i }), []));
  const historyOf = await snapshotHistory();
  const found = historyOf({ platform: "x", postId: "77", url: "https://x.com/a/status/77" });
  assert.equal(found.length, 20);
  assert.equal(found.at(-1)!.fetchedAt, 24, "newest last");
  assert.equal(historyOf({ platform: "youtube", postId: "77", url: "u" }).length, 0);
  assert.equal(historyOf({ platform: "x", postId: null, url: "https://twitter.com/a/status/77" }).length, 20);
});

test("only links to supported platforms are accepted", () => {
  for (const u of ["https://x.com/a/status/1", "http://mobile.twitter.com/a", "https://youtu.be/x", "https://www.instagram.com/p/1", "https://vm.tiktok.com/1"]) assert.ok(parseTarget(u).platform);
  for (const u of ["", "nope", "ftp://x.com/a", "https://x.com.evil.test/a", "https://evilx.com/a", "http://169.254.169.254/latest", "https://user@evil.test/x.com"]) assert.throws(() => parseTarget(u), Error, u);
});

test("a redirect to another site is not followed", async () => {
  const urls: string[] = [];
  mockFetch((url) => (urls.push(url), new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } })));
  await assert.rejects(crawl("https://vm.tiktok.com/abc"), /outside the supported platforms/);
  assert.equal(urls.length, 1, "a definite refusal is not retried");
});

test("a missing post is reported at once, while a server error is tried again", async () => {
  let calls = 0;
  mockFetch(() => (calls++, new Response("", { status: 404 })));
  await assert.rejects(getTextWithRetry("https://www.instagram.com/a"), /responded 404/);
  assert.equal(calls, 1);
  calls = 0;
  mockFetch(() => (++calls === 1 ? new Response("", { status: 503 }) : new Response("ok")));
  assert.equal(await getTextWithRetry("https://www.instagram.com/a"), "ok");
  assert.equal(calls, 2);
});

test("requests to one site are spaced out even when they arrive together", async () => {
  const at: number[] = [];
  mockFetch(() => (at.push(Date.now()), new Response("ok")));
  await Promise.all([1, 2, 3].map(() => getTextWithRetry("https://www.tiktok.com/a")));
  assert.ok(at[1] - at[0] >= 400 && at[2] - at[1] >= 400, `${at.map((t) => t - at[0])}`);
});

const tweet = (over = {}) => ({ url: "https://x.com/a/status/5", id: 5, text: "hi", created_timestamp: 1_800_000_000, views: 10, likes: 1, retweets: 2, replies: 3, author: { screen_name: "a", followers: 9 }, ...over });

test("X posts are read with the author the platform reports, never the one in the link", async () => {
  mockFetch(() => json({ tweet: tweet() }));
  const s = await crawl("https://x.com/famous/status/5");
  assert.deepEqual([s.author, s.views, s.reposts, s.postedAt], ["a", 10, 2, 1_800_000_000_000]);
  mockFetch(() => json({ tweet: tweet({ author: undefined, views: null }) }));
  const anonymous = await crawl("https://x.com/famous/status/5");
  assert.deepEqual([anonymous.author, anonymous.views], [null, null]);
  mockFetch(() => json({ code: 404 }));
  await assert.rejects(crawl("https://x.com/a/status/5"), /Post not found/);
  await assert.rejects(crawl("https://x.com/a"), /specific post/);
});

test("an HTML error page from the mirror becomes a sentence, not a syntax error", async () => {
  mockFetch(() => new Response("<html>busy</html>"));
  await assert.rejects(crawl("https://x.com/a/status/5"), /unreadable answer/);
  await assert.rejects(fetchProfile("x", "a"), /unreadable answer/);
});

const watch = (extra = "") => `{"viewCount":"9000","likeCount":"80","publishDate":"2026-12-20T10:00:00-08:00","title":"T \\u0026 co","author":"FamousName"${extra}}`;

test("a YouTube author is the channel's handle, and stays unknown when only the display name is visible", async () => {
  mockFetch((url) => (url.includes("oembed") ? new Response("Unauthorized", { status: 401 }) : new Response(watch())));
  const spoof = await crawl("https://youtu.be/abcdefghijk");
  assert.equal(spoof.author, null, "a copied display name proves nothing");
  assert.equal(isReleasable(buildReport({ url: spoof.url, expectedHandle: "FamousName", orderCreatedAt: 1, targetViews: 1 }, spoof, [])), false);
  mockFetch(() => new Response(watch(',"ownerProfileUrl":"http://www.youtube.com/@real.handle"')));
  const s = await crawl("https://www.youtube.com/shorts/abcdefghijk");
  assert.deepEqual([s.author, s.views, s.likes, s.postedAt, s.text], ["real.handle", 9000, 80, Date.parse("2026-12-20T18:00:00Z"), "T & co"]);
  mockFetch((url) => (url.includes("oembed") ? json({ author_url: "https://www.youtube.com/@via-oembed", author_name: "X" }) : new Response(watch())));
  assert.equal((await crawl("https://www.youtube.com/watch?v=abcdefghijk")).author, "via-oembed");
  mockFetch(() => new Response("{}"));
  await assert.rejects(crawl("https://www.youtube.com/watch?v=abcdefghijk"), /unavailable/);
  await assert.rejects(crawl("https://www.youtube.com/feed"), /specific video/);
});

test("platforms without view counts report them as unknown, never as a number", async () => {
  mockFetch(() => new Response('<meta property="og:title" content="A &amp; B">'));
  const s = await crawl("https://www.instagram.com/someone/reel/xyz/");
  assert.deepEqual([s.author, s.views, s.text, s.postId], ["someone", null, "A & B", "xyz"]);
  assert.equal(buildReport({ url: s.url }, s, []).verdict, "partial");
  mockFetch(() => new Response("<html>log in</html>"));
  await assert.rejects(crawl("https://www.instagram.com/p/1"), /not publicly readable/);
});

test("an X profile scan keeps the creator's own posts and follows the pages", async () => {
  const post = (id: number, over = {}) => ({ type: "status", id, url: `https://x.com/a/status/${id}`, text: `post ${id}`, created_timestamp: 1, views: 5, likes: 1, reposts: 0, replies: 0, author: { screen_name: "A", followers: 3 }, ...over });
  mockFetch((url) => {
    if (url.endsWith("/a")) return json({ user: { screen_name: "A", name: "Al", followers: 3, description: "bio" } });
    return url.includes("cursor=n2")
      ? json({ results: [post(3)], cursor: {} })
      : json({ results: [post(1), post(2, { reposted_by: {} }), post(9, { author: { screen_name: "other" } }), { type: "ad" }], cursor: { bottom: "n2" } });
  });
  const p = await fetchProfile("x", "https://x.com/a?lang=en");
  assert.deepEqual([p.handle, p.followers, p.bio.trim()], ["A", 3, "bio"]);
  assert.deepEqual((await scanPosts(p, 5)).map((s) => s.postId), ["1", "3"]);
  assert.equal((await scanPosts(p, 1)).length, 1);
  await assert.rejects(fetchProfile("x", "not a handle!"), /1-15 letters/);
  await assert.rejects(fetchProfile("x", " @ "), /Enter the creator/);
});

test("a YouTube profile scan reads the channel feed", async () => {
  mockFetch((url) =>
    url.includes("/feeds/")
      ? new Response('<feed><entry><yt:videoId>vid00000001</yt:videoId><published>2026-12-01T00:00:00Z</published><media:title>A &amp; B</media:title><media:description>d</media:description><media:starRating count="4"/><media:statistics views="50"/></entry><entry></entry></feed>')
      : new Response('<link rel="canonical" href="https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv"><meta property="og:title" content="Chan"><meta property="og:description" content="TRUST-1 &amp; more">')
  );
  const p = await fetchProfile("youtube", "@chan");
  assert.deepEqual([p.name, p.bio, p.followers], ["Chan", "TRUST-1 & more", null]);
  const posts = await scanPosts(p);
  assert.deepEqual(posts.map((s) => [s.postId, s.views, s.likes, s.author, s.text]), [["vid00000001", 50, 4, "chan", "A & B\nd"]]);
  mockFetch(() => new Response("<html></html>"));
  await assert.rejects(fetchProfile("youtube", "nobody"), /No public YouTube channel/);
  await assert.rejects(fetchProfile("youtube", "x"), /3-30/);
});

test("POST /api/audit works signed out, and reports an unreadable post instead of failing", async () => {
  await signedInAs(null);
  mockFetch(() => json({ tweet: tweet() }));
  const ok = await call(audit, { body: { url: "https://x.com/a/status/5", expectedHandle: "a", targetViews: "5", requirements: { hashtags: ["ad", 5] } } });
  assert.deepEqual([ok.status, ok.data.verdict], [200, "flagged"]);
  assert.deepEqual(ok.data.checks.filter((c: any) => c.pass === false).map((c: any) => c.id), ["tag:ad"]);
  mockFetch(() => new Response("", { status: 404 }));
  const gone = await call(audit, { body: { url: "https://x.com/a/status/5" } });
  assert.deepEqual([gone.status, gone.data.verdict], [200, "unverifiable"]);
  assert.equal((await call(audit, { body: { url: "http://localhost/admin" } })).status, 400);
});

test("audits of an order use the order's terms and are visible only to its parties", async () => {
  await updateOrders(() => [{ orderId: "ord_a", advertiserAddress: ADVERTISER, influencerAddress: CREATOR, status: { type: "Accepted" }, createdAt: 1, campaign: { hashtag: "t", targetViews: 11 } } as any]);
  mockFetch(() => json({ tweet: tweet() }));
  const body = { url: "https://x.com/a/status/5", orderId: "ord_a", expectedHandle: "a", targetViews: 1 };
  assert.equal((await call(audit, { body })).status, 401);
  await signedInAs(STRANGER);
  assert.equal((await call(audit, { body })).status, 404);
  assert.equal((await call(reports, { path: "/api/audit?orderId=ord_a" })).status, 404);
  await signedInAs(ADVERTISER);
  const { data } = await call(audit, { body });
  assert.deepEqual(data.checks.filter((c: any) => c.pass === false).map((c: any) => c.id), ["author", "target"], "the caller's easier terms are ignored");
  assert.equal((await call(reports, { path: "/api/audit?orderId=ord_a" })).data.length, 1);
});
