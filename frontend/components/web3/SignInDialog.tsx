"use client";

import { useEffect, useState } from "react";
import { Button, Dialog, Notice } from "@/components/ui";
import { errMessage } from "@/lib/chain";
import type { DevAccount } from "@/lib/devAccounts";
import { shortAddress } from "@/lib/utils";
import { TEST_ACCOUNTS_AVAILABLE, useWallet } from "./WalletProvider";

/** Sign-in with a browser wallet or, in development, a test account. */
export function SignInDialog({ open, reason, onClose }: { open: boolean; reason: string | null; onClose: () => void }) {
  const { signIn } = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<DevAccount[]>([]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (process.env.NODE_ENV !== "production") {
      if (TEST_ACCOUNTS_AVAILABLE) import("@/lib/devAccounts").then((m) => setAccounts(m.DEV_ACCOUNTS));
    }
  }, [open]);

  const start = async (account?: string) => {
    setBusy(account ?? "wallet");
    setError(null);
    try {
      await signIn(account);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Sign in with your wallet">
      <div className="space-y-5">
        {reason && <Notice tone="warn">{reason}</Notice>}
        <p className="text-ink-soft">Your wallet will ask you to sign a message. It is free, moves no money, and lets the app show only your own orders.</p>
        <Button look="primary" className="w-full" busy={busy === "wallet"} disabled={!!busy} onClick={() => start()}>
          {busy === "wallet" ? "Check your wallet" : "Continue with MetaMask"}
        </Button>
        {error && (
          <Notice tone="bad">
            {error}{" "}
            {/No wallet found/.test(error) && (
              <a className="underline" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
                Get MetaMask
              </a>
            )}
          </Notice>
        )}
        {TEST_ACCOUNTS_AVAILABLE && (
          <div className="border-t border-line pt-5">
            <h3>Or use a test account</h3>
            <p className="mb-3 mt-1 text-sm text-ink-soft">Shown only in development. The keys are public, so use them on the local chain and nowhere else.</p>
            <ul className="divide-y divide-line rounded border border-line">
              {accounts.map((a) => (
                <li key={a.id}>
                  <button type="button" disabled={!!busy} onClick={() => start(a.id)} className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-well disabled:opacity-50">
                    <span className="font-medium">{a.label}</span>
                    <span className="font-mono text-xs text-ink-soft">{busy === a.id ? "Signing in…" : shortAddress(a.address)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}
