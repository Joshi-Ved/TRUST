import { NextResponse } from "next/server";
import { HttpError, rateLimit, readBody, requireSession, route, text } from "@/lib/server/http";
import { runQuery } from "@/lib/server/lake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { sql }: one read-only query in a locked database (see lib/server/lake). */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "lake", 40, me);
  const sql = text((await readBody<{ sql: string }>(req)).sql, 10_000);
  if (!sql) throw new HttpError(400, "Write a query first.");
  return NextResponse.json(await runQuery(me, sql));
});
