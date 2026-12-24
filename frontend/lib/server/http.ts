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

/** Checksummed address of the signed-in wallet, or a 401 answer. */
export async function requireSession(): Promise<string> {
  const address = await sessionAddress();
  if (!address) throw new HttpError(401, "Sign in with your wallet first.", "signed_out");
  return address;
}

const MAX_JSON_BYTES = 64 * 1024;

/** The request body as text. Stops reading at `maxBytes`, so an oversized body is never held in memory. */
export async function readText(req: Request, maxBytes: number): Promise<string> {
  const tooLarge = () => new HttpError(413, "Request is too large.");
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
}

/** The request body as a JSON object, or a 400 / 413 answer. */
export async function readBody<T = Record<string, unknown>>(req: Request): Promise<Partial<T>> {
  const raw = await readText(req, MAX_JSON_BYTES);
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new HttpError(400, "Expected a JSON object.");
}

/** Trimmed string of at most `max` characters; anything else becomes "". */
export const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Compares two addresses without regard to checksum casing. A missing address never matches. */
export const sameAddress = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

const g = globalThis as { __trustHits?: Map<string, { count: number; resetAt: number }> };
const hits = (g.__trustHits ??= new Map());

let sweptAt = 0;

/** Counts one request against `key`, or throws 429. With `count` false it only checks. */
function hit(key: string, limit: number, windowMs: number, count = true) {
  const now = Date.now();
  if (hits.size > 10_000 && now - sweptAt > 1_000) {
    sweptAt = now;
    for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  }
  const entry = hits.get(key);
  if (!entry || entry.resetAt < now) {
    if (count) hits.set(key, { count: 1, resetAt: now + windowMs });
  } else if (count ? ++entry.count > limit : entry.count >= limit) {
    throw new HttpError(429, `Too many requests. Try again in ${Math.ceil((entry.resetAt - now) / 1000)} seconds.`, "rate_limited");
  }
}

/**
 * Per-process limit. `who` is the signed-in wallet where there is one. For anonymous callers the forwarded IP can be
 * forged unless a proxy sets it, so those routes also share a ceiling of 20x the individual limit. Requests
 * refused by the caller's own limit do not use up the shared one, or a single visitor could lock out all the others. And
 * once the shared one is reached nothing more is recorded, so forged addresses cannot grow the table without end.
 */
export function rateLimit(req: Request, name: string, limit: number, who?: string, windowMs = 60_000) {
  if (who) return hit(`${name}:${who}`, limit, windowMs);
  const ip = req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "unknown";
  hit(`${name}:*`, limit * 20, windowMs, false);
  hit(`${name}:${ip}`, limit, windowMs);
  hit(`${name}:*`, limit * 20, windowMs);
}
