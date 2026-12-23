import { NextResponse } from "next/server";
import { nicheById } from "@/lib/ai/niches";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress, text } from "@/lib/server/http";
import { readInfluencers } from "@/lib/server/influencerStore";
import { askModel, DATA_RULE, quoted } from "@/lib/server/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST { about, creator? }: turns the advertiser's rough notes into a campaign brief. The model may only reorganise what
 * the notes say, because creators repeat the brief as fact. The link is never written by the model.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "ai", 15, me);
  const body = await readBody<{ about: string; creator: string }>(req);
  const about = text(body.about, 2000);
  if (about.length < 10) throw new HttpError(400, "Describe the product in a sentence or two first.");
  const creator = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, body.creator));
  const niche = nicheById(creator?.niche);

  const { value, model } = await askModel(
    {
      temperature: 0.4,
      system: `You turn an advertiser's notes into a brief for a sponsored post. ${DATA_RULE}
Rules:
- Use only facts from the notes. If something important is missing, write a question in "missing" instead of guessing.
- 2 to 4 points, one line each, concrete, under 20 words, no slogans.
${creator ? `- The creator is ${creator.handle} on ${creator.platform}${niche ? `, writing for ${niche.voice.audience}` : ""}. Order the points by what that audience cares about.` : ""}
Return JSON only: {"productName":string,"points":string[],"missing":string[]}`,
      user: quoted("notes", about),
    },
    (j) => {
      const points = Array.isArray(j.points) ? j.points.map((p) => text(p, 200)).filter(Boolean).slice(0, 4) : [];
      const productName = text(j.productName, 120);
      return points.length && productName
        ? { productName, keyMessage: points.join("\n"), missing: Array.isArray(j.missing) ? j.missing.map((m) => text(m, 160)).filter(Boolean).slice(0, 3) : [] }
        : null;
    }
  );
  return NextResponse.json({ ...value, model });
});
