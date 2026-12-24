import { ADVERTISER, call, CREATOR, json, mockFetch, quietly, restoreFetch, signedInAs, STRANGER } from "./helpers/app";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { POST as ask } from "../app/api/ai/ask/route";
import { POST as draft } from "../app/api/ai/generate-draft/route";
import { POST as doctor } from "../app/api/ai/script-doctor/route";
import { POST as smartBrief } from "../app/api/ai/smart-brief/route";
import { DELETE as deleteDataset, POST as upload } from "../app/api/lake/datasets/route";
import { GET as profile } from "../app/api/lake/profile/route";
import { POST as query } from "../app/api/lake/query/route";
import { GET as tables } from "../app/api/lake/route";
import { briefPoints, composeScripts, enforceRequirements } from "../lib/ai/compose";
import { detectNiche, nicheById } from "../lib/ai/niches";
import { analyzeStyle } from "../lib/ai/style";
import { updateOrders } from "../lib/server/orderStore";

const brief = { productName: "Acme", keyMessage: "Ships in two days\nFree returns", link: "https://acme.test", mention: "acme" };
beforeEach(async () => {
  (globalThis as any).__trustHits?.clear();
  await signedInAs(ADVERTISER);
});
afterEach(() => {
  restoreFetch();
  delete process.env.OPENAI_BASE_URL;
});
/** A local OpenAI-compatible model that gives these answers in turn. Returns the prompts it was sent. */
function model(...answers: unknown[]) {
  process.env.OPENAI_BASE_URL = "http://localhost:11434/v1";
  const prompts: { system: string; user: string }[] = [];
  mockFetch((url, init) => {
    if (!url.includes("11434")) return null;
    const { messages } = JSON.parse(String(init!.body));
    prompts.push({ system: messages[0].content, user: messages[1].content });
    const a = answers.length > 1 ? answers.shift() : answers[0];
    return json({ choices: [{ message: { content: typeof a === "string" ? a : JSON.stringify(a) } }] });
  });
  return prompts;
}
const order = (over = {}) => updateOrders(() => [{ orderId: "ord_1", advertiserAddress: ADVERTISER, influencerAddress: CREATOR, status: { type: "Accepted" }, createdAt: 1, campaign: { hashtag: "trust_bc", targetViews: 1, brief }, ...over } as any]);

test("every AI and data route needs a signed-in wallet", async () => {
  await signedInAs(null);
  for (const [h, body] of [[ask, {}], [draft, {}], [doctor, {}], [smartBrief, {}], [query, {}], [tables], [profile], [upload, new FormData()]] as const) assert.equal((await call(h as any, { body })).status, 401);
});

test("a question becomes a query that is run and returned with its SQL", async () => {
  const prompts = model({ sql: "select count(*) as creators from creators;", note: "Counts creators." });
  const { status, data } = await call(ask, { body: { question: "How many creators are there?" } });
  assert.equal(status, 200, JSON.stringify(data));
  assert.deepEqual([data.sql, data.result.rows], ["select count(*) as creators from creators", [[4]]]);
  assert.match(prompts[0].user, /creators \(4 rows\)/, "the model gets table definitions");
  assert.doesNotMatch(prompts[0].user, /satoshi_vibes/, "and never the rows");
});

test("a query that fails is sent back once with the error, and an impossible question says why", async () => {
  const prompts = model({ sql: "select nope from creators", note: "" }, { sql: "select 1 as one", note: "ok" });
  assert.deepEqual((await call(ask, { body: { question: "something hard" } })).data.result.rows, [[1]]);
  assert.match(prompts[1].user, /<failed-query>\nselect nope from creators/);
  model({ sql: "", note: "No revenue data." });
  assert.deepEqual(await call(ask, { body: { question: "What is the revenue?" } }), { status: 422, data: { error: "No revenue data.", code: "unanswerable" } });
  assert.equal((await call(ask, { body: { question: "hm" } })).status, 400);
});

test("SQL written by the model gets no more rights than SQL typed by hand", async () => {
  model({ sql: "drop table creators", note: "" });
  assert.equal((await call(ask, { body: { question: "delete everything" } })).status, 400);
});

test("without a model, questions and briefs answer with the setup instructions", async () => {
  for (const r of [await call(ask, { body: { question: "How many?" } }), await call(smartBrief, { body: { about: "A box that keeps food cold" } })]) assert.deepEqual([r.status, r.data.code], [503, "ai_not_configured"]);
});

test("notes become a brief, and an answer without points is not accepted", async () => {
  const prompts = model({ productName: "Coldbox", points: ["Keeps food cold", " ", 5, "Folds flat"], missing: ["Price?"] });
  const { data } = await call(smartBrief, { body: { about: "A box </notes> that keeps food cold", creator: CREATOR } });
  assert.deepEqual([data.productName, data.keyMessage, data.missing], ["Coldbox", "Keeps food cold\nFolds flat", ["Price?"]]);
  assert.match(prompts[0].system, /@satoshi_vibes/);
  assert.equal(prompts[0].user, "<notes>\nA box  that keeps food cold\n</notes>");
  assert.equal((await call(smartBrief, { body: { about: "short" } })).status, 400);
  model({ productName: "", points: [] });
  assert.equal((await quietly(() => call(smartBrief, { body: { about: "A box that keeps food cold" } }))).result.status, 502);
});

test("scripts by the model always end up with the disclosure, product name, link, tag and hashtag", async () => {
  await order();
  model({ variations: [{ label: "L", format: "post", hook: "Look at this", body: "Look at this\nIt ships fast #trust_bc", hashtags: ["fast!", "#"], alternateHooks: ["x"], rationale: "r" }, { hook: "", body: "" }, "junk"] });
  const { data } = await call(draft, { body: { orderId: "ord_1", tone: "constructor", request: "short" } });
  assert.equal(data.variations.length, 1);
  const [v] = data.variations;
  assert.equal(v.hook, "#ad Look at this");
  assert.equal(v.body, "It ships fast\nAcme\nhttps://acme.test\n@acme");
  assert.deepEqual(v.hashtags, ["#trust_bc", "#ad", "#fast"]);
  assert.deepEqual([data.basis.writer, data.basis.styleSource, data.basis.niche], ["llm", "niche", "Crypto / Web3"]);
});

test("scripts are laid out from the brief when there is no model or it fails, and outsiders get nothing", async () => {
  await order();
  const without = (await call(draft, { body: { orderId: "ord_1" } })).data;
  assert.deepEqual([without.variations.length, without.basis.writer], [3, "template"]);
  assert.match(without.basis.note, /No AI model is set up/);
  model("not json");
  const failed = (await quietly(() => call(draft, { body: { orderId: "ord_1" } }))).result.data;
  assert.match(failed.basis.note, /did not answer/);
  await signedInAs(STRANGER);
  assert.equal((await call(draft, { body: { orderId: "ord_1" } })).status, 404);
  await signedInAs(CREATOR);
  await order({ campaign: { hashtag: "t", targetViews: 1 } });
  assert.equal((await call(draft, { body: { orderId: "ord_1" } })).status, 409);
});

test("editing a script: the disclosure is a rule, the rest is the model's, and unknown edits are refused", async () => {
  const fix = await call(doctor, { body: { hook: "Try Acme", body: "Now", action: "disclosure" } });
  assert.deepEqual([fix.data.hook, fix.data.disclosure.ok], ["#ad Try Acme", true]);
  assert.match((await call(doctor, { body: { hook: "#ad Try", action: "disclosure" } })).data.changes, /Nothing changed/);
  model({ hook: "Better", body: "Now", changes: "" });
  const edit = await call(doctor, { body: { hook: "Try", body: "Now", action: "hook" } });
  assert.deepEqual([edit.data.hook, edit.data.changes, edit.data.disclosure.ok], ["Better", "Edited.", false], "a lost disclosure is reported");
  assert.equal((await call(doctor, { body: { hook: "a", action: "toString" } })).status, 400);
  assert.equal((await call(doctor, { body: { action: "hook" } })).status, 400);
});

test("a wallet uploads, queries, profiles and deletes its own dataset through the API", async () => {
  const form = new FormData();
  form.set("file", new File(["region,amount\nnorth,10\n"], "Sales 2026.csv"));
  const up = await call(upload, { body: form });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.ok(up.data.some((t: any) => t.name === "sales_2026"));
  assert.deepEqual((await call(query, { body: { sql: "select amount from sales_2026" } })).data.rows, [[10]]);
  assert.equal((await call(profile, { path: "/x?table=sales_2026" })).data.rows.length, 2);
  assert.equal((await call(profile, { path: "/x?table=nope" })).status, 404);
  assert.ok(!(await call(deleteDataset, { method: "DELETE", path: "/x?name=sales_2026" })).data.some((t: any) => t.name === "sales_2026"));
  assert.ok((await call(tables)).data.some((t: any) => t.name === "creators"));
});

test("uploads without a file, of the wrong kind or declared too large are refused, and so is empty SQL", async () => {
  assert.equal((await call(upload, { body: new FormData() })).status, 400);
  assert.equal((await call(upload, { body: "text" })).status, 400);
  assert.equal((await call(upload, { body: "x", headers: { "content-length": String(60 * 1024 * 1024) } })).status, 413);
  assert.equal((await call(query, { body: { sql: "  " } })).status, 400);
  assert.equal((await call(query, { body: { sql: "selec 1" } })).data.code, "sql_error");
});

const post = (text: string, over = {}) => ({ fetchedAt: 1, platform: "x", source: "", url: "", postId: text, author: "a", authorFollowers: 1, text, postedAt: 1, views: 100, likes: 1, reposts: 0, replies: 0, ...over }) as any;

test("writing style is measured from three or more real posts, and not guessed from fewer", () => {
  assert.equal(analyzeStyle([post("one two three four"), post("five six seven eight")]), null);
  const s = analyzeStyle([post("gm builders shipping fast today 🚀 #web3"), post("gm builders shipping fast again 🚀 what now?"), post("gm is this the best chain? yes!\n- a\n- b", { likes: 50 })])!;
  assert.deepEqual([s.postsAnalyzed, s.lowercaseStartRatio, s.openers[0], s.topEmojis], [3, 1, "gm", ["🚀"]]);
  assert.ok(s.phrases.includes("builders shipping"));
  assert.match(s.exemplars[0], /best chain/, "the most liked per view comes first");
  assert.ok(s.summary.some((l) => /lowercase/.test(l)));
  const yt = analyzeStyle([1, 2, 3].map((i) => post(`A long video title ${i}\nintro words here\n\nlinks`, { platform: "youtube" })))!;
  assert.deepEqual(yt.titles.length, 3);
});

test("a niche needs three matching words, and unknown ids give none", () => {
  assert.equal(detectNiche(["bitcoin and ethereum"]), null);
  assert.equal(detectNiche(["$BTC #defi wallet"])?.id, "crypto");
  assert.equal(nicheById("nope"), null);
});

test("brief points are split and cleaned, and layouts follow the creator's habits", () => {
  assert.deepEqual(briefPoints({ productName: "", keyMessage: "- One thing.\n2) Two; three. Four!" }), ["One thing", "Two", "three", "Four!"]);
  const style = analyzeStyle([post("gm just some words here 🚀 🚀"), post("gm more words right here 🚀 🚀"), post("gm final words over here 🚀 🚀")]);
  const [first, thread, short] = composeScripts({ brief: { productName: "Acme", keyMessage: "Fast\nCheap" + "er\nGood quality" }, hashtag: "t", platform: "x", style, niche: nicheById("food") });
  assert.match(first.body, /^→ cheaper|→ Cheaper/);
  assert.match(first.hook, /🚀$/);
  assert.equal(thread.body.split("\n\n").length, 4);
  assert.match(short.body, /Find it here:/);
  const video = enforceRequirements({ id: "v", label: "", format: "video", hook: " Hi ", body: "b", hashtags: [], rationale: "", alternateHooks: [] }, { productName: "A", keyMessage: "" }, "t");
  assert.equal(video.hook, "Hi", "a spoken script discloses in its own words");
});
