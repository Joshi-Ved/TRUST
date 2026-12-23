"use client";

import { useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { Button, Field, Notice, PageHeader, Panel } from "@/components/ui";
import { RequireSignIn } from "@/components/web3/RequireSignIn";
import { TransferDialog } from "@/components/web3/TransferDialog";
import { useAddressBook } from "@/lib/addressBook";
import { CHAIN } from "@/lib/chain";

const CONTRACTS = [
  { label: "Escrow contract", address: CHAIN.escrow, note: "Do not send tokens here directly. They cannot be recovered." },
  { label: "USDC token", address: CHAIN.usdc },
  { label: "Payout signer", address: CHAIN.icpSigner },
];

export default function AddressesPage() {
  return (
    <>
      <PageHeader title="Address book">Names for the wallets you use. Only you can see them.</PageHeader>
      <RequireSignIn why="Sign in to see your saved addresses.">
        <Book />
      </RequireSignIn>
      <section className="space-y-3">
        <h2>Contracts</h2>
        <Panel className="divide-y divide-line">
          {CONTRACTS.map((c) => (
            <div key={c.label} className="p-4">
              <div className="font-semibold">{c.label}</div>
              <div className="break-all font-mono text-sm">{c.address}</div>
              {c.note && <div className="text-sm text-ink-soft">{c.note}</div>}
            </div>
          ))}
        </Panel>
      </section>
    </>
  );
}

function Book() {
  const { entries, error, save, remove } = useAddressBook();
  const [form, setForm] = useState({ label: "", address: "", note: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sendTo, setSendTo] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const attempt = async (job: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await job();
    } catch (e: any) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    attempt(async () => {
      await save(form);
      setForm({ label: "", address: "", note: "" });
    });
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Panel className="p-5">
        <form onSubmit={submit} className="space-y-4">
          <h2>Add an address</h2>
          <Field label="Name">{(p) => <input {...p} required maxLength={80} className="control" value={form.label} onChange={set("label")} />}</Field>
          <Field label="Address">{(p) => <input {...p} required className="control font-mono text-sm" placeholder="0x…" spellCheck={false} autoComplete="off" value={form.address} onChange={set("address")} />}</Field>
          <Field label="Note (optional)">{(p) => <input {...p} maxLength={280} className="control" value={form.note} onChange={set("note")} />}</Field>
          {(problem || error) && <Notice tone="bad">{problem || error}</Notice>}
          <Button type="submit" look="solid" busy={busy}>
            Save address
          </Button>
        </form>
      </Panel>
      <Panel className="divide-y divide-line">
        {entries.length === 0 && <p className="p-6 text-ink-soft">Nothing saved yet.</p>}
        {entries.map((e) => (
          <div key={e.address} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <div className="font-semibold">{e.label}</div>
              <div className="break-all font-mono text-sm">{e.address}</div>
              {e.note && <div className="text-sm text-ink-soft">{e.note}</div>}
            </div>
            <div className="flex items-center gap-2">
              <Button small onClick={() => setSendTo(e.address)}>
                Send tokens
              </Button>
              <button type="button" aria-label={`Delete ${e.label}`} disabled={busy} onClick={() => window.confirm(`Delete ${e.label}?`) && attempt(() => remove(e.address))} className="rounded p-2 text-ink-soft hover:text-bad">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </Panel>
      <TransferDialog open={!!sendTo} to={sendTo ?? ""} onClose={() => setSendTo(null)} />
    </div>
  );
}
