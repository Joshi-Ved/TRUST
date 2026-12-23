"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Sparkles, Trash2, Upload } from "lucide-react";
import { BarList, TimeChart, type Point } from "@/components/charts";
import { Button, Dialog, Field, Loading, Notice, PageHeader, Panel } from "@/components/ui";
import { RequireSignIn } from "@/components/web3/RequireSignIn";
import { api } from "@/lib/api";
import type { LakeColumn, LakeTable, QueryResult } from "@/lib/server/lake";
import { cn, formatDate } from "@/lib/utils";

const KINDS = { live: "Live from the app and the chain", spark: "Made by the Spark job", uploaded: "Uploaded by you" };
const STARTERS: { needs: string; label: string; sql: string }[] = [
  { needs: "posts", label: "Views by creator", sql: "SELECT handle, round(avg(views)) AS average_views\nFROM posts\nGROUP BY handle\nORDER BY average_views DESC" },
  { needs: "posts", label: "Views by day", sql: "SELECT date_trunc('day', posted_at) AS day, sum(views) AS views\nFROM posts\nGROUP BY day\nORDER BY day" },
  { needs: "posts", label: "Best weekday to post", sql: "SELECT dayname(posted_at) AS weekday, round(median(views)) AS typical_views, count(*) AS posts\nFROM posts\nGROUP BY weekday\nORDER BY typical_views DESC" },
  { needs: "escrow_events", label: "Money through escrow", sql: "SELECT event, sum(amount_usdc) AS usdc, count(*) AS orders\nFROM escrow_events\nGROUP BY event" },
  { needs: "synthetic_post_anomalies", label: "Fake views at scale", sql: "SELECT reason, count(*) AS posts\nFROM synthetic_post_anomalies\nGROUP BY reason\nORDER BY posts DESC" },
  { needs: "synthetic_creator_segments", label: "Creator segments", sql: "SELECT 'Segment ' || segment AS segment_name, count(*) AS creators, round(median(typical_views)) AS typical_views, round(avg(engagement_pct), 2) AS engagement_pct\nFROM synthetic_creator_segments\nGROUP BY segment\nORDER BY typical_views DESC" },
];

const isNumber = (c: LakeColumn) => /INT|DOUBLE|FLOAT|DECIMAL/.test(c.type);
const isTime = (c: LakeColumn) => /^(DATE|TIMESTAMP)/.test(c.type);

export default function DataPage() {
  return (
    <>
      <PageHeader title="Ask the data">Creators, posts and escrow payments in one place, with your own files next to them. Ask in plain words or write SQL.</PageHeader>
      <RequireSignIn why="Sign in to query the data. Files you upload are visible only to your wallet.">
        <Workbench />
      </RequireSignIn>
    </>
  );
}

function Workbench() {
  const [tables, setTables] = useState<LakeTable[] | null>(null);
  const [question, setQuestion] = useState("");
  const [sql, setSql] = useState(STARTERS[0].sql);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [profile, setProfile] = useState<{ table: string; result: QueryResult | null; error?: string } | null>(null);

  const run = useCallback(async (query: string) => {
    setBusy("run");
    setError(null);
    setNote(null);
    try {
      setResult(await api("/api/lake/query", { method: "POST", body: { sql: query } }));
    } catch (e: any) {
      setResult(null);
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    api<LakeTable[]>("/api/lake").then(setTables, (e) => (setTables([]), setError(e.message)));
    run(STARTERS[0].sql);
  }, [run]);

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("ask");
    setAskError(null);
    try {
      const r = await api<{ sql: string; note: string; model: string; result: QueryResult }>("/api/ai/ask", { method: "POST", body: { question } });
      setSql(r.sql);
      setResult(r.result);
      setNote(`${r.note} Query written by ${r.model}; check it below.`);
      setError(null);
    } catch (err: any) {
      setAskError(err.message);
    } finally {
      setBusy(null);
    }
  };
  const openProfile = async (table: string) => {
    setProfile({ table, result: null });
    try {
      const r = await api<QueryResult>(`/api/lake/profile?table=${encodeURIComponent(table)}`);
      setProfile((p) => (p?.table === table ? { table, result: r } : p));
    } catch (e: any) {
      setProfile((p) => (p?.table === table ? { table, result: null, error: e.message } : p));
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[290px_minmax(0,1fr)]">
      <Panel className="order-2 p-5 lg:order-1">
        <h2>Tables</h2>
        {!tables ? (
          <Loading label="Loading tables" />
        ) : (
          (["live", "spark", "uploaded"] as const).map((kind) => {
            const list = tables.filter((t) => t.kind === kind);
            return (
              <div key={kind} className="mt-4">
                <h3 className="text-sm">{KINDS[kind]}</h3>
                {list.length === 0 && <p className="text-sm text-ink-soft">{kind === "spark" ? "Nothing yet. Run the job in services/spark." : "Nothing yet."}</p>}
                <ul className="mt-1">
                  {list.map((t) => (
                    <li key={t.name} className="flex items-center gap-1">
                      <button type="button" onClick={() => openProfile(t.name)} className="flex min-w-0 flex-1 items-baseline justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-well">
                        <span className="truncate font-mono text-[13px]">{t.name}</span>
                        <span className="num shrink-0 text-xs text-ink-soft">{t.rows.toLocaleString("en-US")}</span>
                      </button>
                      {kind === "uploaded" && <Remove name={t.name} onDone={setTables} onError={setError} />}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })
        )}
        <UploadForm onDone={setTables} />
      </Panel>

      <div className="order-1 min-w-0 space-y-5 lg:order-2">
        <Panel className="space-y-3 p-5">
          <form onSubmit={ask} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <Field label="Your question">{(p) => <input {...p} className="control" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Which creators beat 50,000 views most often?" />}</Field>
            </div>
            <Button type="submit" look="primary" busy={busy === "ask"} disabled={!!busy || question.trim().length < 4}>
              {busy !== "ask" && <Sparkles className="h-4 w-4" aria-hidden />} Ask
            </Button>
          </form>
          {askError && <Notice tone="warn">{askError}</Notice>}
        </Panel>

        <Panel className="space-y-3 p-5">
          <Field label="SQL">
            {(p) => (
              <textarea
                {...p}
                rows={6}
                spellCheck={false}
                className="control font-mono !text-[13px] leading-relaxed"
                value={sql}
                onChange={(e) => setSql(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !busy) run(sql);
                }}
              />
            )}
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button look="solid" small busy={busy === "run"} disabled={!!busy} onClick={() => run(sql)}>
              Run query
            </Button>
            {STARTERS.filter((s) => tables?.some((t) => t.name === s.needs)).map((s) => (
              <Button key={s.label} small disabled={!!busy} onClick={() => (setSql(s.sql), run(s.sql))}>
                {s.label}
              </Button>
            ))}
          </div>
        </Panel>

        {error && <Notice tone="bad"><span className="whitespace-pre-wrap font-mono text-[13px]">{error}</span></Notice>}
        {result && <Result result={result} note={note} />}
      </div>

      <Dialog open={!!profile} onClose={() => setProfile(null)} title={profile?.table ?? ""} wide>
        {profile?.error ? <Notice tone="bad">{profile.error}</Notice> : profile?.result ? <DataTable result={profile.result} /> : <Loading label="Summarising columns" />}
      </Dialog>
    </div>
  );
}

function Result({ result, note }: { result: QueryResult; note: string | null }) {
  const numbers = result.columns.map((c, i) => ({ c, i })).filter(({ c }) => isNumber(c));
  const [chosen, setChosen] = useState(0);
  useEffect(() => setChosen(0), [result]);
  const measure = numbers[Math.min(chosen, numbers.length - 1)];
  const axis = result.columns.findIndex((c, i) => i !== measure?.i && (isTime(c) || c.type === "VARCHAR"));

  const points = useMemo<Point[]>(() => {
    if (!measure || axis < 0) return [];
    const time = isTime(result.columns[axis]);
    return result.rows
      .filter((r) => r[axis] !== null && typeof r[measure.i] === "number")
      .map((r) => ({ label: time ? formatDate(Date.parse(String(r[axis]).replace(" ", "T") + (String(r[axis]).includes(":") ? "Z" : ""))) : String(r[axis]), value: r[measure.i] as number }));
  }, [result, measure, axis]);
  const time = axis >= 0 && isTime(result.columns[axis]);
  // Repeated labels mean the rows are not one series, so a chart would mislead.
  const chartable = points.length > 1 && points.every((p) => p.value >= 0) && new Set(points.map((p) => p.label)).size === points.length && (time || points.length <= 25);

  return (
    <Panel className="p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2>{result.rows.length === 1 ? "1 row" : `${result.rows.length.toLocaleString("en-US")} rows`}</h2>
        <span className="num text-sm text-ink-soft">
          {result.truncated && "Only the first 1,000 are shown. "}
          {result.ms} ms
        </span>
      </div>
      {note && <p className="mb-4 text-sm">{note}</p>}
      {chartable && (
        <div className="mb-6 space-y-3">
          {numbers.length > 1 ? (
            <label className="flex items-center gap-2 text-sm">
              Chart
              <select className="control !min-h-0 !w-auto !py-1 text-sm" value={chosen} onChange={(e) => setChosen(Number(e.target.value))}>
                {numbers.map(({ c }, i) => (
                  <option key={c.name + i} value={i}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="text-sm font-semibold">{measure!.c.name}</div>
          )}
          {time ? <TimeChart name={measure!.c.name} points={points} /> : <BarList points={points} />}
        </div>
      )}
      {result.rows.length ? <DataTable result={result} /> : <p className="text-ink-soft">The query ran and matched nothing.</p>}
    </Panel>
  );
}

function DataTable({ result }: { result: QueryResult }) {
  return (
    <div className="max-h-[420px] overflow-auto rounded border border-line" tabIndex={0} role="region" aria-label="Result rows">
      <table className="data num">
        <thead className="sticky top-0 bg-panel">
          <tr>
            {result.columns.map((c, i) => (
              <th key={i} title={c.type} className={cn(isNumber(c) && "text-right")}>
                {c.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.slice(0, 200).map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j} className={cn("max-w-[280px] truncate", isNumber(result.columns[j]) && "text-right")} title={v === null ? undefined : String(v)}>
                  {v === null ? <span className="text-ink-soft">empty</span> : typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 4 }) : typeof v === "object" ? JSON.stringify(v) : String(v)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.rows.length > 200 && <p className="border-t border-line p-3 text-sm text-ink-soft">Showing 200 of {result.rows.length.toLocaleString("en-US")} rows.</p>}
    </div>
  );
}

function UploadForm({ onDone }: { onDone: (t: LakeTable[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > 50 * 1024 * 1024) return setError("Files can be up to 50 MB.");
    setBusy(true);
    try {
      const form = new FormData();
      form.set("name", file.name);
      form.set("file", file);
      onDone(await api("/api/lake/datasets", { method: "POST", body: form }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-5 space-y-2 border-t border-line pt-4">
      <label className={cn("flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded border border-dashed border-ink-soft/60 px-3 py-2 text-sm font-semibold hover:bg-well focus-within:outline focus-within:outline-2 focus-within:outline-marine", busy && "opacity-60")}>
        <Upload className="h-4 w-4" aria-hidden /> {busy ? "Importing…" : "Upload CSV or Parquet"}
        <input type="file" accept=".csv,.parquet" className="sr-only" disabled={busy} onChange={(e) => (send(e.target.files?.[0]), (e.target.value = ""))} />
      </label>
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  );
}

function Remove({ name, onDone, onError }: { name: string; onDone: (t: LakeTable[]) => void; onError: (m: string) => void }) {
  return (
    <button
      type="button"
      aria-label={`Delete ${name}`}
      className="rounded p-1.5 text-ink-soft hover:text-bad"
      onClick={async () => {
        if (!window.confirm(`Delete ${name}? This cannot be undone.`)) return;
        try {
          onDone(await api(`/api/lake/datasets?name=${encodeURIComponent(name)}`, { method: "DELETE" }));
        } catch (e: any) {
          onError(e.message);
        }
      }}
    >
      <Trash2 className="h-4 w-4" />
    </button>
  );
}
