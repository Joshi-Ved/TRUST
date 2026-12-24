"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, Copy, Menu, X } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { TransferDialog } from "@/components/web3/TransferDialog";
import { useWallet } from "@/components/web3/WalletProvider";
import { CHAIN, DEPLOYMENTS, IS_LOCAL_CHAIN } from "@/lib/chain";
import { cn, formatUsdc, shortAddress } from "@/lib/utils";

const NAV = [
  { href: "/advertiser", label: "Advertise" },
  { href: "/influencer", label: "Create" },
  { href: "/data", label: "Data" },
  { href: "/audit", label: "Audit" },
  { href: "/explorer", label: "Chain" },
];

/** Site navigation and the account menu. */
export function Navbar() {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);
  const { address } = useWallet();
  const isArbiter = !!address && DEPLOYMENTS.some((d) => d.arbiter.toLowerCase() === address.toLowerCase());
  const links = [...NAV, ...(isArbiter ? [{ href: "/arbiter", label: "Disputes" }] : [])].map(({ href, label }) => {
    const here = path === href || path.startsWith(`${href}/`);
    return (
      <Link key={href} href={href} aria-current={here ? "page" : undefined} className={cn("rounded px-3 py-2 font-medium hover:bg-panel/10", here ? "text-panel shadow-[inset_0_-3px_0_rgb(var(--flame))]" : "text-panel/75")}>
        {label}
      </Link>
    );
  });

  return (
    <div className="sticky top-0 z-40 bg-ink text-panel">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-panel focus:px-4 focus:py-3 focus:text-ink">
        Skip to content
      </a>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link href="/" className="display mr-4 text-2xl" aria-label="TRUST, home">
          TRUST
          <span aria-hidden className="ml-1 inline-block h-[0.72em] w-[0.34em] -skew-x-[24deg] bg-flame" />
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {links}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Account />
          <button type="button" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-controls="mobile-nav" aria-label="Menu" className="rounded p-2 md:hidden">
            {menu ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>
      {menu && (
        <nav id="mobile-nav" aria-label="Main" className="grid border-t border-panel/15 px-2 py-2 md:hidden">
          {links}
        </nav>
      )}
    </div>
  );
}

function Account() {
  const { address, ready, openSignIn, signOut, usdcBalance, ethBalance, isTestAccount, addTestFunds, refreshBalance } = useWallet();
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    refreshBalance();
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest("[data-account]")) setOpen(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [open, refreshBalance]);

  if (!ready) return <span className="px-3 text-sm text-panel/70">Checking session…</span>;
  if (!address) {
    return (
      <Button look="primary" small onClick={openSignIn}>
        Sign in
      </Button>
    );
  }
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative" data-account>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="num flex items-center gap-2 rounded border border-panel/25 px-3 py-1.5 text-sm hover:border-panel/60">
        <span className="hidden sm:inline">{usdcBalance === null ? "" : formatUsdc(usdcBalance)}</span>
        <span className="font-mono text-xs">{shortAddress(address)}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-2 w-[290px] space-y-4 rounded-lg border border-line bg-panel p-4 text-ink shadow-xl">
          <div>
            <div className="text-sm text-ink-soft">{isTestAccount ? "Test account" : "Signed in"} on {IS_LOCAL_CHAIN ? "the local chain" : CHAIN.network}</div>
            <button
              type="button"
              className="mt-0.5 flex items-center gap-2 font-mono text-sm"
              onClick={() => navigator.clipboard.writeText(address).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
            >
              {shortAddress(address)} {copied ? <Check className="h-3.5 w-3.5 text-good" /> : <Copy className="h-3.5 w-3.5 text-ink-soft" />}
              <span className="sr-only">{copied ? "Copied" : "Copy address"}</span>
            </button>
          </div>
          <dl className="num grid grid-cols-2 gap-2 text-sm">
            <dt className="text-ink-soft">USDC</dt>
            <dd className="text-right font-semibold">{usdcBalance === null ? "Unavailable" : formatUsdc(usdcBalance)}</dd>
            <dt className="text-ink-soft">ETH for gas</dt>
            <dd className="text-right font-semibold">{ethBalance === null ? "Unavailable" : (Number(ethBalance) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 3 })}</dd>
          </dl>
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="grid gap-2">
            <Button small onClick={() => (setOpen(false), setSending(true))}>Send tokens</Button>
            <Button small busy={busy} onClick={() => run(addTestFunds)}>Add test funds</Button>
            <Link href="/addresses" onClick={() => setOpen(false)} className="link py-1 text-center text-sm">
              Address book
            </Link>
            <Button small look="danger" onClick={() => run(signOut)}>Sign out</Button>
          </div>
        </div>
      )}
      <TransferDialog open={sending} onClose={() => setSending(false)} />
    </div>
  );
}
