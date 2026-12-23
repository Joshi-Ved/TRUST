import { NextResponse } from "next/server";
import { rateLimit, requireSession, route } from "@/lib/server/http";
import { profileTable } from "@/lib/server/lake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?table=: a statistical summary of every column. */
export const GET = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "lake", 40, me);
  return NextResponse.json(await profileTable(me, new URL(req.url).searchParams.get("table") ?? ""));
});
