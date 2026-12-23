import { NextResponse } from "next/server";
import { HttpError, rateLimit, requireSession, route, text } from "@/lib/server/http";
import { deleteDataset, listTables, MAX_UPLOAD_BYTES, saveDataset } from "@/lib/server/lake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** POST form { name, file }: stores a CSV or Parquet file as a table only this wallet can query. */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "upload", 10, me);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 10_000) throw new HttpError(413, "Files can be up to 50 MB.");
  const form = await req.formData().catch(() => {
    throw new HttpError(400, "Send the file as a form upload.");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Choose a CSV or Parquet file.");
  await saveDataset(me, text(form.get("name"), 80) || file.name, file);
  return NextResponse.json(await listTables(me), { status: 201 });
});

export const DELETE = route(async (req) => {
  const me = await requireSession();
  await deleteDataset(me, new URL(req.url).searchParams.get("name") ?? "");
  return NextResponse.json(await listTables(me));
});
