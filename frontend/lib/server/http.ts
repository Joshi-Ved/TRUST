import { NextResponse } from "next/server";
import { sessionAddress } from "./session";

/** Thrown by route code to answer with a specific status. Its message is shown to the user. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** Wraps a route handler: HttpErrors become JSON answers, anything else is logged and hidden from the client. */
export function route<A extends unknown[]>(handler: (req: Request, ...args: A) => Promise<Response>) {
  return async (req: Request, ...args: A): Promise<Response> => {
    try {
      return await handler(req, ...args);
    } catch (e: any) {
      if (e instanceof HttpError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
      console.error(`[${req.method} ${new URL(req.url).pathname}]`, e);
      return NextResponse.json({ error: "Something went wrong on the server. Try again." }, { status: 500 });
    }
  };
}

export async function requireSession(): Promise<string> {
  const address = await sessionAddress();
  if (!address) throw new HttpError(401, "Sign in with your wallet first.", "signed_out");
  return address;
}

const MAX_JSON_BYTES = 64 * 1024;

export async function readBody<T = Record<string, unknown>>(req: Request): Promise<Partial<T>> {
  const text = await req.text();
  if (text.length > MAX_JSON_BYTES) throw new HttpError(413, "Request is too large.");
  try {
    const body = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new HttpError(400, "Expected a JSON object.");
}

/** Trimmed string of at most `max` characters; anything else becomes "". */
export const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export const sameAddress = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

const g = globalThis as { __trustHits?: Map<string, { count: number; resetAt: number }> };
const hits = (g.__trustHits ??= new Map());

function hit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  const entry = hits.get(key);
  if (!entry || entry.resetAt < now) hits.set(key, { count: 1, resetAt: now + windowMs });
  else if (++entry.count > limit) {
    throw new HttpError(429, `Too many requests. Try again in ${Math.ceil((entry.resetAt - now) / 1000)} seconds.`, "rate_limited");
  }
}

/**
 * Per-process limit. `who` is the signed-in wallet where there is one. For anonymous callers the forwarded IP can be
 * forged unless a proxy sets it, so those routes also share a ceiling of 20x the individual limit.
 */
export function rateLimit(req: Request, name: string, limit: number, who?: string, windowMs = 60_000) {
  if (who) return hit(`${name}:${who}`, limit, windowMs);
  const ip = req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "unknown";
  hit(`${name}:*`, limit * 20, windowMs);
  hit(`${name}:${ip}`, limit, windowMs);
}
