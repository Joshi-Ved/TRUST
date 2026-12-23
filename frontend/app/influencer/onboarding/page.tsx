"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { Button, Field, Notice, PageHeader, Panel, Stat } from "@/components/ui";
import { RequireSignIn } from "@/components/web3/RequireSignIn";
import { useWallet } from "@/components/web3/WalletProvider";
import { NICHES } from "@/lib/ai/niches";
import { api } from "@/lib/api";
import { ownershipCode, type CreatorPlatform } from "@/lib/creatorRegistration";
import { formatCount } from "@/lib/utils";

interface Preview {
  handle: string;
  name: string | null;
  followers: number | null;
  medianViews: number;
  engagementRateBps: number;
  postsSampled: number;
  detectedNiche: string | null;
  style: string[];
}

export default function Onboarding() {
  const router = useRouter();
  const { address } = useWallet();
  const [platform, setPlatform] = useState<CreatorPlatform>("x");
  const [handle, setHandle] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [niche, setNiche] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const code = address ? ownershipCode(address) : "";

  const attempt = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const look = (e: FormEvent) => {
    e.preventDefault();
    attempt(async () => {
      const p = await api<Preview>(`/api/influencers/preview?platform=${platform}&handle=${encodeURIComponent(handle)}`);
      setPreview(p);
      setNiche(p.detectedNiche ?? "");
    });
  };
  const register = () =>
    attempt(async () => {
      await api("/api/influencers", { method: "POST", body: { platform, handle: preview!.handle, niche } });
      router.push("/influencer");
    });

  return (
    <>
      <PageHeader title="Link your account">Your numbers are measured from your public posts, so there is nothing to fill in by hand.</PageHeader>
      <RequireSignIn why="Sign in with the wallet you want to be paid to.">
        <div className="max-w-2xl space-y-6">
          <Panel className="p-6">
            <form onSubmit={look} className="space-y-4">
              <h2>1. Find your account</h2>
              <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
                <Field label="Platform">
                  {(p) => (
                    <select {...p} className="control" value={platform} onChange={(e) => (setPlatform(e.target.value as CreatorPlatform), setPreview(null))}>
                      <option value="x">X</option>
                      <option value="youtube">YouTube</option>
                    </select>
                  )}
                </Field>
                <Field label="Handle or profile link">{(p) => <input {...p} required className="control" placeholder="@you" value={handle} onChange={(e) => (setHandle(e.target.value), setPreview(null))} autoComplete="off" spellCheck={false} />}</Field>
              </div>
              <p className="text-sm text-ink-soft">Only X and YouTube publish view counts, so only they can prove reach.</p>
              <Button type="submit" look={preview ? "quiet" : "primary"} busy={busy && !preview} disabled={!handle.trim()}>
                Read my profile
              </Button>
            </form>
          </Panel>

          {preview && (
            <>
              <Panel className="space-y-5 p-6">
                <h2>2. Check what we measured</h2>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Stat label="Followers" value={formatCount(preview.followers)} />
                  <Stat label="Typical views" value={formatCount(preview.medianViews)} />
                  <Stat label="Engagement" value={`${(preview.engagementRateBps / 100).toFixed(1)}%`} />
                  <Stat label="Posts read" value={preview.postsSampled} />
                </div>
                {preview.style.length > 0 && (
                  <div className="text-sm">
                    <h3>How you write</h3>
                    <ul className="mt-1 list-disc pl-5 text-ink-soft">
                      {preview.style.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <Field label="Topic" hint="Used for scripts when there are too few posts to learn your style from.">
                  {(p) => (
                    <select {...p} className="control" value={niche} onChange={(e) => setNiche(e.target.value)}>
                      <option value="">Not sure</option>
                      {NICHES.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.label}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </Panel>
              <Panel className="space-y-4 p-6">
                <h2>3. Prove it is yours</h2>
                <p>Put this code in your bio or in a new post. You can remove it afterwards.</p>
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(code).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
                  className="flex w-full items-center justify-between rounded border border-line bg-well px-4 py-3 font-mono text-lg font-semibold hover:border-ink-soft"
                >
                  {code}
                  {copied ? <Check className="h-5 w-5 text-good" /> : <Copy className="h-5 w-5 text-ink-soft" />}
                  <span className="sr-only">{copied ? "Copied" : "Copy the code"}</span>
                </button>
                <Button look="primary" className="w-full" busy={busy} onClick={register}>
                  {busy ? "Looking for the code" : "I added it, link my account"}
                </Button>
              </Panel>
            </>
          )}
          {error && <Notice tone="bad">{error}</Notice>}
        </div>
      </RequireSignIn>
    </>
  );
}
