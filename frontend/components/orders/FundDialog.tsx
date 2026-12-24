"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Sparkles } from "lucide-react";
import { CreatorInsights } from "@/components/creators/CreatorInsights";
import { Button, Dialog, Field, Notice } from "@/components/ui";
import { useWallet } from "@/components/web3/WalletProvider";
import { api } from "@/lib/api";
import { approveUsdc, ARBITRATION_DAYS, CHAIN, CLAIM_GRACE_DAYS, depositToEscrow, errMessage, ONE_DAY, toRawUsdc } from "@/lib/chain";
import { forgetTerms, newOrderId, recordOrder, rememberTerms } from "@/lib/createOrder";
import type { InfluencerProfile } from "@/lib/icp-agent";
import { formatUsdc, shortAddress } from "@/lib/utils";

const EMPTY = { productName: "", keyMessage: "", link: "", mention: "" };
type Stage = "form" | "approving" | "depositing" | "saving";
const WORKING: Record<Exclude<Stage, "form">, string> = {
  approving: "Step 1 of 2: allow the escrow to take the USDC",
  depositing: "Step 2 of 2: lock the money",
  saving: "Saving the brief",
};

/** Books a creator: terms and brief, then approval, deposit and saving the order. */
export function FundDialog({ creator, onClose, onFunded }: { creator: InfluencerProfile | null; onClose: () => void; onFunded: (message: string) => void }) {
  const { address, getSigner, usdcBalance, refreshBalance, openSignIn } = useWallet();
  const [amount, setAmount] = useState("");
  const [target, setTarget] = useState("");
  const [days, setDays] = useState(14);
  const [brief, setBrief] = useState(EMPTY);
  const [notes, setNotes] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  const [stage, setStage] = useState<Stage>("form");
  const [error, setError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    if (!creator) return;
    setTarget(String(creator.avgViews || ""));
    setStage("form");
    setError(null);
    setAiError(null);
    setMissing([]);
  }, [creator]);

  if (!creator) return null;
  const working = stage !== "form";
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setBrief((b) => ({ ...b, [k]: e.target.value }));

  const draft = async () => {
    setDrafting(true);
    setAiError(null);
    try {
      const r = await api<{ productName: string; keyMessage: string; missing: string[] }>("/api/ai/smart-brief", { method: "POST", body: { about: notes, creator: creator.evmAddress } });
      setBrief((b) => ({ ...b, productName: r.productName, keyMessage: r.keyMessage }));
      setMissing(r.missing);
    } catch (e: any) {
      setAiError(e.message);
    } finally {
      setDrafting(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!address) return openSignIn();
    let raw: bigint;
    try {
      raw = toRawUsdc(amount.trim());
    } catch {
      return setError("Enter the payment as a number, for example 250.");
    }
    const targetViews = Math.floor(Number(target));
    if (raw <= BigInt(0)) return setError("Enter a payment above 0.");
    if (usdcBalance !== null && raw > usdcBalance) return setError(`You have ${formatUsdc(usdcBalance)}. Lower the payment, or add test funds from the account menu.`);
    if (!(targetViews > 0)) return setError("Enter how many views the post must reach.");
    if (!brief.productName.trim() || !brief.keyMessage.trim()) return setError("Fill in the product and what the post must say.");
    if (brief.link && !/^https?:\/\//i.test(brief.link)) return setError("The link must start with https://.");
    if (address.toLowerCase() === creator.evmAddress.toLowerCase()) return setError("This is your own creator wallet. Sign in with a different one to pay.");

    const terms = { orderId: newOrderId(), targetViews, brief };
    let deposited = false;
    try {
      setStage("approving");
      const signer = await getSigner();
      await approveUsdc(signer, raw);
      setStage("depositing");
      rememberTerms(address, terms);
      await depositToEscrow(signer, terms.orderId, creator.evmAddress, raw, days * ONE_DAY);
      deposited = true;
      setStage("saving");
      await recordOrder(terms);
      refreshBalance();
      setBrief(EMPTY);
      setNotes("");
      setAmount("");
      onFunded(`${formatUsdc(raw)} is locked for ${creator.handle}. They can now accept the job.`);
    } catch (err) {
      if (!deposited) {
        // Rejected in the wallet means there is certainly no deposit; any other failure might still confirm.
        if (/cancelled/.test(errMessage(err))) forgetTerms(terms.orderId);
        setError(errMessage(err));
      } else {
        setError(`The money is locked, but the order could not be saved: ${errMessage(err)} It will be saved the next time you open this page.`);
      }
      setStage("form");
    }
  };

  return (
    <Dialog open onClose={() => !working && onClose()} title={`Book ${creator.handle}`} wide>
      <form onSubmit={submit} className="space-y-7">
        <CreatorInsights creator={creator} target={Math.floor(Number(target)) || undefined} />

        <fieldset disabled={working} className="grid gap-4 sm:grid-cols-3">
          <Field label="Views the post must reach">{(p) => <input {...p} className="control num" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d]/g, ""))} />}</Field>
          <Field label="Payment in USDC">{(p) => <input {...p} className="control num" inputMode="decimal" placeholder="250" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
          <Field label="Time to deliver">
            {(p) => (
              <select {...p} className="control" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[7, 14, 30, 60].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            )}
          </Field>
        </fieldset>
        <p className="!mt-3 text-sm text-ink-soft">The money stays in the contract until the post reaches the target. If it has not after {days} days, the creator has {CLAIM_GRACE_DAYS} more to collect or object, then you can take it back. In a dispute, the arbiter <span className="font-mono text-xs">{shortAddress(CHAIN.arbiter)}</span> decides within {ARBITRATION_DAYS} days.</p>

        <fieldset disabled={working} className="space-y-4 border-t border-line pt-6">
          <legend className="sr-only">Brief</legend>
          <h3>What should the post say?</h3>
          <Field label="Rough notes (optional)" hint="Describe the product as you would to a friend. AI sorts it into a brief and uses only what you wrote.">
            {(p) => <textarea {...p} rows={3} className="control" value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>
          <Button small busy={drafting} disabled={notes.trim().length < 10} onClick={draft}>
            {!drafting && <Sparkles className="h-4 w-4" aria-hidden />} Turn notes into a brief
          </Button>
          {aiError && <Notice tone="warn">{aiError}</Notice>}
          {missing.length > 0 && <Notice>Worth adding: {missing.join(" ")}</Notice>}
          <Field label="Product" hint="The post has to contain this name to be paid, so keep it short and exact.">{(p) => <input {...p} className="control" maxLength={120} value={brief.productName} onChange={set("productName")} />}</Field>
          <Field label="Points the post must make" hint="One per line.">{(p) => <textarea {...p} rows={4} maxLength={2000} className="control" value={brief.keyMessage} onChange={set("keyMessage")} />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Link (optional)">{(p) => <input {...p} type="url" className="control" placeholder="https://" value={brief.link} onChange={set("link")} />}</Field>
            <Field label="Account to tag (optional)">{(p) => <input {...p} className="control" maxLength={60} placeholder="@yourbrand" value={brief.mention} onChange={set("mention")} />}</Field>
          </div>
        </fieldset>

        {error && <Notice tone="bad">{error}</Notice>}
        {stage !== "form" && <Notice>{WORKING[stage]}. Confirm it in your wallet if asked.</Notice>}
        <Button type="submit" look="primary" className="w-full" busy={working}>
          {working ? "Locking the money" : address ? "Lock the money" : "Sign in to book"}
        </Button>
      </form>
    </Dialog>
  );
}
