import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { getAddress, isAddress } from "ethers";
import { CHAIN } from "@/lib/chain";
import { signInMessage } from "@/lib/signInMessage";
import { HttpError, rateLimit, readBody, route } from "@/lib/server/http";
import { appOrigin } from "@/lib/server/origin";
import { startChallenge } from "@/lib/server/session";

export const runtime = "nodejs";

/** POST { address }: the message that wallet has to sign to log in. Valid for 5 minutes, once. */
export const POST = route(async (req) => {
  rateLimit(req, "auth", 20);
  const { address } = await readBody<{ address: string }>(req);
  if (typeof address !== "string" || !isAddress(address)) throw new HttpError(400, "Invalid wallet address.");
  const origin = appOrigin(req);
  const challenge = {
    address: getAddress(address),
    nonce: randomBytes(16).toString("hex"),
    domain: origin.host,
    uri: origin.origin,
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  };
  await startChallenge(challenge);
  return NextResponse.json({ message: signInMessage({ ...challenge, chainId: CHAIN.chainId }) });
});
