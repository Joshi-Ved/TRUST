import { createHash, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * The analytics service authenticates with ANALYTICS_API_KEY (header `x-analytics-key`).
 * Unset is tolerated only outside production so local runs need no setup.
 */
export function analyticsAuthError(req: Request): NextResponse | null {
  const key = process.env.ANALYTICS_API_KEY;
  if (!key) {
    return process.env.NODE_ENV === "production" ? NextResponse.json({ error: "ANALYTICS_API_KEY is not configured" }, { status: 503 }) : null;
  }
  return timingSafeEqual(digest(req.headers.get("x-analytics-key") ?? ""), digest(key)) ? null : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
