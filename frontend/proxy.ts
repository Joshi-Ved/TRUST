import { NextResponse, type NextRequest } from "next/server";
import { classifyOrigin, corsHeaders, parseAllowedOrigins } from "@/lib/cors";

const dev = process.env.NODE_ENV !== "production";
const allowedOrigins = parseAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS);
const SAFE = new Set(["GET", "HEAD"]);

/**
 * API: one CORS policy for every route. Writes from other sites are refused (this is also the CSRF guard for the session
 * cookie); origins listed in CORS_ALLOWED_ORIGINS get the headers they need.
 * Pages: a Content-Security-Policy with a fresh nonce per request.
 */
export function proxy(req: NextRequest) {
  return req.nextUrl.pathname.startsWith("/api/") ? api(req) : page(req);
}

function api(req: NextRequest) {
  const origin = req.headers.get("origin");
  const decision = classifyOrigin(origin, req.headers.get("host"), allowedOrigins);

  if (req.method === "OPTIONS" && origin) {
    return decision === "foreign"
      ? NextResponse.json({ error: "Origin not allowed" }, { status: 403, headers: { Vary: "Origin" } })
      : new NextResponse(null, { status: 204, headers: { ...corsHeaders(origin), Vary: "Origin" } });
  }
  if (decision === "foreign" && !SAFE.has(req.method)) {
    return NextResponse.json({ error: "Origin not allowed. Add it to CORS_ALLOWED_ORIGINS on the server." }, { status: 403, headers: { Vary: "Origin" } });
  }
  const res = NextResponse.next();
  res.headers.append("Vary", "Origin");
  if (decision === "allowed") for (const [k, v] of Object.entries(corsHeaders(origin!))) res.headers.set(k, v);
  return res;
}

function page(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp); // Next reads the nonce from here for its own scripts
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
