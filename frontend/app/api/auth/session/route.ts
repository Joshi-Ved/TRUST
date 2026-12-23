import { NextResponse } from "next/server";
import { verifyMessage } from "ethers";
import { CHAIN } from "@/lib/chain";
import { signInMessage } from "@/lib/signInMessage";
import { HttpError, rateLimit, readBody, route } from "@/lib/server/http";
import { endSession, sessionAddress, startSession, takeChallenge } from "@/lib/server/session";

export const runtime = "nodejs";

/** GET: who is signed in. */
export const GET = route(async () => NextResponse.json({ address: await sessionAddress() }));

/** POST { signature }: completes sign-in. The message is rebuilt here, never taken from the browser. */
export const POST = route(async (req) => {
  rateLimit(req, "auth", 20);
  const { signature } = await readBody<{ signature: string }>(req);
  const challenge = await takeChallenge();
  if (!challenge) throw new HttpError(401, "Sign-in request expired. Try again.");
  let signer: string;
  try {
    signer = verifyMessage(signInMessage({ ...challenge, chainId: CHAIN.chainId }), String(signature));
  } catch {
    throw new HttpError(401, "That is not a valid signature.");
  }
  if (signer !== challenge.address) throw new HttpError(401, "The signature came from a different wallet.");
  await startSession(signer);
  return NextResponse.json({ address: signer });
});

/** DELETE: sign out. */
export const DELETE = route(async () => {
  await endSession();
  return NextResponse.json({ address: null });
});
