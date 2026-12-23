/** Who may call /api from a browser. Pure functions so the rules can be tested without a server. */

export const parseAllowedOrigins = (value: string | undefined): string[] =>
  (value ?? "").split(",").map((o) => o.trim().replace(/\/$/, "")).filter((o) => /^https?:\/\/[^/*]+$/.test(o));

export type OriginDecision = "none" | "same" | "allowed" | "foreign";

export function classifyOrigin(origin: string | null, host: string | null, allowed: string[]): OriginDecision {
  if (!origin) return "none"; // not a cross-origin browser request (server-to-server, curl, same-origin GET)
  if (allowed.includes(origin)) return "allowed";
  try {
    return new URL(origin).host === host ? "same" : "foreign";
  } catch {
    return "foreign"; // "null" origin: sandboxed frames, file://
  }
}

export const corsHeaders = (origin: string): Record<string, string> => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "600",
});
