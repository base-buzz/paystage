import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";

import { WrappedValue } from "@/components/WrappedValue";
import {
  ABUSE_FALLBACK_EMAIL,
  ABUSE_QUEUE_NAME,
  ILLEGAL_CONTENT_DECIDER,
  REPORT_CATEGORIES,
  REPORT_CATEGORY_LABELS,
  responseTimeTextFor,
} from "@/lib/mint/report";
import {
  MINT_TERMS_HASH,
  MINT_TERMS_POLICY_URL,
  MINT_TERMS_TEXT,
  MINT_TERMS_VERSION,
} from "@/lib/mint/terms";

export const metadata: Metadata = {
  title: "What mint402 does and does not verify",
  description:
    "mint402 wraps the URL you give us. We do not verify that the data is accurate, lawful to redistribute or yours to sell. What we do verify, what the listing publishes, the terms accepted at mint, and the illegal-content report path.",
  alternates: { canonical: MINT_TERMS_POLICY_URL },
  openGraph: {
    type: "website",
    url: MINT_TERMS_POLICY_URL,
    siteName: "mint402",
    title: "What mint402 does and does not verify",
    description:
      "We wrap what you give us. Quality is the market's job; illegal content is stopped through a named queue with a published response time.",
  },
};

/**
 * `/mint/policy` (and `/policy` on mint402.xyz via the host rewrite) — the policy page that ships before an external
 * seller arrives (#1258).
 *
 * It is deliberately specific about what is checked and what is not. The distinction the row asks for is stated on
 * the page: quality is the market's job; legality is not a market question, and the illegal-content path names a
 * queue, a response time and the human who decides. The accepted terms are rendered from the same module the mint row
 * hashes, so the version and hash on the page are the ones acceptance records.
 */
export default function MintPolicyPage() {
  return (
    <main className="lp">
      <div className="lp-wrap" style={{ paddingTop: 72, paddingBottom: 96 }}>
        <p className="lp-eyebrow">MINT402 · POLICY</p>
        <h1 className="lp-h1" style={{ maxWidth: "24ch" }}>
          We wrap what you give us.
        </h1>
        <p className="lp-lede" style={{ maxWidth: "60ch" }}>
          We do not verify that the data is accurate, lawful to redistribute, or yours to sell — that is your claim
          and your liability. We publish each endpoint&rsquo;s declared source, price, handler and payout address so
          buyers can compare you. We do not rank you, filter you, or approve you.
        </p>

        <section className="mt-12 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="verify-yes">
          <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-ink/50" id="verify-yes">
            What we do verify
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/70">
            <li>
              The source URL answers an http(s) fetch from a public address: private hosts, loopback and link-local
              targets are refused, redirects are re-checked, the body is capped at 256 KB and the fetch at 5 seconds.
            </li>
            <li>
              The price we suggest comes from a dated capture of advertised Base USDC x402 prices, with the population
              and read date printed beside it.
            </li>
            <li>
              The endpoint answers a real x402 402 challenge with the registered price, network and payTo; the receipt
              page calls it and issues nothing when the challenge is absent.
            </li>
          </ul>
        </section>

        <section className="mt-8 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="verify-no">
          <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-ink/50" id="verify-no">
            What we do not verify
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/70">
            <li>
              <strong>Accuracy, completeness, freshness or quality.</strong> Thin, stale or badly typed data is still
              wrapped. Quality is the market&rsquo;s job: an agent compares challenges, and a worse dataset should lose
              to a better one.
            </li>
            <li>
              <strong>Legality or ownership.</strong> We do not check that you have the right to redistribute the
              source and we do not license it. The seller is responsible for the data and for every claim about it.
            </li>
            <li>
              <strong>That a seller delivers or a buyer pays.</strong> A 402 challenge states payment terms; it is not
              an endorsement of the endpoint, a settlement, or a promise of uptime.
            </li>
          </ul>
          <p className="mt-4 text-sm leading-relaxed text-ink/70">
            <strong>Quality stays the market&rsquo;s job. Legality is not a market question.</strong> There is no
            review queue, no approval step and no ranking. The one case where the honest answer is that we stop an
            endpoint is a report about illegal content, handled through the path below.
          </p>
        </section>

        <section className="mt-8 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="provenance">
          <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-ink/50" id="provenance">
            What every listing shows the buyer
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink/70">
            Every hosted listing on{" "}
            <Link className="underline" href="/operators">
              /operators
            </Link>{" "}
            states <strong>source: seller-declared</strong> with the URL the seller gave us, the price, the handler,
            the payout address and <strong>hosted by 402board</strong>. The declared source is a fact about where the
            URL came from, not a judgement about the data. A seller can read their endpoint&rsquo;s declared source on
            the same listing a buyer sees.
          </p>
        </section>

        <section className="mt-8 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="reports">
          <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-ink/50" id="reports">
            Reporting an endpoint, and illegal content
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink/70">
            Reports go to the named queue <code className="font-mono">{ABUSE_QUEUE_NAME}</code> through the{" "}
            <Link className="underline" href="/mint/report">
              report form
            </Link>
            . Every report is written to the queue with a due time; if the queue store cannot be reached, the form
            names the fallback mailbox{" "}
            <a className="underline" href={`mailto:${ABUSE_FALLBACK_EMAIL}`}>
              {ABUSE_FALLBACK_EMAIL}
            </a>
            .
          </p>
          <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[14rem_1fr]">
            {REPORT_CATEGORIES.map((category) => (
              <div className="contents" key={category}>
                <dt className="text-ink/55">{REPORT_CATEGORY_LABELS[category]}</dt>
                <dd className="text-ink/80">
                  first response within <strong>{responseTimeTextFor(category)}</strong>
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm leading-relaxed text-ink/70">
            <strong>The illegal-content path.</strong> An illegal-content report is the one case where we stop an
            endpoint rather than let the market decide. A named human — {ILLEGAL_CONTENT_DECIDER} — makes the
            decision within the published window of{" "}
            <strong>{responseTimeTextFor("illegal-content")}</strong>, and the decision is recorded against the
            report in the queue. A report may include a SHA-256 content hash; that hash is recorded for comparison
            against known abuse material, and no model is asked to judge the content. A report about one endpoint
            does not review or gate any other.
          </p>
        </section>

        <section className="mt-8 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="terms">
          <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-ink/50" id="terms">
            Terms accepted at mint
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink/70">
            A mint requires an explicit acceptance of the terms below and a wallet address; the mint row records the
            wallet, the source URL, the acceptance time, the version and the SHA-256 hash of this exact text. The
            wallet is recorded as self-declared, not signature-verified: there is no sign-in at mint yet. Without that
            record the disclaimer would be a sentence on a page.
          </p>
          <div className="mt-4 rounded-xl border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-5">
            <p className="text-xs uppercase tracking-[0.08em] text-ink/50">
              Version <span className="font-mono text-ink/70">{MINT_TERMS_VERSION}</span>
            </p>
            <p className="mt-1 font-mono text-[11px] leading-relaxed text-ink/60 [overflow-wrap:anywhere]">
              sha256 <WrappedValue value={MINT_TERMS_HASH} breakEvery={16} />
            </p>
            <pre className="mt-4 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-ink/80">
              {MINT_TERMS_TEXT}
            </pre>
          </div>
        </section>

        <p className="mt-10 text-sm text-ink/70">
          <Link className="underline" href="/mint">
            ← mint an endpoint
          </Link>{" "}
          ·{" "}
          <Link className="underline" href="/mint/report">
            report an endpoint
          </Link>
        </p>
      </div>
    </main>
  );
}
