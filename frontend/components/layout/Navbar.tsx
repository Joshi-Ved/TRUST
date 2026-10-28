"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck, ArrowRightLeft } from "lucide-react";
import { useWallet } from "@/components/web3/WalletProvider";
import { TransferModal } from "@/components/web3/TransferModal";
import { formatAddress } from "@/lib/utils";
import { CHAIN } from "@/lib/chain";

const NAV = [
  { href: "/advertiser", label: "Advertiser" },
  { href: "/influencer", label: "Creator" },
  { href: "/audit", label: "Audit" },
  { href: "/bigdata", label: "Data" },
  { href: "/explorer", label: "Explorer" },
  { href: "/addresses", label: "Addresses" },
];

const fmt = (raw: bigint | null, decimals: number, max = 2) =>
  raw === null ? "–" : (Number(raw) / 10 ** decimals).toLocaleString("en-US", { minimumFractionDigits: max === 2 && decimals === 6 ? 2 : 0, maximumFractionDigits: max });

export function Navbar() {
  const pathname = usePathname();
  const { address, usdcBalance, ethBalance, connect, connectDevAccount, activeDevAccount, requestFaucet, connecting, error } = useWallet();
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const local = CHAIN.chainId === 31337;

  return (
    <header className="sticky top-0 z-50 bg-[#0b0c10]/90 backdrop-blur-md border-b border-white/10">
      <div className="max-w-[1200px] mx-auto px-5 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6 min-w-0">
          <Link href="/" className="flex items-center gap-2 text-white font-semibold">
            <ShieldCheck className="h-5 w-5 text-cyan-400" aria-hidden />
            TRUST
          </Link>

          <nav aria-label="Main" className="hidden md:flex items-center gap-1">
            {NAV.map((n) => {
              const active = pathname?.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={`px-3 py-1.5 rounded-md text-sm transition-colors ${active ? "bg-white/10 text-white" : "text-gray-400 hover:text-white"}`}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3 text-sm">
          <span className="hidden lg:inline text-gray-400">{local ? "Local network" : "Sepolia"}</span>

          {local && (
            <select
              aria-label="Test account"
              value={activeDevAccount ? activeDevAccount.id : "metamask"}
              onChange={(e) => (e.target.value === "metamask" ? connect() : connectDevAccount(e.target.value))}
              className="px-2 py-1.5 rounded-md bg-white/[0.06] border border-white/10 text-gray-200 text-sm cursor-pointer"
            >
              <option value="account-0">Advertiser</option>
              <option value="account-1">Creator @satoshi</option>
              <option value="account-2">Creator @defi</option>
              <option value="metamask">MetaMask</option>
            </select>
          )}

          {address && (
            <div className="hidden sm:flex items-center gap-3 text-gray-300 tabular-nums">
              <span>{fmt(usdcBalance, 6)} USDC</span>
              {local && (
                <button onClick={() => requestFaucet()} className="text-cyan-400 hover:text-cyan-300">
                  Get test funds
                </button>
              )}
              <button
                onClick={() => setIsTransferOpen(true)}
                aria-label="Transfer tokens"
                className="flex items-center gap-1 text-cyan-400 hover:text-cyan-300"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden />
                Send
              </button>
            </div>
          )}

          {error && !address && (
            <span title={error} className="hidden sm:block max-w-[240px] truncate text-red-400">
              {error}
            </span>
          )}

          <button
            onClick={() => connect()}
            disabled={connecting}
            className="px-4 py-1.5 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400 disabled:opacity-50 transition-colors"
          >
            {address ? formatAddress(address) : connecting ? "Connecting…" : "Connect wallet"}
          </button>
        </div>
      </div>

      <nav aria-label="Main (compact)" className="md:hidden flex gap-1 px-5 pb-2 overflow-x-auto">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={`shrink-0 px-3 py-1.5 rounded-md text-sm ${pathname?.startsWith(n.href) ? "bg-white/10 text-white" : "text-gray-400"}`}
          >
            {n.label}
          </Link>
        ))}
      </nav>

      <TransferModal isOpen={isTransferOpen} onClose={() => setIsTransferOpen(false)} />
    </header>
  );
}
