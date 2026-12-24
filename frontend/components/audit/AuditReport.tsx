import { CheckCircle2, ExternalLink, MinusCircle, XCircle } from "lucide-react";
import { Stat, type Tone } from "@/components/ui";
import type { AuditReport as Report, Verdict } from "@/lib/audit/types";
import { cn, formatCount, formatTime } from "@/lib/utils";

const VERDICT: Record<Verdict, { label: string; tone: Tone }> = {
  verified: { label: "Verified", tone: "good" },
  flagged: { label: "Problems found", tone: "bad" },
  partial: { label: "Partly verified", tone: "warn" },
  unverifiable: { label: "Could not verify", tone: "warn" },
};
const TEXT: Record<Tone, string> = { good: "text-good", warn: "text-warn", bad: "text-bad", info: "text-ink" };

/** One audit: verdict, counts, checks and warning signs. `compact` leaves out the text of the post. */
export function AuditReport({ report, compact }: { report: Report; compact?: boolean }) {
  const v = VERDICT[report.verdict];
  const s = report.snapshot;
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-panel">
      <div className="flex items-start justify-between gap-6 p-5">
        <div className="min-w-0">
          <h3 className={TEXT[v.tone]}>{v.label}</h3>
          <p className="mt-1 break-words text-sm">{report.error ? `${report.summary} ${report.error}.` : report.summary}</p>
        </div>
        {report.authenticityScore !== null && (
          <div className="shrink-0 text-right">
            <div className="display num text-4xl">{report.authenticityScore}</div>
            <div className="mt-1 text-sm text-ink-soft">authenticity of 100</div>
          </div>
        )}
      </div>

      {s && (
        <div className="space-y-4 border-t border-line p-5">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Views" value={formatCount(s.views)} />
            <Stat label="Likes" value={formatCount(s.likes)} />
            <Stat label="Reposts" value={formatCount(s.reposts)} />
            <Stat label="Replies" value={formatCount(s.replies)} />
          </div>
          <p className="text-sm text-ink-soft">
            {[s.author && `@${s.author}`, s.authorFollowers !== null && `${s.authorFollowers.toLocaleString("en-US")} followers`, s.postedAt && `posted ${formatTime(s.postedAt)}`, `read ${formatTime(s.fetchedAt)}`].filter(Boolean).join(", ")}
          </p>
          {!compact && s.text && <blockquote className="line-clamp-5 whitespace-pre-line rounded bg-well px-4 py-3 text-sm">{s.text}</blockquote>}
        </div>
      )}

      {(report.checks.length > 0 || report.flags.length > 0) && (
        <ul className="space-y-2 border-t border-line p-5 text-sm">
          {report.checks.map((c) => {
            const Icon = c.pass === true ? CheckCircle2 : c.pass === false ? XCircle : MinusCircle;
            return (
              <li key={c.id} className="flex items-start gap-2.5">
                <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", c.pass === true ? "text-good" : c.pass === false ? "text-bad" : "text-ink-soft")} aria-label={c.pass === true ? "Passed" : c.pass === false ? "Failed" : "Unknown"} />
                <span>
                  <span className="font-medium">{c.label}.</span> <span className="text-ink-soft">{c.detail}</span>
                </span>
              </li>
            );
          })}
          {report.flags.map((f, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <XCircle className={cn("mt-0.5 h-4 w-4 shrink-0", f.severity === "low" ? "text-warn" : "text-bad")} aria-label={`${f.severity} severity signal`} />
              <span>{f.message}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-well px-5 py-3 text-sm text-ink-soft">
        <span title="Changes if any part of this report is edited">
          Report hash <span className="font-mono text-xs">{report.reportHash.slice(0, 18)}…</span>
        </span>
        {!s?.source.startsWith("Simulated") && (
          <a href={report.url} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">
            Open the post <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}
