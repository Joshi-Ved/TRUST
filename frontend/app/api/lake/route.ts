import { NextResponse } from "next/server";
import { rateLimit, requireSession, route } from "@/lib/server/http";
import { listTables } from "@/lib/server/lake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: the tables the signed-in wallet can query. */
export const GET = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "lake", 40, me);
  return NextResponse.json(await listTables(me));
});
