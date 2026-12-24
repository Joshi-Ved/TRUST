/** Who may call /api from a browser. Pure functions so the rules can be tested without a server. */

/** Reads CORS_ALLOWED_ORIGINS. Entries that are not a plain http(s) origin, such as "*", are dropped. */
export const parseAllowedOrigins = (value: string | undefined): string[] =>
  (value ?? "").split(",").map((o) => o.trim().replace(/\/$/, "")).filter((o) => /^https?:\/\/[^/*]+$/.test(o));

export type OriginDecision = "none" | "same" | "allowed" | "foreign";

/** Decides what a request's Origin header means: absent, this site, a listed partner, or anyone else. */
export function classifyOrigin(origin: string | null, host: string | null, allowed: string[]): OriginDecision {
  if (!origin) return "none"; // not a cross-origin browser request (server-to-server, curl, same-origin GET)
  if (allowed.includes(origin)) return "allowed";
  try {
    return new URL(origin).host === host ? "same" : "foreign";
  } catch {
    return "foreign"; // "null" origin: sandboxed frames, file://
  }
}

/** Response headers that let one listed origin call the API with its session cookie. */
export const corsHeaders = (origin: string): Record<string, string> => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "600",
});
