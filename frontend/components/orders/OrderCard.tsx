"use client";

import { useState, type ReactNode } from "react";
import { AuditReport } from "@/components/audit/AuditReport";
import { Button, Dialog, Field, Notice, Panel } from "@/components/ui";
import { useWallet } from "@/components/web3/WalletProvider";
import { api } from "@/lib/api";
import type { AuditReport as Report } from "@/lib/audit/types";
import { claimRefund, errMessage, releaseWithProof } from "@/lib/chain";
import type { InfluencerProfile, Order, VerificationResult } from "@/lib/icp-agent";
import type { OrderAction, OrderRole } from "@/lib/orderActions";
import { formatDate, formatUsdc, shortAddress } from "@/lib/utils";
import { Lane } from "./Lane";

const CHECKABLE = ["PaymentVerified", "Accepted", "ProofSubmitted"];

/** What each side should know or do next. */
function guidance(o: Order, role: OrderRole): string {
  const canRefund = o.refundableAt ? `from ${formatDate(o.refundableAt)}` : "once the delivery time is over";
  const creator = role === "creator";
  switch (o.status.type) {
    case "PaymentVerified":
      return creator ? "The money is locked for you. Accept the job, or decline it." : "Waiting for the creator to accept.";
    case "Accepted":
      return creator ? "Publish the post, then add its link here." : "The creator is working on the post.";
    case "ProofSubmitted":
      return creator ? "Check the views when the post has reached the target." : "The post is live. Payment is released once its views reach the target.";
    case "Approved":
      return creator ? "The target was reached. Collect your payment." : "The target was reached. The creator can collect the payment.";
    case "Settled":
      return "Paid from escrow.";
    case "Rejected":
      return creator ? "You declined this job." : `The creator declined. You can take the money back ${canRefund}.`;
    case "Disputed":
      return creator ? "The advertiser reported a problem. Payment is on hold until they withdraw it." : `Payment is on hold. Withdraw the dispute to continue, or take the money back ${canRefund}.`;
    case "Refunded":
      return "The money went back to the advertiser.";
    default:
      return "";
  }
}

interface Props {
  order: Order;
  role: OrderRole;
  creator?: InfluencerProfile;
  act: (orderId: string, action: OrderAction | { action: "sync" }) => Promise<void>;
  reload: () => Promise<void>;
  onWriteScript?: () => void;
}

export function OrderCard({ order: o, role, creator, act, reload, onWriteScript }: Props) {
  const { getSigner, refreshBalance } = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [asking, setAsking] = useState<"dispute" | "reject" | "submitProof" | null>(null);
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
  // The chain is changed first, then the server copies the outcome from it.
  const onChain = (name: string, send: (s: Awaited<ReturnType<typeof getSigner>>) => Promise<string>) =>
    run(name, async () => {
      await send(await getSigner());
      await act(o.orderId, { action: "sync" });
      refreshBalance();
    });

  const type = o.status.type;
  const refundable = role === "advertiser" && !["Settled", "Refunded"].includes(type) && !!o.refundableAt && Date.now() >= o.refundableAt;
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
    if (type === "ProofSubmitted") actions.push(button("check", "Check views", check, "primary"), button("ask-proof", "Change the link", () => setAsking("submitProof")));
    if (type === "Approved" && o.signature) actions.push(button("claim", `Collect ${formatUsdc(o.amountUsdcRaw)}`, () => onChain("claim", (s) => releaseWithProof(s, o.orderId, o.nonce, o.signature!)), "primary"));
  } else {
    if (CHECKABLE.includes(type)) actions.push(button("check", "Check views", check, type === "ProofSubmitted" ? "primary" : "quiet"));
    if (type === "ProofSubmitted") actions.push(button("ask-dispute", "Report a problem", () => setAsking("dispute")));
    if (type === "Disputed") actions.push(button("withdrawDispute", "Withdraw the dispute", () => step({ action: "withdrawDispute" })));
    if (refundable) actions.push(button("refund", "Take the money back", () => onChain("refund", (s) => claimRefund(s, o.orderId)), "danger"));
  }

  const ask = asking && {
    dispute: { title: "Report a problem", label: "What is wrong with the post?", send: "Put payment on hold" },
    reject: { title: "Decline this job", label: "Reason (optional)", send: "Decline the job" },
    submitProof: { title: "Add the post link", label: "Link to your post", send: "Save the link" },
  }[asking];
  const sendAnswer = async () => {
    const ok = await step(asking === "submitProof" ? { action: "submitProof", liveUrl: answer.trim() } : { action: asking as "dispute" | "reject", reason: answer.trim() });
    if (ok) {
      setAsking(null);
      setAnswer("");
    }
  };

  const v = o.verification;
  return (
    <Panel className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2">
        <div className="min-w-0">
          <h3 className="truncate">{o.campaign?.brief?.productName ?? "Sponsored post"}</h3>
          <p className="text-sm text-ink-soft">
            {role === "advertiser" ? `by ${creator?.handle ?? shortAddress(o.influencerAddress)}` : `for ${shortAddress(o.advertiserAddress)}`}, {formatDate(o.createdAt)}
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
        {(o.status.type === "Disputed" || o.status.type === "Rejected") && o.status.reason && <Notice tone="warn">Reason given: {o.status.reason}</Notice>}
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
              {o.campaign && <Row name="Hashtags">#{o.campaign.hashtag} #ad</Row>}
              {o.status.type === "ProofSubmitted" && (
                <Row name="Post">
                  <a className="link break-all" href={o.status.liveUrl} target="_blank" rel="noopener noreferrer">
                    {o.status.liveUrl}
                  </a>
                </Row>
              )}
              {o.signedBy && <Row name="Payout signed by">{o.signedBy === "icp-canister" ? "ICP canister" : "Local development key"}</Row>}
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
            <Field label={ask.label} hint={asking === "submitProof" ? "X and YouTube publish view counts, so payment can be released from them." : undefined}>
              {(p) => (asking === "submitProof" ? <input {...p} type="url" required className="control" placeholder="https://x.com/you/status/…" value={answer} onChange={(e) => setAnswer(e.target.value)} /> : <textarea {...p} rows={3} maxLength={500} required={asking === "dispute"} className="control" value={answer} onChange={(e) => setAnswer(e.target.value)} />)}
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

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-soft">{name}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}
