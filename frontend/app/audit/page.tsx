"use client";

import { useState, type FormEvent } from "react";
import { AuditReport } from "@/components/audit/AuditReport";
import { Button, Field, Notice, PageHeader, Panel } from "@/components/ui";
import { api } from "@/lib/api";
import type { AuditReport as Report } from "@/lib/audit/types";

const split = (s: string) => s.split(/[\s,]+/).filter(Boolean);

export default function AuditPage() {
  const [form, setForm] = useState({ url: "", handle: "", views: "", hashtags: "" });
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      setReport(
        await api("/api/audit", {
          method: "POST",
          body: { url: form.url, expectedHandle: form.handle || undefined, targetViews: Number(form.views) || undefined, requirements: { hashtags: split(form.hashtags) } },
        })
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Check any post">Paste a link. We read what the platform shows right now and look for signs of bought views.</PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
        <Panel className="p-5">
          <form onSubmit={submit} className="space-y-4">
            <Field label="Link to the post" hint="X, YouTube, Instagram or TikTok.">{(p) => <input {...p} type="url" required className="control" placeholder="https://x.com/…" value={form.url} onChange={set("url")} />}</Field>
            <Field label="Posted by (optional)">{(p) => <input {...p} className="control" placeholder="@handle" value={form.handle} onChange={set("handle")} />}</Field>
            <Field label="Views it should have (optional)">{(p) => <input {...p} className="control num" inputMode="numeric" value={form.views} onChange={set("views")} />}</Field>
            <Field label="Hashtags it should have (optional)">{(p) => <input {...p} className="control" placeholder="#ad" value={form.hashtags} onChange={set("hashtags")} />}</Field>
            <Button type="submit" look="primary" className="w-full" busy={busy}>
              {busy ? "Reading the post" : "Check the post"}
            </Button>
          </form>
        </Panel>
        <div aria-live="polite">
          {error && <Notice tone="bad">{error}</Notice>}
          {report && <AuditReport report={report} />}
          {!report && !error && <p className="p-2 text-ink-soft">The report appears here. Counts a platform does not publish are shown as not public, never estimated.</p>}
        </div>
      </div>
    </>
  );
}
