import { NextResponse } from "next/server";
import { briefPoints, composeScripts, enforceRequirements, type DraftBasis, type DraftVariation } from "@/lib/ai/compose";
import { detectNiche, nicheById, type Niche } from "@/lib/ai/niches";
import { analyzeStyle, type StyleProfile } from "@/lib/ai/style";
import { fetchProfile, scanPosts } from "@/lib/audit/profile";
import type { Snapshot } from "@/lib/audit/types";
import type { CampaignBrief, InfluencerProfile } from "@/lib/icp-agent";
import { CAMPAIGN_HASHTAG } from "@/lib/icp-agent";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress, text } from "@/lib/server/http";
import { readInfluencers, scanPlatformOf } from "@/lib/server/influencerStore";
import { askModel, DATA_RULE, llmConfigured, quoted, type Prompt } from "@/lib/server/llm";
import { orderFor } from "@/lib/server/orderStore";
import { postsOf, recordPosts } from "@/lib/server/postStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TONES: Record<string, string> = {
  natural: "Match the creator's own voice.",
  energetic: "More energy than usual, without exaggerating what the product does.",
  technical: "Precise and technical, for readers who want to know how it works.",
  story: "Built around a situation the reader will recognise. Do not present it as something that happened to the creator.",
  minimal: "As few words as possible.",
};

const POSTS_FRESH_MS = 6 * 60 * 60 * 1000;

/** The creator's own recent posts: from our store when fresh, otherwise scanned now. */
async function postsForStyle(creator: InfluencerProfile | undefined): Promise<{ posts: Snapshot[]; note?: string }> {
  const platform = creator && scanPlatformOf(creator.platform);
  if (!creator || creator.demo || !platform) return { posts: [] };
  const stored = await postsOf(creator);
  if (stored.some((p) => Date.now() - p.fetchedAt < POSTS_FRESH_MS)) return { posts: stored };
  try {
    const posts = await scanPosts(await fetchProfile(platform, creator.handle), 1);
    await recordPosts(creator, posts);
    return { posts };
  } catch (e: any) {
    return { posts: stored, note: `Could not read ${creator.handle}'s latest posts (${e?.message}).` };
  }
}

function prompt(brief: CampaignBrief, hashtag: string, platform: "x" | "youtube", handle: string, style: StyleProfile | null, niche: Niche | null, tone: string, request: string): Prompt {
  const formats =
    platform === "youtube"
      ? "spoken YouTube scripts: a 60-90 second mid-roll read, a dedicated video outline with timestamps, and a vertical Short under 45 seconds"
      : "X posts: one in the creator's usual format, one numbered thread, and one short take";
  const voice = style
    ? [`Measured from ${style.postsAnalyzed} recent posts:`, ...style.summary.map((s) => `- ${s}`), "Best-performing posts (copy the voice, never the content):", ...style.exemplars.map((e, i) => `${i + 1}. ${e}`)].join("\n")
    : niche
    ? `No posts to learn from. Write in the usual voice of the ${niche.label} niche, for ${niche.voice.audience}.`
    : "No posts to learn from. Write clearly and naturally.";
  return {
    temperature: 0.8,
    system: `You write sponsored content for the creator ${handle}. Write 3 ${formats}.
${DATA_RULE}
Rules:
- Say only what the brief says about the product. Do not invent features, numbers, prices, results, giveaways or dates.
- Never write that the creator used, tested, bought or loves the product: you do not know that.
- Every point of the key message appears in each script, except the shortest one, which may use a single point.
- Tone: ${TONES[tone]}
- Match the creator's length, casing, punctuation and emoji habits.
- Say that the content is sponsored within the first sentence.${brief.link ? ` Include the link ${brief.link}.` : ""}${brief.mention ? ` Tag @${brief.mention}.` : ""}
- Put hashtags only in "hashtags". Include "#${hashtag}".
- For a thread, separate the posts in "body" with blank lines and number them.
Return JSON only: {"variations":[{"label":string,"format":"post"|"thread"|"video","hook":string,"alternateHooks":string[],"body":string,"hashtags":string[],"rationale":string}]}
"hook" is the opening line and "body" is everything after it. "rationale" is one sentence naming the habits of the creator you matched.`,
    user: [
      quoted("brief", [`Product: ${brief.productName}`, "Key message:", ...briefPoints(brief).map((p) => `- ${p}`)].join("\n")),
      quoted("creator-voice", voice),
      request && quoted("creator-request", request),
    ].filter(Boolean).join("\n\n"),
  };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strs = (v: unknown, n: number) => (Array.isArray(v) ? v.map((x) => str(x, 300)).filter(Boolean).slice(0, n) : []);

function acceptVariations(json: Record<string, unknown>): DraftVariation[] | null {
  const list = (Array.isArray(json.variations) ? json.variations : []).slice(0, 3).flatMap((v: any, i): DraftVariation[] => {
    const hook = str(v?.hook, 600);
    const body = str(v?.body, 8000);
    if (!hook && !body) return [];
    return [{
      id: `ai_${i}`,
      label: str(v.label, 60) || `Script ${i + 1}`,
      format: v.format === "thread" || v.format === "video" ? v.format : "post",
      hook,
      body,
      hashtags: strs(v.hashtags, 6).map((t) => t.replace(/[^\w#]/g, "")).filter((t) => t.length > 1),
      rationale: str(v.rationale, 300),
      alternateHooks: strs(v.alternateHooks, 3),
    }];
  });
  return list.length ? list : null;
}

/**
 * POST { orderId, tone?, request? }: three scripts for an order the caller is a party to. What to say comes from the
 * advertiser's brief; how to say it comes from the creator's measured writing style, or their niche without one.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "ai", 15, me);
  const body = await readBody<{ orderId: string; tone: string; request: string }>(req);
  const { order } = await orderFor(body.orderId, me);
  const brief = order.campaign?.brief;
  if (!brief?.productName) throw new HttpError(409, "The advertiser did not write a brief for this order, so there is nothing to write about.");
  const tone = Object.hasOwn(TONES, body.tone ?? "") ? body.tone! : "natural";
  const hashtag = order.campaign?.hashtag ?? CAMPAIGN_HASHTAG;
  const creator = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, order.influencerAddress));
  const platform = (creator && scanPlatformOf(creator.platform)) || "x";

  const { posts, note: scanNote } = await postsForStyle(creator);
  const style = analyzeStyle(posts);
  const niche = nicheById(creator?.niche) ?? detectNiche(posts.map((p) => p.text));
  const notes = [scanNote];

  let written: { value: DraftVariation[]; model: string } | null = null;
  if (llmConfigured()) {
    try {
      written = await askModel(prompt(brief, hashtag, platform, creator?.handle ?? "the creator", style, niche, tone, text(body.request, 500)), acceptVariations);
    } catch {
      notes.push("The AI model did not answer, so these are laid out from the brief without it.");
    }
  } else {
    notes.push("No AI model is set up on this server, so these are laid out from the brief without one.");
  }

  const basis: DraftBasis = {
    writer: written ? "llm" : "template",
    model: written?.model,
    styleSource: style ? "posts" : niche ? "niche" : "none",
    postsAnalyzed: style?.postsAnalyzed ?? 0,
    styleSummary: style?.summary ?? [],
    niche: niche?.label ?? null,
    brief,
    note: notes.filter(Boolean).join(" ") || undefined,
  };
  const variations = written?.value ?? composeScripts({ brief, hashtag, platform, style, niche });
  return NextResponse.json({ variations: variations.map((v) => enforceRequirements(v, brief, hashtag)), basis });
});
