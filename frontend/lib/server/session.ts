import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { cookies } from "next/headers";
import { DATA_DIR } from "./jsonStore";

/** Signed, httpOnly cookies. The browser cannot read or alter them, and no wallet secret is ever stored. */
const SESSION = "trust_session";
const CHALLENGE = "trust_challenge";
const SESSION_SECONDS = 24 * 60 * 60;
const CHALLENGE_SECONDS = 5 * 60;
const production = process.env.NODE_ENV === "production";

export interface Challenge {
  address: string;
  nonce: string;
  domain: string;
  uri: string;
  issuedAt: string;
  expiresAt: string;
}

async function loadKey(): Promise<string> {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (production) throw new Error("SESSION_SECRET must be set to at least 32 random characters");
  // Development: create a key once so sign-ins survive server restarts.
  const file = path.join(DATA_DIR, "session.key");
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 }).catch((e) => {
    if (e.code !== "EEXIST") throw e;
  });
  return fs.readFile(file, "utf8");
}

let key: Promise<string> | null = null;
const signingKey = () => (key ??= loadKey().catch((e) => ((key = null), Promise.reject(e))));

// The cookie name is part of the signature, so a challenge can never be replayed as a session.
const mac = (k: string, name: string, body: string) => createHmac("sha256", k).update(`${name}.${body}`).digest();

/** Packs a value into a signed token that expires after `seconds`. */
export async function seal(name: string, value: object, seconds: number): Promise<string> {
  const body = Buffer.from(JSON.stringify({ ...value, exp: Date.now() + seconds * 1000 })).toString("base64url");
  return `${body}.${mac(await signingKey(), name, body).toString("base64url")}`;
}

/** The value in a token made by `seal` under the same name, or null if it was altered, renamed or has expired. */
export async function unseal<T>(name: string, token: string | undefined): Promise<T | null> {
  const [body, sig, extra] = (token ?? "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = mac(await signingKey(), name, body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const value = JSON.parse(Buffer.from(body, "base64url").toString());
  return typeof value.exp === "number" && value.exp > Date.now() ? value : null;
}

const options = (maxAge: number) => ({ httpOnly: true, sameSite: "lax" as const, secure: production, path: "/", maxAge });

/** Stores a sign-in challenge in the visitor's cookie for 5 minutes. */
export async function startChallenge(c: Challenge) {
  (await cookies()).set(CHALLENGE, await seal(CHALLENGE, c, CHALLENGE_SECONDS), options(CHALLENGE_SECONDS));
}

// Removing the cookie only tells the browser to forget it. Remembering the nonce here is what stops a copied cookie and
// signature from being used again. Kept on globalThis because Next can load this module more than once.
const g = globalThis as { __trustUsedNonces?: Map<string, number> };
const usedNonces = (g.__trustUsedNonces ??= new Map());

/** Marks a nonce as used. False if it already was. */
export function spendNonce(nonce: string, now = Date.now()): boolean {
  for (const [n, until] of usedNonces) if (until < now) usedNonces.delete(n);
  if (usedNonces.has(nonce)) return false;
  usedNonces.set(nonce, now + CHALLENGE_SECONDS * 1000);
  return true;
}

/** Reads the pending challenge and removes it, so each one can be answered once. */
export async function takeChallenge(): Promise<Challenge | null> {
  const jar = await cookies();
  const token = jar.get(CHALLENGE)?.value;
  jar.delete(CHALLENGE);
  const challenge = await unseal<Challenge>(CHALLENGE, token);
  return challenge && spendNonce(challenge.nonce) ? challenge : null;
}

/** Signs a wallet in for 24 hours. */
export async function startSession(address: string) {
  (await cookies()).set(SESSION, await seal(SESSION, { address }, SESSION_SECONDS), options(SESSION_SECONDS));
}

/** Signs the visitor out. */
export async function endSession() {
  (await cookies()).delete(SESSION);
}

/** Checksummed address of the signed-in wallet, or null. */
export async function sessionAddress(): Promise<string | null> {
  return (await unseal<{ address: string }>(SESSION, (await cookies()).get(SESSION)?.value))?.address ?? null;
}
