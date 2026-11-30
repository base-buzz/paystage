import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Writing — the four-article series",
  description:
    "Four pieces on payment safety for AI agents: the two jobs a payment has, governance, the code that waited, and the seat the spec leaves open.",
};

/**
 * `/writing` — the four-article series, linked where they live.
 *
 * The prose is in the repo (`docs/writing/`), not duplicated here: one copy, one place to correct it, and a link that renders on GitHub. A
 * second copy on this site would drift the first time a figure changed.
 */
const SERIES = [
  {
    n: 1,
    title: "A payment has two jobs",
    blurb: "Authorisation and settlement are not the same decision, and a gate that only checks one of them is a log.",
    file: "01-a-payment-has-two-jobs.md",
  },
  {
    n: 2,
    title: "Governance, sourced",
    blurb: "What the x402 Foundation is and is not — the README footnote checked line for line against the Linux Foundation release.",
    file: "02-governance-sourced.md",
  },
  {
    n: 3,
    title: "The code that waited",
    blurb: "HTTP 402 sat reserved for decades. Two claims about that history were cut from this piece for want of a source, and the cut is in the text.",
    file: "03-the-code-that-waited.md",
  },
  {
    n: 4,
    title: "The seat the spec leaves open",
    blurb: "Where a verifier sits when nobody has written the seat into the specification.",
    file: "04-the-seat-the-spec-leaves-open.md",
  },
];

export default function WritingPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-4xl font-bold tracking-tight text-ink">Writing</h1>
      <p className="mt-4 text-lg leading-relaxed text-ink/80">
        Four pieces on what it means to check a payment before it is signed. They live in the repository, so the text you read is the text
        that ships — and when a figure changes, there is one copy to correct.
      </p>
      <ol className="mt-10 space-y-6">
        {SERIES.map((a) => (
          <li key={a.file} className="rounded-lg border border-ink/10 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/40">Part {a.n}</p>
            <h2 className="mt-1 text-lg font-semibold text-ink">
              <a
                className="underline decoration-ink/20 underline-offset-4 hover:decoration-ink/60"
                href={`https://github.com/base-buzz/paystage/blob/main/docs/writing/${a.file}`}
              >
                {a.title}
              </a>
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">{a.blurb}</p>
          </li>
        ))}
      </ol>
      <p className="mt-10 text-sm text-ink/50">
        Each piece carries its sources inline, with the date they were read. A claim without a source was cut, and the cuts are stated.
      </p>
    </main>
  );
}
