import { id as keccakId } from "ethers";
import type { AuditReport, AuditRequest, Check, Flag, Snapshot, Verdict } from "./types";

const norm = (s: string) => s.toLowerCase().replace(/^[#@]/, "");

/** True when `text` contains #tag as a whole hashtag (#trust_bc matches, #trust_bcx does not). */
export const hasHashtag = (text: string, tag: string) =>
  new RegExp(`#${norm(tag).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`, "i").test(text);

const plain = (s: string) => s.normalize("NFKC").toLowerCase();

/**
 * True when `text` names the product as a whole word, in any case. A name of several words may also be written together or
 * with dashes, as in #AcmeCloud. "Acme" is not found in "Acmeology".
 */
export function namesProduct(text: string, product: string): boolean {
  const words = plain(product).split(/[\s_-]+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));
  return words.length > 0 && new RegExp(`(?<![\\p{L}\\p{N}])${words.join("[\\s_-]*")}(?![\\p{L}\\p{N}])`, "u").test(plain(text));
}

function requirementChecks(snap: Snapshot, req: AuditRequest): Check[] {
  const checks: Check[] = [];
  const text = snap.text.toLowerCase();
  const r = req.requirements ?? {};

  for (const tag of r.hashtags ?? []) {
    const ok = hasHashtag(snap.text, tag);
    checks.push({ id: `tag:${tag}`, label: `Hashtag #${norm(tag)}`, pass: ok, detail: ok ? "Found in the post" : "Not found in the post text" });
  }
  for (const m of r.mentions ?? []) {
    const ok = new RegExp(`@${norm(m).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`, "i").test(snap.text);
    checks.push({ id: `mention:${m}`, label: `Mention @${norm(m)}`, pass: ok, detail: ok ? "Found in the post" : "Not found in the post text" });
  }
  for (const l of r.links ?? []) {
    const ok = text.includes(l.toLowerCase());
    checks.push({ id: `link:${l}`, label: `Link ${l}`, pass: ok, detail: ok ? "Found in the post" : "Not found in the post text" });
  }
  if (r.productName) {
    const ok = namesProduct(snap.text, r.productName);
    checks.push({ id: "product", label: `Names "${r.productName}"`, pass: ok, detail: ok ? "Found in the post" : "Not found in the post text" });
  }

  if (req.expectedHandle) {
    if (!snap.author) {
      checks.push({ id: "author", label: "Posted by the contracted creator", pass: null, detail: "Platform did not reveal the author" });
    } else {
      const ok = norm(snap.author) === norm(req.expectedHandle);
      checks.push({
        id: "author",
        label: "Posted by the contracted creator",
        pass: ok,
        detail: ok ? `Author is @${snap.author}` : `Post belongs to @${snap.author}, not @${norm(req.expectedHandle)}`,
      });
    }
  }

  if (req.orderCreatedAt) {
    if (snap.postedAt === null) {
      checks.push({ id: "date", label: "Published after the order was funded", pass: null, detail: "Platform did not expose a publish date" });
    } else {
      const ok = snap.postedAt >= req.orderCreatedAt;
      checks.push({
        id: "date",
        label: "Published after the order was funded",
        pass: ok,
        detail: `Posted ${new Date(snap.postedAt).toISOString().slice(0, 16).replace("T", " ")} UTC${ok ? "" : ", before the escrow existed (reused old post?)"}`,
      });
    }
  }

  if (req.targetViews) {
    const ok = snap.views === null ? null : snap.views >= req.targetViews;
    checks.push({
      id: "target",
      label: "Agreed reach reached",
      pass: ok,
      detail:
        snap.views === null
          ? "Platform does not publish a view count for this post"
          : `Public count ${snap.views.toLocaleString("en-US")} of ${req.targetViews.toLocaleString("en-US")} agreed views`,
    });
  }

  if (req.claimedViews && snap.views !== null) {
    const ok = snap.views >= req.claimedViews * 0.9;
    checks.push({
      id: "claim",
      label: "Claimed impressions match public count",
      pass: ok,
      detail: `Claimed ${req.claimedViews.toLocaleString("en-US")}, public count ${snap.views.toLocaleString("en-US")}`,
    });
  } else if (req.claimedViews) {
    checks.push({ id: "claim", label: "Claimed impressions match public count", pass: null, detail: "Platform does not publish a view count for this post" });
  }
  return checks;
}

/** The signs that the views themselves were bought or faked. They stop a payout. LOW_REACH is about the followers. */
export const viewWarnings = (flags: Flag[]): Flag[] => flags.filter((f) => f.severity !== "low" && f.code !== "LOW_REACH");

/**
 * Signs of bought or faked reach in one reading, and between all readings of the same post (`history` is oldest first).
 * Every step is looked at, not only the last, or a second check right after a jump would find nothing.
 */
export function anomalyFlags(snap: Snapshot, history: Snapshot[]): Flag[] {
  const f: Flag[] = [];
  const { views, likes, reposts, replies, authorFollowers } = snap;

  if (views !== null && views >= 1000) {
    if (likes !== null) {
      const r = likes / views;
      if (r > 0.15) f.push({ severity: "high", code: "LIKE_RATIO_HIGH", message: `Likes are ${(r * 100).toFixed(1)}% of views. Organic posts are typically 0.5–5%.` });
      else if (r < 0.0005) f.push({ severity: "medium", code: "LIKE_RATIO_LOW", message: `Only ${(r * 100).toFixed(3)}% of viewers liked the post. Views may be inflated.` });
    }
    if (likes && reposts !== null && reposts / likes > 1) {
      f.push({ severity: "medium", code: "REPOST_RATIO", message: "More reposts than likes, a pattern seen in repost farms." });
    }
    if (replies !== null && likes && replies / Math.max(likes, 1) > 0.6) {
      f.push({ severity: "low", code: "REPLY_RATIO", message: "Unusually many replies relative to likes (could be a giveaway or reply bots)." });
    }
    if (authorFollowers && authorFollowers >= 5000) {
      const reach = views / authorFollowers;
      if (reach < 0.01) f.push({ severity: "medium", code: "LOW_REACH", message: `Views are ${(reach * 100).toFixed(2)}% of followers. Follower base may be inactive or purchased.` });
      if (reach > 50) f.push({ severity: "low", code: "BOOSTED", message: "Views far exceed follower count: likely paid promotion or viral spread, not creator reach." });
    }
  }

  // Growth between crawls: bought views often arrive in bursts, and removed bots make counts fall.
  const growth = new Map<string, Flag>(); // the latest of each kind
  const readings = [...history, snap].filter((s) => s.views !== null);
  for (let i = 1; i < readings.length; i++) {
    const [from, to] = [readings[i - 1].views!, readings[i].views!];
    const hours = (readings[i].fetchedAt - readings[i - 1].fetchedAt) / 3_600_000;
    if (to < from * 0.95) {
      growth.set("COUNT_DROPPED", { severity: "high", code: "COUNT_DROPPED", message: `View count fell from ${from.toLocaleString("en-US")} to ${to.toLocaleString("en-US")}. The platform may have purged fake views.` });
    } else if (hours <= 24 && to > Math.max(10_000, from * 3)) {
      growth.set("VIEW_SPIKE", { severity: "medium", code: "VIEW_SPIKE", message: `Views jumped ${from.toLocaleString("en-US")} → ${to.toLocaleString("en-US")} in ${hours.toFixed(1)}h.` });
    }
  }
  return [...f, ...growth.values()];
}

/** Checks one reading of a post against what was agreed. `snap` is null when the post could not be read. */
export function buildReport(req: AuditRequest, snap: Snapshot | null, history: Snapshot[], error?: string): AuditReport {
  const base = { orderId: req.orderId, url: req.url, generatedAt: Date.now(), history, claimedViews: req.claimedViews };

  if (!snap) {
    const body = { ...base, verdict: "unverifiable" as Verdict, summary: "The post could not be read, so nothing is verified.", snapshot: null, checks: [], flags: [], authenticityScore: null, error };
    return { id: keccakId(JSON.stringify(body)).slice(0, 18), ...body, reportHash: keccakId(JSON.stringify(body)) };
  }

  const checks: Check[] = [
    { id: "reachable", label: "Post is live and publicly readable", pass: true, detail: `Read from ${snap.source}` },
    ...requirementChecks(snap, req),
  ];
  if (history.length > 0 && !history.some((h) => h.postId === snap.postId)) {
    checks.push({ id: "same-post", label: "Same post as earlier audits", pass: false, detail: "Post ID changed since the last audit" });
  }
  const flags = anomalyFlags(snap, history);

  const failed = checks.filter((c) => c.pass === false);
  const suspicious = viewWarnings(flags);
  const hasMetrics = snap.views !== null;

  let score: number | null = null;
  if (hasMetrics) {
    score = 100;
    for (const x of flags) score -= x.severity === "high" ? 30 : x.severity === "medium" ? 15 : 5;
    score = Math.max(0, score);
  }

  let verdict: Verdict;
  let summary: string;
  if (failed.length || suspicious.length) {
    verdict = "flagged";
    summary = [...failed.map((c) => c.label), ...suspicious.map((x) => x.code.toLowerCase().replace(/_/g, " "))].join("; ") + ".";
    summary = "Issues found: " + summary;
  } else if (!hasMetrics) {
    verdict = "partial";
    summary = "Content requirements checked. This platform does not publish impression counts, so reach could not be independently verified.";
  } else {
    verdict = "verified";
    const warnings = flags.length;
    summary = `Public counters read directly from the platform: ${snap.views!.toLocaleString("en-US")} views. ${warnings ? `${warnings} warning sign${warnings > 1 ? "s" : ""} found, see below.` : "No manipulation signals detected."}`;
  }

  const body = { ...base, verdict, summary, snapshot: snap, checks, flags, authenticityScore: score };
  const reportHash = keccakId(JSON.stringify(body));
  return { id: reportHash.slice(0, 18), ...body, reportHash };
}
