import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { metricsBody, runAnalyticsPipeline } from "../src/index";
import { analyzeInfluencerMetrics } from "../src/anomalyDetector";

const post = { views: 1_000, likes: 40, reposts: 5, replies: 3, comments: [] };
const creator = (handle: string, over = {}) => ({ handle, platform: "X / Twitter", evmAddress: `0x${handle}`, followers: 10, posts: [post, { ...post, views: 2_001 }], ...over });

/** Stands in for the web app. Like the real one, it refuses engagement above 100%. */
let creators: any[] = [];
let feedStatus = 200;
let stored: any[] = [];
let keys: unknown[] = [];
const app = http.createServer((req, res) => {
  keys.push(req.headers["x-analytics-key"]);
  if (req.url === "/api/analytics/feed") return void res.writeHead(feedStatus).end(JSON.stringify({ creators }));
  let raw = "";
  req.on("data", (d) => (raw += d)).on("end", () => {
    const body = JSON.parse(raw);
    if (body.analysis.averageEngagementRate > 100) return void res.writeHead(400).end("out of range");
    if (body.evmAddress === "0xrefused") return void res.writeHead(404).end("unknown");
    stored.push(body);
    res.end(JSON.stringify({ canisterSync: { ok: false, error: "x" } }));
  });
});
before(async () => {
  await new Promise<void>((ok) => app.listen(0, "127.0.0.1", ok));
  process.env.TRUST_API_URL = `http://127.0.0.1:${(app.address() as AddressInfo).port}/`;
  process.env.ANALYTICS_API_KEY = "secret";
  console.log = console.warn = () => {};
});
after(() => void app.close());
beforeEach(() => ([creators, feedStatus, stored, keys] = [[], 200, [], []]));

test("every creator with posts is scored and reported with the shared key", async () => {
  creators = [creator("a"), creator("empty", { posts: [] }), creator("broken", { error: "scan failed" }), creator("b")];
  assert.equal(await runAnalyticsPipeline(), 2);
  assert.deepEqual(stored.map((s) => s.evmAddress), ["0xa", "0xb"]);
  assert.equal(stored[0].avgViews, 1_501, "average views are whole numbers");
  assert.deepEqual(new Set(keys), new Set(["secret"]));
});

test("the most suspicious creators are reported too, not refused for being out of range", async () => {
  creators = [creator("bot", { posts: [{ ...post, views: 100, likes: 5_000 }] })];
  assert.equal(await runAnalyticsPipeline(), 1);
  assert.equal(stored[0].analysis.averageEngagementRate, 100);
});

test("one creator the app refuses does not stop the others", async () => {
  creators = [creator("refused"), creator("b")];
  assert.equal(await runAnalyticsPipeline(), 1);
});

test("a feed that fails is an error, and the report body keeps normal rates as they are", async () => {
  feedStatus = 503;
  await assert.rejects(runAnalyticsPipeline(), /HTTP 503/);
  const c = creator("a");
  assert.equal(metricsBody(c, analyzeInfluencerMetrics("a", c)).analysis.averageEngagementRate, analyzeInfluencerMetrics("a", c).averageEngagementRate);
});

test("a single run from the command line exits with 1 when it fails and 0 when it works", async () => {
  const exit = () =>
    new Promise<number | null>((ok) => spawn(process.execPath, ["--require", "ts-node/register", path.join(__dirname, "../src/index.ts")], { cwd: path.join(__dirname, ".."), stdio: "ignore", env: { ...process.env, ANALYTICS_INTERVAL_MIN: "", TS_NODE_TRANSPILE_ONLY: "1" } }).on("exit", ok));
  feedStatus = 500;
  assert.equal(await exit(), 1);
  feedStatus = 200;
  assert.equal(await exit(), 0);
});
