import { NextResponse } from "next/server";
import { detectNiche, nicheById } from "@/lib/ai/niches";
import { fetchProfile, scanPosts } from "@/lib/audit/profile";
import { ownershipCode } from "@/lib/creatorRegistration";
import type { InfluencerProfile } from "@/lib/icp-agent";
import { canisterEnabled, readCanisterCreators, syncCreatorToCanister } from "@/lib/server/canisterBridge";
import { HttpError, rateLimit, readBody, requireSession, route, sameAddress, text } from "@/lib/server/http";
import { PLATFORM_LABEL, profileFromScan, readInfluencers, removeInfluencer, upsertInfluencer } from "@/lib/server/influencerStore";
import { recordPosts } from "@/lib/server/postStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let canisterCache: { at: number; byAddress: Map<string, InfluencerProfile> } | null = null;

/** Overlays the metrics stored in the ICP canister onto the locally known creators. */
async function withCanisterMetrics(list: InfluencerProfile[]): Promise<InfluencerProfile[]> {
  if (!canisterEnabled()) return list;
  try {
    if (!canisterCache || Date.now() - canisterCache.at > 30_000) {
      const remote = await readCanisterCreators();
      canisterCache = { at: Date.now(), byAddress: new Map(remote.map((r) => [r.evmAddress.toLowerCase(), r])) };
    }
    return list.map((inf) => {
      const r = canisterCache!.byAddress.get(inf.evmAddress.toLowerCase());
      if (!r) return inf;
      return {
        ...inf,
        followers: r.followers,
        engagementRateBps: r.engagementRateBps,
        botScorePct: r.botScorePct,
        verified: inf.verified ? { ...inf.verified, source: "icp-canister" as const } : inf.verified,
      };
    });
  } catch {
    return list; // canister unreachable: show the locally stored numbers
  }
}

/** Canister errors can name hosts and principals, so visitors only learn whether the sync worked. */
const publicView = (inf: InfluencerProfile) =>
  inf.canisterSync ? { ...inf, canisterSync: { at: inf.canisterSync.at, ok: inf.canisterSync.ok } } : inf;

/** GET: the creator directory. Public. */
export const GET = route(async () => NextResponse.json((await withCanisterMetrics(await readInfluencers())).map(publicView)));

/**
 * POST { platform: "x" | "youtube", handle, niche? }: the signed-in wallet registers as a creator, and becomes the only
 * wallet their campaigns pay. The session proves the wallet; ownershipCode(wallet) in the profile bio or a recent post
 * proves the account. Followers, typical reach and engagement are measured from recent posts, not entered by hand.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "register", 6, me);
  const body = await readBody<{ platform: string; handle: string; niche: string }>(req);
  if (body.platform !== "x" && body.platform !== "youtube") {
    throw new HttpError(400, "Choose X or YouTube. The other platforms do not publish view counts, so reach cannot be verified.");
  }

  let profile, posts;
  try {
    profile = await fetchProfile(body.platform, text(body.handle, 200));
    posts = await scanPosts(profile, 2);
  } catch (e: any) {
    throw new HttpError(422, e?.message || "Could not read that profile.");
  }
  // Payouts are matched to creators by wallet, so one wallet cannot belong to two creators.
  const label = PLATFORM_LABEL[profile.platform];
  const owner = (await readInfluencers()).find((i) => sameAddress(i.evmAddress, me));
  if (owner && !(owner.platform === label && owner.handle.toLowerCase() === `@${profile.handle}`.toLowerCase())) {
    throw new HttpError(409, `This wallet already belongs to ${owner.handle} (${owner.platform}).`);
  }
  const code = ownershipCode(me);
  if (![profile.bio, ...posts.map((p) => p.text)].some((t) => t.toLowerCase().includes(code.toLowerCase()))) {
    throw new HttpError(403, `${code} is not in @${profile.handle}'s bio or recent posts yet. Add it, wait a minute, then try again.`, "code_missing");
  }

  const niche = nicheById(body.niche) ?? detectNiche(posts.map((p) => p.text));
  let inf: InfluencerProfile = { ...profileFromScan(profile, me, posts), niche: niche?.id };
  if (canisterEnabled()) {
    try {
      await syncCreatorToCanister(inf);
      inf = { ...inf, canisterSync: { at: Date.now(), ok: true } };
      canisterCache = null;
    } catch (e: any) {
      console.error("[canister sync]", e?.message);
      inf = { ...inf, canisterSync: { at: Date.now(), ok: false, error: e?.message || String(e) } };
    }
  }
  await upsertInfluencer(inf);
  await recordPosts(inf, posts);
  return NextResponse.json(publicView(inf));
});

/** DELETE: the signed-in creator takes their own profile out of the directory. */
export const DELETE = route(async () => {
  const me = await requireSession();
  const mine = (await readInfluencers()).find((i) => i.registered && sameAddress(i.evmAddress, me));
  if (!mine) throw new HttpError(404, "This wallet has no creator profile.");
  await removeInfluencer(mine.platform, mine.handle);
  return NextResponse.json({ ok: true });
});
