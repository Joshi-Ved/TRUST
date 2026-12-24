import { namesProduct } from "@/lib/audit/analyze";
import type { CampaignBrief } from "@/lib/icp-agent";
import { withDisclosure } from "./disclosure";
import type { Niche } from "./niches";
import type { StyleProfile } from "./style";

export interface DraftVariation {
  id: string;
  label: string;
  format: "post" | "thread" | "video";
  hook: string;
  body: string;
  hashtags: string[];
  rationale: string;
  alternateHooks: string[];
}

/** What a set of scripts was based on, shown to the creator next to the scripts. */
export interface DraftBasis {
  writer: "llm" | "template";
  model?: string;
  styleSource: "posts" | "niche" | "none";
  postsAnalyzed: number;
  styleSummary: string[];
  niche: string | null;
  brief: CampaignBrief;
  note?: string;
}

export interface ComposeInput {
  brief: CampaignBrief;
  hashtag: string; // campaign hashtag without '#'
  platform: "x" | "youtube";
  style: StyleProfile | null;
  niche: Niche | null;
}

/** Sponsored posts must be disclosed (FTC / ASA / ASCI rules), so every script carries #ad. */
export const DISCLOSURE_TAG = "#ad";

/** The brief's key message as separate points: one per line, sentence or semicolon. */
export function briefPoints(brief: CampaignBrief): string[] {
  return brief.keyMessage
    .split(/\n|;|(?<=[.!?])\s+/)
    .map((p) => p.trim().replace(/^[-•*\d.)\s]+/, "").replace(/[.;]+$/, ""))
    .filter((p) => p.length > 2);
}

/** Hashtags every script must carry: the campaign's own and #ad. */
export const requiredTags = (hashtag: string) => [`#${hashtag}`, DISCLOSURE_TAG];

/** Makes sure a script carries what the campaign requires, whatever wrote it. */
export function enforceRequirements(v: DraftVariation, brief: CampaignBrief, hashtag: string): DraftVariation {
  const hashtags = [...new Set([...requiredTags(hashtag), ...v.hashtags.map((t) => (t.startsWith("#") ? t : `#${t}`))])];
  let body = v.body.trim();
  // Models often repeat the hook as the body's first line, and the hashtags at its end; both are shown separately.
  if (v.hook && body.startsWith(v.hook.trim())) body = body.slice(v.hook.trim().length).trim();
  const tagSet = new Set(hashtags.map((t) => t.toLowerCase()));
  body = body.replace(/(?:\s+#\w+)+\s*$/, (run) => (run.trim().split(/\s+/).every((t) => tagSet.has(t.toLowerCase())) ? "" : run));
  // A post that does not name the product is not paid.
  if (!namesProduct(`${v.hook}\n${body}`, brief.productName)) body += `\n${brief.productName.trim()}`;
  if (brief.link && !`${v.hook}\n${body}`.includes(brief.link)) body += `\n${brief.link}`;
  const mention = brief.mention && `@${brief.mention.replace(/^@/, "")}`;
  if (mention && !`${v.hook}\n${body}`.toLowerCase().includes(mention.toLowerCase())) body += `\n${mention}`;
  // A spoken script discloses in its own words; a written post needs it up front.
  return { ...v, hashtags, body, hook: v.format === "video" ? v.hook.trim() : withDisclosure(v.hook.trim()) };
}

/**
 * Scripts without a model: the advertiser's own points, laid out in the creator's usual format. They say only what the
 * brief says. Used when no AI key is set or the model does not answer.
 */
export function composeScripts({ brief, hashtag, platform, style, niche }: ComposeInput): DraftVariation[] {
  const product = brief.productName.trim();
  const points = briefPoints(brief);
  const lead = points[0] ?? product;
  const lower = (style?.lowercaseStartRatio ?? 0) >= 0.5;
  const asList = points.length >= 3 || (style?.listRatio ?? 0) >= 0.25;
  const emoji = style && style.emojisPerPost >= 1 ? ` ${style.topEmojis[0] ?? ""}`.trimEnd() : "";
  const cased = (t: string) => (lower && !t.startsWith(product) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  const end = (t: string) => (/[.!?:]$/.test(t) ? t : `${t}.`);
  const cta = [niche?.voice.cta ?? "Details:", brief.link].filter(Boolean).join(" ");
  const sentence = (t: string) => end(cased(t));
  const hashtags = requiredTags(hashtag);
  const basis = style ? `Laid out like your last ${style.postsAnalyzed} posts` : "Built from the brief";

  if (platform === "youtube") {
    return [
      {
        id: "yt_midroll",
        label: "Mid-roll read",
        format: "video",
        hook: `This part of the video is sponsored by ${product}.`,
        body: [...points.map(end), "[Show the product here.]", cta].join("\n"),
        hashtags,
        rationale: `${basis}. About a minute when read aloud.`,
        alternateHooks: [`Quick word from today's sponsor, ${product}.`, `${product} is sponsoring this video.`],
      },
      {
        id: "yt_dedicated",
        label: "Dedicated video outline",
        format: "video",
        hook: `Today we're looking at ${product}, who sponsored this video.`,
        body: [`0:00 What ${product} is`, ...points.map((p, i) => `${i + 1}:00 ${end(p)}`), `${points.length + 1}:00 Your honest opinion, in your own words`, cta].join("\n"),
        hashtags,
        rationale: `${basis}. One section for each point.`,
        alternateHooks: [`What is ${product}? This video is sponsored by them.`],
      },
      {
        id: "yt_short",
        label: "Short, under 45 seconds",
        format: "video",
        hook: `Sponsored by ${product}: ${sentence(lead)}`,
        body: [...points.slice(1, 3).map(end), cta].join("\n"),
        hashtags,
        rationale: `${basis}. Two points only, to stay short.`,
        alternateHooks: [`${product} in under a minute. Sponsored.`],
      },
    ];
  }

  const total = points.length + 2;
  return [
    {
      id: "x_post",
      label: "Post",
      format: "post",
      hook: `${sentence(`${product}: ${lead}`)}${emoji}`,
      body: [asList ? points.slice(1).map((p) => `→ ${end(p)}`).join("\n") : points.slice(1).map(sentence).join(" "), cta].filter(Boolean).join("\n\n"),
      hashtags,
      rationale: `${basis}. Opens with the first point of the brief.`,
      alternateHooks: [sentence(`What ${product} does`), sentence(`A look at ${product}`)],
    },
    {
      id: "x_thread",
      label: "Thread",
      format: "thread",
      hook: `1/${total} ${sentence(`What ${product} does, in ${total} posts`)}`,
      body: [...points.map((p, i) => `${i + 2}/${total} ${sentence(p)}`), `${total}/${total} ${cta}`].join("\n\n"),
      hashtags,
      rationale: `${basis}. One post for each point.`,
      alternateHooks: [`1/${total} ${sentence(`${product}, explained`)}`],
    },
    {
      id: "x_short",
      label: "Short take",
      format: "post",
      hook: `${sentence(lead)}${emoji}`,
      body: cta,
      hashtags,
      rationale: `${basis}. One point and the link.`,
      alternateHooks: points.slice(1, 3).map(sentence),
    },
  ];
}
