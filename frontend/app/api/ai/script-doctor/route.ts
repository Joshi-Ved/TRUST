import { NextResponse } from "next/server";
import { checkDisclosure, withDisclosure } from "@/lib/ai/disclosure";
import { HttpError, rateLimit, readBody, requireSession, route, text } from "@/lib/server/http";
import { askModel, DATA_RULE, quoted } from "@/lib/server/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const EDITS: Record<string, string> = {
  hook: "Rewrite the opening line so it earns attention honestly. Leave the rest as it is.",
  shorten: "Cut the script to about half its length. Keep the most useful points.",
  simplify: "Make it easier to understand for someone new to the subject. Explain or replace jargon.",
  technical: "Make it more precise for technical readers, using only facts already in the script.",
};

/**
 * POST { hook, body, action }: one edit to a script. "disclosure" is a rule and needs no model; the others are written
 * by the AI. Every answer carries the result of the disclosure check on the new text.
 */
export const POST = route(async (req) => {
  const me = await requireSession();
  rateLimit(req, "ai", 15, me);
  const input = await readBody<{ hook: string; body: string; action: string }>(req);
  const script = { hook: text(input.hook, 600), body: text(input.body, 8000) };
  if (!script.hook && !script.body) throw new HttpError(400, "There is no script to edit.");

  const answer = (s: typeof script, changes: string, model?: string) =>
    NextResponse.json({ ...s, changes, model, disclosure: checkDisclosure(`${s.hook}\n${s.body}`) });

  if (input.action === "disclosure") {
    const before = checkDisclosure(`${script.hook}\n${script.body}`);
    return before.ok ? answer(script, "Already disclosed. Nothing changed.") : answer({ ...script, hook: withDisclosure(script.hook) }, "Added #ad to the first line.");
  }
  const edit = Object.hasOwn(EDITS, input.action ?? "") ? EDITS[input.action!] : null;
  if (!edit) throw new HttpError(400, "Unknown edit.");

  const { value, model } = await askModel(
    {
      temperature: 0.6,
      system: `You edit sponsored social media scripts. ${DATA_RULE}
Task: ${edit}
Keep every link, @mention and sponsorship disclosure. Do not add facts, numbers, results or personal experiences that are not in the script.
Return JSON only: {"hook":string,"body":string,"changes":string}. "hook" is the opening line, "body" is the rest, "changes" says in one short sentence what you changed.`,
      user: `${quoted("hook", script.hook)}\n${quoted("body", script.body)}`,
    },
    (j) => (typeof j.hook === "string" && typeof j.body === "string" && (j.hook.trim() || j.body.trim()) ? { hook: text(j.hook, 600), body: text(j.body, 8000), changes: text(j.changes, 200) } : null)
  );
  return answer({ hook: value.hook, body: value.body }, value.changes || "Edited.", model);
});
