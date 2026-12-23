import { NextResponse } from "next/server";
import { HttpError, rateLimit, readBody, requireSession, route, text } from "@/lib/server/http";
import { listTables, runQuery } from "@/lib/server/lake";
import { askModel, DATA_RULE, llmConfigured, quoted } from "@/lib/server/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST { question }: the model writes one query from the table definitions, and the lake runs it under the same limits as
 * a query typed by hand. The model never sees rows, and the answer always comes with the SQL so it can be checked.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "ai", 15, me);
  const question = text((await readBody<{ question: string }>(req)).question, 500);
  if (question.length < 4) throw new HttpError(400, "Ask a question about the data.");
  if (!llmConfigured()) await askModel({ system: "", user: "" }, () => null); // answers with the setup instructions

  const schema = (await listTables(me)).map((t) => `${t.name} (${t.rows} rows): ${t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}`).join("\n");
  const system = `You write DuckDB SQL. ${DATA_RULE}
Write one SELECT that answers the question using only these tables. Round decimals to 2 places, give columns readable snake_case names, and add a LIMIT of 200 or less.
"simulated" marks demo creators. "escrow_events.event" is funded, released or refunded.
If the tables cannot answer the question, return {"sql":"","note":"why"}.
Return JSON only: {"sql":string,"note":string}. "note" says in one sentence what the query measures.`;
  const user = `${quoted("tables", schema)}\n${quoted("question", question)}`;
  const accept = (j: Record<string, unknown>) => (typeof j.sql === "string" ? { sql: text(j.sql, 10_000).replace(/;\s*$/, ""), note: text(j.note, 400) } : null);

  let { value, model } = await askModel({ system, user, temperature: 0 }, accept);
  if (!value.sql) throw new HttpError(422, value.note || "The available tables cannot answer that.", "unanswerable");
  try {
    return NextResponse.json({ ...value, model, result: await runQuery(me, value.sql) });
  } catch (e: any) {
    if (e?.code !== "sql_error") throw e;
    ({ value, model } = await askModel({ system, user: `${user}\n${quoted("failed-query", value.sql)}\n${quoted("error", e.message)}\nFix the query.`, temperature: 0 }, accept));
    if (!value.sql) throw new HttpError(422, value.note || "The available tables cannot answer that.", "unanswerable");
    return NextResponse.json({ ...value, model, result: await runQuery(me, value.sql) });
  }
});
