import Link from "next/link";
import { Navbar } from "@/components/layout/Navbar";
import { CHAIN } from "@/lib/chain";
import { formatAddress } from "@/lib/utils";

/** The product in four states. The same words appear on the order cards, so people learn them once. */
const STEPS = [
  { label: "Locked", text: "The advertiser deposits USDC into an escrow contract." },
  { label: "Posted", text: "The creator publishes the sponsored post." },
  { label: "Verified", text: "We read the post's public view count and check it against the agreed target." },
  { label: "Released", text: "If the target is met, the creator claims the payment. If not, nothing moves." },
];

const GUARANTEES = [
  { title: "Funds stay in a contract", text: "Neither side can withdraw early. Only a valid release, or the refund timer, moves the money." },
  { title: "Views are checked, not claimed", text: "Numbers come from the platform's public page, never from a screenshot." },
  { title: "Refund after 7 days", text: "If the work isn't delivered, the advertiser can take the full amount back." },
];

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#0b0c10] text-gray-100">
      <Navbar />

      <main className="flex-1">
        <section className="max-w-[1200px] mx-auto px-5 pt-20 pb-16">
          <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-white max-w-3xl leading-tight">
            Pay creators when the views are real.
          </h1>
          <p className="mt-5 text-lg text-gray-300 max-w-xl">
            Payment waits in escrow and is released only after the post&apos;s public view count meets the target you agreed.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/advertiser" className="px-5 py-2.5 rounded-lg bg-cyan-500 text-gray-950 font-medium hover:bg-cyan-400 transition-colors">
              I&apos;m an advertiser
            </Link>
            <Link href="/influencer" className="px-5 py-2.5 rounded-lg bg-white/10 text-white font-medium hover:bg-white/15 transition-colors">
              I&apos;m a creator
            </Link>
          </div>
        </section>

        <section aria-labelledby="how" className="border-t border-white/10">
          <div className="max-w-[1200px] mx-auto px-5 py-16">
            <h2 id="how" className="text-2xl font-semibold text-white">How a payment moves</h2>
            <ol className="mt-8 grid gap-px sm:grid-cols-2 lg:grid-cols-4 rounded-2xl overflow-hidden bg-white/10 border border-white/10">
              {STEPS.map((s, i) => (
                <li key={s.label} className="bg-[#14161c] p-6">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={`h-2.5 w-2.5 rounded-full ${i === STEPS.length - 1 ? "bg-emerald-400" : i === 0 ? "bg-amber-400" : "bg-cyan-400"}`}
                    />
                    <span className="text-white font-medium">{s.label}</span>
                  </div>
                  <p className="mt-3 text-sm text-gray-300 leading-relaxed">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="safe" className="border-t border-white/10">
          <div className="max-w-[1200px] mx-auto px-5 py-16">
            <h2 id="safe" className="text-2xl font-semibold text-white">Why it&apos;s safe for both sides</h2>
            <div className="mt-8 grid gap-8 md:grid-cols-3">
              {GUARANTEES.map((g) => (
                <div key={g.title}>
                  <h3 className="text-white font-medium">{g.title}</h3>
                  <p className="mt-2 text-sm text-gray-300 leading-relaxed">{g.text}</p>
                </div>
              ))}
            </div>
            <p className="mt-10 text-sm text-gray-400 max-w-2xl">
              The release is approved by a signature from an Internet Computer canister and enforced by the escrow contract on Ethereum.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 py-6 text-sm text-gray-400">
        <div className="max-w-[1200px] mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>TRUST</span>
          <span className="tabular-nums">
            Escrow {formatAddress(CHAIN.escrow)} · {CHAIN.chainId === 31337 ? "Local network" : "Sepolia"}
          </span>
        </div>
      </footer>
    </div>
  );
}
