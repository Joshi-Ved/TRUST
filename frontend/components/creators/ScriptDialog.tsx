"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button, Dialog, Field, Loading, Notice } from "@/components/ui";
import type { DraftBasis, DraftVariation } from "@/lib/ai/compose";
import { checkDisclosure } from "@/lib/ai/disclosure";
import { api } from "@/lib/api";
import type { Order } from "@/lib/icp-agent";
import { cn } from "@/lib/utils";

const TONES = [["natural", "My own voice"], ["energetic", "Energetic"], ["technical", "Technical"], ["story", "Story"], ["minimal", "Minimal"]];
const EDITS = [["hook", "Stronger opening"], ["shorten", "Shorter"], ["simplify", "Simpler"], ["technical", "More precise"]];

/** Writes and edits scripts for an order, with the disclosure check always in view. */
export function ScriptDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const [tone, setTone] = useState("natural");
  const [request, setRequest] = useState("");
  const [scripts, setScripts] = useState<DraftVariation[]>([]);
  const [basis, setBasis] = useState<DraftBasis | null>(null);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState<string | null>("write");
  const [error, setError] = useState<string | null>(null);
  const [change, setChange] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const write = useCallback(async (t: string, r: string) => {
    setBusy("write");
    setError(null);
    setChange(null);
    try {
      const res = await api<{ variations: DraftVariation[]; basis: DraftBasis }>("/api/ai/generate-draft", { method: "POST", body: { orderId: order.orderId, tone: t, request: r } });
      setScripts(res.variations);
      setBasis(res.basis);
      setIndex(0);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }, [order.orderId]);

  useEffect(() => {
    write("natural", "");
  }, [write]);

  const s = scripts[index];
  const update = (patch: Partial<DraftVariation>) => setScripts((all) => all.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  const edit = async (action: string) => {
    setBusy(action);
    setError(null);
    setChange(null);
    try {
      const r = await api<{ hook: string; body: string; changes: string }>("/api/ai/script-doctor", { method: "POST", body: { hook: s.hook, body: s.body, action } });
      update({ hook: r.hook, body: r.body });
      setChange(r.changes);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const full = s ? [s.hook, s.body, s.hashtags.join(" ")].filter(Boolean).join("\n\n") : "";
  const disclosure = s && checkDisclosure(`${s.hook}\n${s.body}`);

  return (
    <Dialog open onClose={onClose} title={`Script for ${order.campaign?.brief?.productName ?? "this order"}`} wide>
      <div className="space-y-5">
        <form
          className="grid items-end gap-3 sm:grid-cols-[180px_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            write(tone, request);
          }}
        >
          <Field label="Tone">
            {(p) => (
              <select {...p} className="control" value={tone} onChange={(e) => setTone(e.target.value)}>
                {TONES.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Anything to include? (optional)">{(p) => <input {...p} className="control" maxLength={500} value={request} onChange={(e) => setRequest(e.target.value)} />}</Field>
          <Button type="submit" look="solid" busy={busy === "write"} disabled={!!busy}>
            Write again
          </Button>
        </form>

        {error && <Notice tone="bad">{error}</Notice>}
        {busy === "write" && !s && <Loading label="Writing scripts" />}
        {basis && (
          <p className="text-sm text-ink-soft">
            {basis.writer === "llm" ? `Written by ${basis.model}. ` : ""}
            {basis.styleSource === "posts" ? `Matched to ${basis.postsAnalyzed} of your posts: ${basis.styleSummary.slice(0, 3).join(" ")}` : basis.styleSource === "niche" ? `Written for ${basis.niche}, because there are too few of your posts to learn from.` : ""} {basis.note}
          </p>
        )}

        {s && (
          <>
            <div role="tablist" aria-label="Scripts" className="flex flex-wrap gap-1 border-b border-line">
              {scripts.map((v, i) => (
                <button key={v.id} role="tab" type="button" aria-selected={i === index} onClick={() => (setIndex(i), setChange(null))} className={cn("px-3 py-2 text-sm font-semibold", i === index ? "shadow-[inset_0_-3px_0_rgb(var(--flame))]" : "text-ink-soft hover:text-ink")}>
                  {v.label}
                </button>
              ))}
            </div>
            <Field label="Opening line">{(p) => <textarea {...p} rows={2} className="control" value={s.hook} onChange={(e) => update({ hook: e.target.value })} />}</Field>
            {s.alternateHooks.length > 0 && (
              <div className="!mt-2 flex flex-wrap gap-2">
                {s.alternateHooks.map((h) => (
                  <button key={h} type="button" onClick={() => update({ hook: h, alternateHooks: [...s.alternateHooks.filter((x) => x !== h), s.hook] })} className="rounded border border-line px-2.5 py-1 text-left text-sm hover:border-ink-soft">
                    {h}
                  </button>
                ))}
              </div>
            )}
            <Field label="Script" hint={s.rationale}>{(p) => <textarea {...p} rows={10} className="control" value={s.body} onChange={(e) => update({ body: e.target.value })} />}</Field>
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-sm font-semibold">Ask AI to make it</span>
              {EDITS.map(([id, label]) => (
                <Button key={id} small busy={busy === id} disabled={!!busy} onClick={() => edit(id)}>
                  {label}
                </Button>
              ))}
            </div>
            {change && <Notice>{change}</Notice>}
            <Notice tone={disclosure!.ok ? "good" : "bad"}>
              {disclosure!.detail}{" "}
              {!disclosure!.ok && (
                <button type="button" className="font-semibold underline" onClick={() => edit("disclosure")}>
                  Fix it
                </button>
              )}
            </Notice>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <span className="text-sm text-ink-soft">{s.hashtags.join(" ")}</span>
              <div className="flex gap-2">
                {s.format !== "video" && (
                  <Button onClick={() => window.open(`https://x.com/intent/post?text=${encodeURIComponent(full)}`, "_blank", "noopener")}>Open in X</Button>
                )}
                <Button look="primary" onClick={() => navigator.clipboard.writeText(full).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
                  {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} {copied ? "Copied" : "Copy script"}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
