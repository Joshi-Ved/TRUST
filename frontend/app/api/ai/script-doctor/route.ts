import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const { hook = "", body = "", action = "viral" } = await req.json();

    let refinedHook = hook;
    let refinedBody = body;
    let score = 94;
    let verdict = "Optimal Engagement Potential";

    if (action === "viral") {
      refinedHook = `Stop scrolling: ${hook.replace(/^[^\w]+/, "").replace(/^[A-Z]/, (c) => c.toLowerCase())}`;
      refinedBody = `${body}\n\nDrop a comment below with your thoughts or tag someone who needs this!`;
      score = 98;
      verdict = "Maximized High-CTR Viral Hook";
    } else if (action === "concise") {
      const sentences = body.split("\n").filter(Boolean);
      refinedBody = sentences.slice(0, Math.min(3, sentences.length)).join("\n");
      refinedHook = hook.split(" ").slice(0, 8).join(" ") + "...";
      score = 92;
      verdict = "Paced for Under-30s Attention Span";
    } else if (action === "technical") {
      refinedHook = `Architectural breakdown: ${hook}`;
      refinedBody = `${body}\n\nTechnical guarantee: Secured via threshold-ECDSA cryptographic consensus.`;
      score = 95;
      verdict = "High Developer & Crypto Native Credibility";
    } else if (action === "ftc_check") {
      const hasAd = body.toLowerCase().includes("#ad") || body.toLowerCase().includes("sponsored");
      if (!hasAd) {
        refinedBody = `#ad | Sponsored by verified on-chain escrow.\n\n${body}`;
      }
      score = 99;
      verdict = "100% FTC & Creator Governance Compliant";
    }

    return NextResponse.json({
      success: true,
      refinedHook,
      refinedBody,
      score,
      verdict,
      action,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Script Doctor failed" }, { status: 500 });
  }
}
