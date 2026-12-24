"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { isAddress, parseEther, parseUnits } from "ethers";
import { Button, Dialog, Field, Notice } from "@/components/ui";
import { useAddressBook } from "@/lib/addressBook";
import { errMessage, EXPLORER_URL, transferEth, transferUsdc } from "@/lib/chain";
import { useInfluencers } from "@/lib/influencers";
import { shortAddress } from "@/lib/utils";
import { useWallet } from "./WalletProvider";

/** Sends USDC or ETH to a saved, listed or typed address. */
export function TransferDialog({ open, onClose, to = "" }: { open: boolean; onClose: () => void; to?: string }) {
  const { getSigner, usdcBalance, ethBalance, refreshBalance } = useWallet();
  const { influencers } = useInfluencers();
  const { entries } = useAddressBook();
  const [token, setToken] = useState<"USDC" | "ETH">("USDC");
  const [recipient, setRecipient] = useState(to);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRecipient(to);
    setAmount("");
    setError(null);
    setSent(null);
  }, [open, to]);

  const known = useMemo(
    () => [...entries.map((e) => ({ label: e.label, address: e.address })), ...influencers.map((i) => ({ label: `${i.handle} (${i.platform})`, address: i.evmAddress }))],
    [entries, influencers]
  );
  const name = known.find((k) => k.address.toLowerCase() === recipient.trim().toLowerCase())?.label;
  const balance = token === "USDC" ? usdcBalance : ethBalance;
  const decimals = token === "USDC" ? 6 : 18;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSent(null);
    let raw: bigint;
    try {
      raw = token === "USDC" ? parseUnits(amount.trim(), 6) : parseEther(amount.trim());
    } catch {
      return setError(`Enter an amount with at most ${decimals} decimals.`);
    }
    if (!isAddress(recipient.trim())) return setError("Enter a valid 0x address.");
    if (raw <= BigInt(0)) return setError("Enter an amount above 0.");
    if (balance !== null && raw > balance) return setError(`You do not have that much ${token}.`);
    setBusy(true);
    try {
      const signer = await getSigner();
      setSent(await (token === "USDC" ? transferUsdc : transferEth)(signer, recipient.trim(), raw));
      setAmount("");
      await refreshBalance();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Send tokens">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Token" hint={balance === null ? undefined : `You have ${(Number(balance) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${token}.`}>
          {(p) => (
            <select {...p} className="control" value={token} onChange={(e) => setToken(e.target.value as "USDC" | "ETH")}>
              <option>USDC</option>
              <option>ETH</option>
            </select>
          )}
        </Field>
        <Field label="To" hint={name ? `This is ${name}.` : "Pick a saved name or paste an address. Transfers cannot be reversed."}>
          {(p) => (
            <>
              <input {...p} list="known-addresses" className="control font-mono text-sm" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" />
              <datalist id="known-addresses">
                {known.map((k) => (
                  <option key={k.label + k.address} value={k.address}>
                    {k.label}
                  </option>
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Amount">
          {(p) => <input {...p} className="control num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />}
        </Field>
        {error && <Notice tone="bad">{error}</Notice>}
        {sent && (
          <Notice tone="good">
            Sent. Transaction{" "}
            {EXPLORER_URL ? (
              <a className="underline" href={`${EXPLORER_URL}/tx/${sent}`} target="_blank" rel="noreferrer">
                {shortAddress(sent)}
              </a>
            ) : (
              <span className="font-mono">{shortAddress(sent)}</span>
            )}
          </Notice>
        )}
        <Button type="submit" look="primary" className="w-full" busy={busy}>
          {busy ? "Sending" : `Send ${token}`}
        </Button>
      </form>
    </Dialog>
  );
}
