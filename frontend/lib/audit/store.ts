import { readJson, updateJson } from "@/lib/server/jsonStore";
import type { AuditReport, Snapshot } from "./types";

const FILE = "audits.json";
const MAX_ORDER_REPORTS = 1000;
const MAX_OTHER_REPORTS = 200;

export async function snapshotsFor(url: string): Promise<Snapshot[]> {
  const all = await readJson<AuditReport[]>(FILE, []);
  return all
    .filter((r) => r.snapshot && r.url === url)
    .map((r) => r.snapshot!)
    .sort((a, b) => a.fetchedAt - b.fetchedAt);
}

/** Audits without an order are open to anyone, so they are trimmed separately and cannot push out the evidence for a payout. */
export const saveReport = (report: AuditReport) =>
  updateJson<AuditReport[]>(FILE, [], (all) => {
    const next = [...all, report];
    const keep = new Set([...next.filter((r) => r.orderId).slice(-MAX_ORDER_REPORTS), ...next.filter((r) => !r.orderId).slice(-MAX_OTHER_REPORTS)]);
    return next.filter((r) => keep.has(r));
  });

export async function reportsFor(orderId: string): Promise<AuditReport[]> {
  return (await readJson<AuditReport[]>(FILE, [])).filter((r) => r.orderId === orderId).sort((a, b) => b.generatedAt - a.generatedAt);
}
