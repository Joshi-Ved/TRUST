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

export async function seal(name: string, value: object, seconds: number): Promise<string> {
  const body = Buffer.from(JSON.stringify({ ...value, exp: Date.now() + seconds * 1000 })).toString("base64url");
  return `${body}.${mac(await signingKey(), name, body).toString("base64url")}`;
}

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

export async function startChallenge(c: Challenge) {
  (await cookies()).set(CHALLENGE, await seal(CHALLENGE, c, CHALLENGE_SECONDS), options(CHALLENGE_SECONDS));
}

/** Reads the pending challenge and removes it, so each one can be answered once. */
export async function takeChallenge(): Promise<Challenge | null> {
  const jar = await cookies();
  const token = jar.get(CHALLENGE)?.value;
  jar.delete(CHALLENGE);
  return unseal<Challenge>(CHALLENGE, token);
}

export async function startSession(address: string) {
  (await cookies()).set(SESSION, await seal(SESSION, { address }, SESSION_SECONDS), options(SESSION_SECONDS));
}

export async function endSession() {
  (await cookies()).delete(SESSION);
}

/** Checksummed address of the signed-in wallet, or null. */
export async function sessionAddress(): Promise<string | null> {
  return (await unseal<{ address: string }>(SESSION, (await cookies()).get(SESSION)?.value))?.address ?? null;
}
