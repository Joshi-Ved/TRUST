"use client";

import { useState, type ReactNode } from "react";
import { AuditReport } from "@/components/audit/AuditReport";
import { Button, Dialog, Field, Notice, Panel } from "@/components/ui";
import { useWallet } from "@/components/web3/WalletProvider";
import { api } from "@/lib/api";
import type { AuditReport as Report } from "@/lib/audit/types";
import { claimRefund, errMessage, openDispute, releaseWithProof, resolveDispute, withdrawDispute } from "@/lib/chain";
import type { Dispute, InfluencerProfile, Order, VerificationResult } from "@/lib/icp-agent";
import { awaitingRuling, deliverBy, refundOpensAt, type OrderAction, type OrderRole } from "@/lib/orderActions";
import { formatDate, formatUsdc, shortAddress } from "@/lib/utils";
import { Lane } from "./Lane";

const CHECKABLE = ["PaymentVerified", "Accepted", "ProofSubmitted"];

const NAMES: Record<OrderRole, string> = { advertiser: "Advertiser", creator: "Creator", arbiter: "Arbiter" };

/** What each side should know or do next. */
function guidance(o: Order, role: OrderRole): string {
  const refundAt = refundOpensAt(o);
  const canRefund = refundAt ? `from ${formatDate(refundAt)}` : "once the delivery time is over";
  const creator = role === "creator";
  const product = o.campaign?.brief?.productName;
  const due = deliverBy(o);
  switch (o.status.type) {
    case "PaymentVerified":
      return creator ? `The money is locked for you. The post has to name ${product ?? "the product"} to be paid. Accept the job, or decline it.` : "Waiting for the creator to accept.";
    case "Accepted":
      return creator ? `Publish a post that names ${product ?? "the product"}${due ? ` by ${formatDate(due)}` : ""}, then add its link here.` : "The creator is working on the post.";
    case "ProofSubmitted":
      if (o.verification?.held) return "The views do not look real, so nothing is paid automatically. Ask the arbiter to decide if you think that is wrong.";
      return creator ? "Check the views when the post has reached the target." : "The post is live. Payment is released once its views reach the target.";
    case "Approved":
      return creator ? `The target was reached. Collect your payment${refundAt ? ` before ${formatDate(refundAt)}. After that the advertiser can take it back` : ""}.` : "The target was reached. The creator can collect the payment.";
    case "Settled":
      return "Paid from escrow.";
    case "Rejected":
      return creator ? "You declined this job." : `The creator declined. You can take the money back ${canRefund}, or ask the arbiter to return it sooner.`;
    case "Disputed": {
      if (!o.dispute) return "The arbiter is deciding.";
      const by = formatDate(o.dispute.decideBy);
      if (role === "arbiter") return `Read both sides and the view check, then decide. Your decision moves the money and is final. Decide by ${by}.`;
      if (awaitingRuling(o)) return `The arbiter decides who gets the money, by ${by}. Until then it can neither be paid nor refunded.`;
      return creator ? `The arbiter did not decide in time. If your post meets the terms, check the views and collect before ${canRefund.replace("from ", "")}.` : `The arbiter did not decide in time. You can take the money back ${canRefund}, unless the creator proves the views first.`;
    }
    case "Refunded":
      return "The money went back to the advertiser.";
    default:
      return "";
  }
}

type Question = "dispute" | "reject" | "submitProof" | "statement" | "payCreator" | "refundAdvertiser";
const QUESTIONS: Record<Question, { title: string; label: string; send: string; hint?: string }> = {
  dispute: { title: "Ask the arbiter to decide", label: "What is wrong?", send: "Hand it to the arbiter", hint: "Payment and refund both stop until the arbiter decides. You can do this once for each order." },
  reject: { title: "Decline this job", label: "Reason (optional)", send: "Decline the job" },
  submitProof: { title: "Add the post link", label: "Link to your post", send: "Save the link", hint: "X and YouTube publish view counts, so payment can be released from them." },
  statement: { title: "Tell your side", label: "What should the arbiter know?", send: "Send", hint: "The other side can read it too." },
  payCreator: { title: "Pay the creator", label: "Why? Both sides will read this.", send: "Pay the creator. This is final" },
  refundAdvertiser: { title: "Refund the advertiser", label: "Why? Both sides will read this.", send: "Refund the advertiser. This is final" },
};

interface Props {
  order: Order;
  role: OrderRole;
  creator?: InfluencerProfile;
  act: (orderId: string, action: OrderAction | { action: "sync" }) => Promise<void>;
  reload: () => Promise<void>;
  onWriteScript?: () => void;
}

/** One order as seen by one of its parties or the arbiter, with the steps they can take now. */
export function OrderCard({ order: o, role, creator, act, reload, onWriteScript }: Props) {
  const { getSigner, refreshBalance } = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [asking, setAsking] = useState<Question | null>(null);
  const [answer, setAnswer] = useState("");

  const run = async (name: string, job: () => Promise<unknown>) => {
    setBusy(name);
    setError(null);
    try {
      await job();
      return true;
    } catch (e) {
      setError(errMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const step = (action: OrderAction) => run(action.action, () => act(o.orderId, action));
  const check = () =>
    run("check", async () => {
      const r = await api<{ verification: VerificationResult; report: Report | null }>("/api/verify-release", { method: "POST", body: { orderId: o.orderId } });
      setReport(r.report);
      await reload();
    });
  // The chain is changed first, then the server copies the outcome from it, then come the words that go with it.
  const onChain = (name: string, send: (s: Awaited<ReturnType<typeof getSigner>>) => Promise<string>, then?: () => Promise<void>) =>
    run(name, async () => {
      try {
        await send(await getSigner());
      } catch (e) {
        // It may have failed because it already went through earlier, in a tab that was closed too soon.
        await act(o.orderId, { action: "sync" }).catch(() => {});
        throw e;
      }
      await act(o.orderId, { action: "sync" });
      await then?.();
      refreshBalance();
    });

  const type = o.status.type;
  const v = o.verification;
  const refundAt = refundOpensAt(o);
  const refundable = role === "advertiser" && !["Settled", "Refunded"].includes(type) && !!refundAt && Date.now() >= refundAt;
  const late = type === "Disputed" && !awaitingRuling(o); // the arbiter let the time run out
  const canDispute = !!o.refundableAt && Date.now() < o.refundableAt && o.dispute?.openedBy !== role;
  const showCheck = () => run("evidence", async () => {
    const [latest] = await api<Report[]>(`/api/audit?orderId=${encodeURIComponent(o.orderId)}`);
    if (!latest) throw new Error("Nobody has checked the views of this order yet.");
    setReport(latest);
  });
  const button = (name: string, label: string, onClick: () => void, look: "primary" | "quiet" | "danger" = "quiet") => (
    <Button key={name} small look={look} busy={busy === name} disabled={!!busy} onClick={onClick}>
      {label}
    </Button>
  );
  const actions: ReactNode[] = [];
  if (role === "creator") {
    if (type === "PaymentVerified") actions.push(button("accept", "Accept the job", () => step({ action: "accept" }), "primary"), button("ask-reject", "Decline", () => setAsking("reject")));
    if (type === "Accepted") actions.push(button("ask-proof", "Add the post link", () => setAsking("submitProof"), "primary"));
    if (["PaymentVerified", "Accepted"].includes(type) && onWriteScript) actions.push(button("script", "Write a script", onWriteScript));
    if (type === "ProofSubmitted") actions.push(button("check", "Check views", check, v?.held ? "quiet" : "primary"), button("ask-proof", "Change the link", () => setAsking("submitProof")));
    if (["Accepted", "ProofSubmitted"].includes(type) && canDispute) actions.push(button("ask-dispute", "Ask the arbiter", () => setAsking("dispute"), v?.held ? "primary" : "quiet"));
    if (late && !o.signature) actions.push(button("check", "Check views", check, "primary"));
    if ((type === "Approved" || late) && o.signature) actions.push(button("claim", `Collect ${formatUsdc(o.amountUsdcRaw)}`, () => onChain("claim", (s) => releaseWithProof(s, o, o.nonce, o.signature!)), "primary"));
  } else if (role === "arbiter") {
    actions.push(button("evidence", "Show the view check", showCheck));
    if (type === "Disputed") actions.push(button("ask-pay", "Pay the creator", () => setAsking("payCreator")), button("ask-refund", "Refund the advertiser", () => setAsking("refundAdvertiser")));
  } else {
    if (CHECKABLE.includes(type)) actions.push(button("check", "Check views", check, type === "ProofSubmitted" ? "primary" : "quiet"));
    if (["Accepted", "ProofSubmitted", "Approved", "Rejected"].includes(type) && canDispute) actions.push(button("ask-dispute", type === "Rejected" ? "Ask the arbiter" : "Report a problem", () => setAsking("dispute")));
    if (refundable) actions.push(button("refund", "Take the money back", () => onChain("refund", (s) => claimRefund(s, o)), "danger"));
  }
  if (type === "Disputed") actions.push(button("ask-statement", "Add a statement", () => setAsking("statement")));
  if (type === "Disputed" && o.dispute?.openedBy === role) actions.push(button("withdraw", "Withdraw the dispute", () => onChain("withdraw", (s) => withdrawDispute(s, o))));

  const ask = asking && QUESTIONS[asking];
  const sendAnswer = async () => {
    const text = answer.trim();
    const say = () => act(o.orderId, { action: "statement", text });
    const send: Record<Question, () => Promise<boolean>> = {
      reject: () => step({ action: "reject", reason: text }),
      submitProof: () => step({ action: "submitProof", liveUrl: text }),
      statement: () => step({ action: "statement", text }),
      dispute: () => onChain("dispute", (s) => openDispute(s, o), say),
      payCreator: () => onChain("payCreator", (s) => resolveDispute(s, o, true), say),
      refundAdvertiser: () => onChain("refundAdvertiser", (s) => resolveDispute(s, o, false), say),
    };
    if (await send[asking!]()) {
      setAsking(null);
      setAnswer("");
    }
  };

  return (
    <Panel className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2">
        <div className="min-w-0">
          <h3 className="truncate">{o.campaign?.brief?.productName ?? "Sponsored post"}</h3>
          <p className="text-sm text-ink-soft">
            {role === "advertiser" ? `by ${creator?.handle ?? shortAddress(o.influencerAddress)}` : role === "creator" ? `for ${shortAddress(o.advertiserAddress)}` : `by ${creator?.handle ?? shortAddress(o.influencerAddress)} for ${shortAddress(o.advertiserAddress)}`}, {formatDate(o.createdAt)}
          </p>
        </div>
        <div className="text-right">
          <div className="display num text-2xl">{formatUsdc(o.amountUsdcRaw)}</div>
          {o.campaign && <div className="num mt-1 text-sm text-ink-soft">at {o.campaign.targetViews.toLocaleString("en-US")} views</div>}
        </div>
      </div>

      <div className="mt-5">
        <Lane status={type} />
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm">{guidance(o, role)}</p>
        {actions.length > 0 && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>

      <div className="mt-4 space-y-3 empty:hidden">
        {error && !asking && (
          <Notice tone="bad" onClose={() => setError(null)}>
            {error}
          </Notice>
        )}
        {o.status.type === "Rejected" && o.status.reason && <Notice tone="warn">Reason given: {o.status.reason}</Notice>}
        {o.dispute && <Hearing dispute={o.dispute} />}
        {v && type !== "Settled" && (
          <Notice tone={v.passed ? "good" : "warn"}>
            {v.summary} Checked {formatDate(v.checkedAt)}.{v.simulated && " These are simulated posts from a demo creator."}
          </Notice>
        )}
        {report && <AuditReport report={report} compact />}
        {(o.campaign?.brief || o.status.type === "ProofSubmitted") && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-marine">Brief and details</summary>
            <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[150px_1fr]">
              {o.campaign?.brief && <Row name="Points to make">{<span className="whitespace-pre-line">{o.campaign.brief.keyMessage}</span>}</Row>}
              {o.campaign?.brief?.link && <Row name="Link">{o.campaign.brief.link}</Row>}
              {o.campaign?.brief?.mention && <Row name="Tag">@{o.campaign.brief.mention}</Row>}
              {o.campaign?.brief && <Row name="Must name">{o.campaign.brief.productName}</Row>}
              {o.campaign && <Row name="Hashtags">#{o.campaign.hashtag} #ad</Row>}
              {o.status.type === "ProofSubmitted" && (
                <Row name="Post">
                  <a className="link break-all" href={o.status.liveUrl} target="_blank" rel="noopener noreferrer">
                    {o.status.liveUrl}
                  </a>
                </Row>
              )}
              {o.signedBy && <Row name="Payout signed by">{o.signedBy === "icp-canister" ? "ICP canister" : "Local development key"}</Row>}
              {o.arbiter && (
                <Row name="Arbiter">
                  <span className="font-mono text-xs">{o.arbiter}</span>
                </Row>
              )}
              <Row name="Order">
                <span className="font-mono text-xs">{o.orderId}</span>
              </Row>
            </dl>
          </details>
        )}
      </div>

      {ask && (
        <Dialog open onClose={() => (setAsking(null), setError(null))} title={ask.title}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              sendAnswer();
            }}
          >
            <Field label={ask.label} hint={ask.hint}>
              {(p) => (asking === "submitProof" ? <input {...p} type="url" required className="control" placeholder="https://x.com/you/status/…" value={answer} onChange={(e) => setAnswer(e.target.value)} /> : <textarea {...p} rows={3} maxLength={asking === "reject" ? 500 : 1000} required={asking !== "reject"} className="control" value={answer} onChange={(e) => setAnswer(e.target.value)} />)}
            </Field>
            {error && <Notice tone="bad">{error}</Notice>}
            <Button type="submit" look="solid" className="w-full" busy={busy === asking}>
              {ask.send}
            </Button>
          </form>
        </Dialog>
      )}
    </Panel>
  );
}

const OUTCOMES = {
  withdrawn: "The dispute was withdrawn.",
  creator: "The arbiter decided for the creator.",
  advertiser: "The arbiter decided for the advertiser.",
  undecided: "The arbiter did not decide in time, so the normal rules applied.",
};

/** What each side and the arbiter said about a dispute, and how it ended. */
function Hearing({ dispute: d }: { dispute: Dispute }) {
  return (
    <div className="rounded border border-line p-4 text-sm">
      <p className="font-semibold">{d.outcome ? OUTCOMES[d.outcome] : `Disputed by the ${d.openedBy} on ${formatDate(d.openedAt)}.`}</p>
      {d.statements.length === 0 && !d.outcome && <p className="mt-2 text-ink-soft">Nobody has explained their side yet.</p>}
      <ul className="mt-2 space-y-2 empty:hidden">
        {d.statements.map((s, i) => (
          <li key={i} className="break-words">
            <span className="font-semibold">{NAMES[s.by]}</span> <span className="text-ink-soft">{formatDate(s.at)}</span>
            <p className="whitespace-pre-line">{s.text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-soft">{name}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}
