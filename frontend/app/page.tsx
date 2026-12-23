import { Lane } from "@/components/orders/Lane";
import { ButtonLink } from "@/components/ui";

const LEGS = [
  { title: "Lock", text: "The advertiser puts the full payment into a smart contract, with a view target and a deadline." },
  { title: "Post", text: "The creator accepts and publishes. AI can draft a script in their own style, with the sponsorship disclosed." },
  { title: "Prove", text: "We read the public view count and look for signs of bought views. Nobody types in their own numbers." },
  { title: "Pay", text: "At the target, a payout signature is issued and the creator collects. If it is missed, the money goes back." },
];

export default function Home() {
  return (
    <>
      {/* Full width: the negative margins undo the page's own column. */}
      <section className="-mt-10 ml-[calc(50%-50vw)] w-screen bg-ink text-panel sm:-mt-14">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 sm:px-6 lg:grid-cols-[1.35fr_1fr] lg:items-end">
          <div className="py-16 sm:py-24">
            <h1 className="display text-[clamp(2.75rem,8vw,5.75rem)]">Pay creators when the views are real</h1>
            <p className="mt-6 max-w-xl text-lg text-panel/80">Sponsorship money is locked before the post goes up, and released when the public count reaches the number you both agreed.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/advertiser" look="primary">
                Book a creator
              </ButtonLink>
              <ButtonLink href="/influencer" className="border-panel/30 bg-transparent text-panel hover:border-panel">
                Get paid for posts
              </ButtonLink>
            </div>
          </div>
          <Kerb />
        </div>
      </section>

      <section className="grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
        {LEGS.map((l) => (
          <div key={l.title}>
            <div aria-hidden className="mb-4 h-3 -skew-x-[24deg] rounded-[1px] bg-ink" />
            <h2>{l.title}</h2>
            <p className="mt-2 text-ink-soft">{l.text}</p>
          </div>
        ))}
      </section>

      <section className="grid items-center gap-8 rounded-lg border border-line bg-panel p-6 sm:p-10 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <h2 className="!text-2xl">Both sides watch the same track</h2>
          <p className="mt-2 text-ink-soft">Every order moves through five stages, and each one is backed by the contract or the public post, not by someone&apos;s word.</p>
        </div>
        <Lane status="ProofSubmitted" />
      </section>

      <section className="grid gap-8 sm:grid-cols-3">
        {[
          ["/data", "Ask the data", "Query creators, posts and payments in plain words or SQL, alongside your own files."],
          ["/audit", "Check any post", "See the public counts behind a link, and whether they look natural."],
          ["/explorer", "Follow the money", "Every deposit, payout and refund, read from the blockchain."],
        ].map(([href, title, text]) => (
          <div key={href}>
            <h3>
              <a href={href} className="link">
                {title}
              </a>
            </h3>
            <p className="mt-1 text-ink-soft">{text}</p>
          </div>
        ))}
      </section>
    </>
  );
}

/** Five kerb stripes narrowing towards the finish, one for each stage of an order. */
function Kerb() {
  return (
    <svg viewBox="0 0 400 300" aria-hidden className="w-full max-lg:hidden" preserveAspectRatio="xMaxYMax meet">
      {[0, 1, 2, 3, 4].map((i) => {
        const h = 260 - i * 46;
        const x = 6 + i * 74;
        const slant = h * 0.42;
        return <polygon key={i} points={`${x},300 ${x + 52},300 ${x + 52 + slant},${300 - h} ${x + slant},${300 - h}`} fill={i === 3 ? "rgb(var(--flame))" : "rgb(var(--panel))"} opacity={i > 3 ? 0.28 : 1} />;
      })}
    </svg>
  );
}
