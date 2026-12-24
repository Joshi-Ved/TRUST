import { DEMO_INFLUENCERS, type InfluencerProfile } from "@/lib/icp-agent";
import { anomalyFlags } from "@/lib/audit/analyze";
import type { ProfileInfo, ScanPlatform } from "@/lib/audit/profile";
import type { Snapshot } from "@/lib/audit/types";
import { isLocalDemo } from "./evm";
import { HttpError, sameAddress } from "./http";
import { readJson, updateJson } from "./jsonStore";

const FILE = "influencers.json";

export const PLATFORM_LABEL: Record<ScanPlatform, string> = { x: "X / Twitter", youtube: "YouTube" };

/** The scanner for a platform label, or null if the platform does not publish view counts. */
export const scanPlatformOf = (label: string): ScanPlatform | null =>
  label === PLATFORM_LABEL.x ? "x" : label === PLATFORM_LABEL.youtube ? "youtube" : null;

const sameHandle = (a: InfluencerProfile, b: InfluencerProfile) =>
  a.platform === b.platform && a.handle.toLowerCase() === b.handle.toLowerCase();

/** Registered creators, plus the demo creators on the local chain (their keys are public, so nowhere else). */
export async function readInfluencers(): Promise<InfluencerProfile[]> {
  const registered = await readJson<InfluencerProfile[]>(FILE, []);
  if (!isLocalDemo()) return registered;
  return [...registered, ...DEMO_INFLUENCERS.filter((s) => !registered.some((r) => sameHandle(r, s)))];
}

/** Adds a creator, or replaces the entry for the same account. */
export const upsertInfluencer = (inf: InfluencerProfile) =>
  updateJson<InfluencerProfile[]>(FILE, [], (all) => {
    // Checked inside the write lock: payouts find the creator by wallet, so two creators must never share one.
    const other = all.find((r) => sameAddress(r.evmAddress, inf.evmAddress) && !sameHandle(r, inf));
    if (other) throw new HttpError(409, `This wallet already belongs to ${other.handle} (${other.platform}).`);
    return [inf, ...all.filter((r) => !sameHandle(r, inf))];
  });

/** Takes a creator out of the directory. */
export const removeInfluencer = (platform: string, handle: string) =>
  updateJson<InfluencerProfile[]>(FILE, [], (all) =>
    all.filter((r) => !(r.platform === platform && r.handle.toLowerCase() === handle.toLowerCase()))
  );

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

/** Profile stats measured from the creator's recent public posts, not self-reported. */
export function profileFromScan(profile: ProfileInfo, evmAddress: string, posts: Snapshot[]): InfluencerProfile {
  const withViews = posts.filter((p) => p.views !== null && p.views > 0);
  const views = withViews.reduce((a, p) => a + p.views!, 0);
  const likes = withViews.reduce((a, p) => a + (p.likes ?? 0), 0);
  const flagged = withViews.filter((p) => anomalyFlags(p, []).some((f) => f.severity !== "low")).length;
  return {
    principal: "",
    evmAddress,
    handle: `@${profile.handle}`,
    platform: PLATFORM_LABEL[profile.platform],
    followers: profile.followers ?? 0,
    avgViews: median(withViews.map((p) => p.views!)),
    engagementRateBps: views ? Math.round((likes / views) * 10_000) : 0,
    // Share of recent posts showing manipulation signals, on the same 0-12 scale as the seed data.
    botScorePct: withViews.length ? Math.round((flagged / withViews.length) * 12) : 0,
    registered: { addedAt: Date.now(), profileUrl: profile.profileUrl, scannedAt: Date.now(), postsSampled: withViews.length },
  };
}
