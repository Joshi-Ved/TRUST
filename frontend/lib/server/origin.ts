import { HttpError } from "./http";

/**
 * Public origin of this app. Sign-in messages are bound to it, so it must not come from a request header in
 * production: an attacker could otherwise collect a signature on their own site and use it here.
 */
export function appOrigin(req: Request): URL {
  if (process.env.APP_ORIGIN) return new URL(process.env.APP_ORIGIN);
  if (process.env.NODE_ENV === "production") throw new HttpError(503, "APP_ORIGIN is not configured on the server.");
  return new URL(`http://${req.headers.get("host") ?? "localhost:3000"}`);
}
