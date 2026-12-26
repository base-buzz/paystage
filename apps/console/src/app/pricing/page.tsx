import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";
import { HolderPricingSection } from "@/components/HolderPricingSection";
import { HumanServicesPricingSection } from "@/components/HumanServicesPricingSection";
import { PerCallMarketSection } from "@/components/PerCallMarketSection";
import { SPEND } from "@/lib/loadgen-spend";
import { INCOMING, assertClassified, formatSentence } from "@/lib/payments-incoming";
import {
  X402_LIST,
  x402ListAgreementSentence,
  x402ListAttribution,
  x402ListFetchDate,
  x402ListGradeSentence,
  x402ListImportSentence,
  x402ListPaymentReadySentence,
  x402ListPriceSentence,
  x402ListReadSentence,
  x402ListSettlementGuardSentence,
  x402ListSettlementSentence,
  x402ListTractionDetailSentence,
  x402ListTractionSentence,
  x402ListTractionSplitSentence,
} from "@/lib/x402-list";

/** A build with an unclassified transfer is a build whose published count cannot be trusted. */
assertClassified(INCOMING);
const CHECKED_ON = INCOMING.generatedAt.slice(0, 10);

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "The packages are free and MIT. The hosted evaluation costs 0.002 USDC per call, charged over x402 — and there is a self-hosted path that costs nothing.",
};

/**
 * `/pricing` for the engine (#477).
 *
 * The price was in the JSON-LD and in `docs/`, and on no page a person reads. Two rules:
 *
 *  1. **state the number** — 0.002 USDC per hosted evaluation — rather than "contact us", because a price a reader has to
 *     ask for is a price they assume is worse than it is;
 *  2. **say what is free beside it**, because most integrators should self-host and the honest answer is that the hosted
 *     endpoint exists for people who would rather not run anything.
 */
/** Keep technical slugs (e.g. hibra-ai-swap) on one line so a hyphen never splits an identifier. */
const auditSlugs = Array.from(
  new Set([
    X402_LIST.agreement?.bodyOnlyV1?.slug,
    ...(X402_LIST.agreement?.priceAgreement?.higherAtProbe?.map((row) => row.slug) ?? []),
    ...(X402_LIST.agreement?.priceAgreement?.unparsed?.map((row) => row.slug) ?? []),
    ...(X402_LIST.traction
      ? Object.values(X402_LIST.traction.topServices ?? {}).map((row) => row?.slug)
      : []),
    "facilitator-settled",
    "non-deduplicated",
    "https://x402-list.com/api/v1/stats",
    "self-payments",
    "Base+Solana",
    "Base-only",
    "x402stats",
  ].filter((slug): slug is string => typeof slug === "string" && slug.length > 0)),
).sort((a, b) => b.length - a.length);

function withNoWrap(text: string, slugs: string[]) {
  if (!text || slugs.length === 0) return text;
  const pattern = new RegExp(`(${slugs.map((slug) => slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return text.split(pattern).map((part, index) =>
    slugs.includes(part) ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export default function PricingPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-4xl font-bold tracking-tight text-ink">Pricing</h1>
      <p className="mt-4 text-lg leading-relaxed text-ink/80">
        The packages are free and MIT. The hosted evaluation is a fraction of a cent, because it does almost nothing: it reads
        a policy and answers.
      </p>

      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-ink/10 p-5">
          <h2 className="text-base font-semibold text-ink">Self-hosted — free</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink/70">
            Every package is MIT. Install{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">@paystage/mcp</code> or call the evaluator directly, and
            nothing leaves your machine.
          </p>
          <p className="mt-2 text-sm text-ink/50">No account, no key, no network.</p>
        </div>
        <div className="rounded-lg border border-ink/10 bg-ink/[0.02] p-5">
          <h2 className="text-base font-semibold text-ink">Hosted — 0.002 USDC per evaluation</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink/70">
            Charged over x402 per call, settled on Base. Convenience, not a different answer: the same rules, the same
            verdicts.
          </p>
          <p className="mt-2 text-sm text-ink/50">0.002 USDC at $1 ≈ $0.002. Ten thousand calls ≈ $20.</p>
          {/*
            * The facilitator arithmetic (#619). Our 2¢ gate is not the only per-call cost a seller pays — the facilitator that settles the transfer takes its own
            * cut, and the two published shapes are wildly different. A price page that quotes only our number lets a reader assume settlement is free, which is
            * the one assumption this table refuses to allow.
            *
            * Quotes read 2026-12-01 from the sources named beside them; the CDP sentence is the one R23 captured verbatim.
            */}
          <div className="mt-4 rounded-md border border-ink/10 p-3">
            <p className="text-sm leading-relaxed text-ink/70">
              <strong className="text-ink/80">What settlement costs beside our 2¢.</strong> A seller pays the facilitator as well as us, and the two
              published shapes are not close:
            </p>
            <table className="mt-2 w-full text-sm">
              <thead>
                <tr className="text-left text-ink/50">
                  <th className="py-1 pr-3 font-normal">facilitator</th>
                  <th className="py-1 pr-3 font-normal">published price</th>
                  <th className="py-1 font-normal">on a $0.002 call</th>
                </tr>
              </thead>
              <tbody className="text-ink/70">
                <tr className="border-t border-ink/10">
                  <td className="py-1 pr-3">Coinbase CDP</td>
                  <td className="py-1 pr-3">first 1,000 tx/month free, then $0.001 each (verification always free)</td>
                  <td className="py-1">paid by the seller, not the buyer: 50% of a 2¢ call past the free tier, 0% under 1,000</td>
                </tr>
                <tr className="border-t border-ink/10">
                  <td className="py-1 pr-3">PayAI</td>
                  <td className="py-1 pr-3">no percentage fee; the seller pays gas</td>
                  <td className="py-1">gas only</td>
                </tr>
                <tr className="border-t border-ink/10">
                  <td className="py-1 pr-3">
                    <strong className="text-ink/80">PayStage</strong>
                  </td>
                  <td className="py-1 pr-3">
                    <strong className="text-ink/80">0.002 USDC flat</strong>, no percentage
                  </td>
                  <td className="py-1">0.002 USDC</td>
                </tr>
              </tbody>
            </table>
            <p className="mt-2 text-xs leading-relaxed text-ink/50">
              CDP: <em>&ldquo;the first 1,000 onchain Facilitator transactions each month are free, then each additional onchain transaction costs
              $0.001&rdquo;</em> — read 2026-12-26 from <code>docs.cdp.coinbase.com/x402/seller/facilitator.md</code>; CDP bills the seller&rsquo;s
              account for the settle call, so the fee is a cost on the seller&rsquo;s side and is never added to the route price. PayAI:{" "}
              <em>&ldquo;per settlement, never a percentage&rdquo;</em> — read 2026-12-01 from <code>facilitator.payai.network/pricing</code>;
              its earlier terms also carried a 30% margin on gas, which R8 recorded and this table does not rely on. Both are theirs, not our
              measurement, and both can change without us.
            </p>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-ink/60">
            <strong className="text-ink/80">Why the price sits in a band, not anywhere.</strong> A call smaller than about
            <strong className="text-ink/80"> $0.002</strong> costs more in Base gas than it moves — at 0.006 gwei and 65,000 gas
            the transfer is roughly $0.00065, a third of a two-mill payment (gas re-checked 2026-11-27). A call much above
            <strong className="text-ink/80"> $0.50</strong> starts to be dominated by rail fees rather than by the work: a card
            processor charges about 2.9% + $0.30, which a two-decimal currency cannot express at all below a dollar. This is the
            band where a per-call charge is arithmetic rather than positioning.
          </p>

          <p className="mt-3 text-sm leading-relaxed text-ink/60">
            <strong className="text-ink/80">Checked against someone else&rsquo;s measurement.</strong> Our catalogue median ask is{" "}
            <strong className="text-ink/80">$0.0075</strong> over 18,299 resources from 1,394 payees.{" "}
            <a className="underline decoration-ink/20 underline-offset-2" href="https://x402-list.com/api/v1/stats">
              x402 List
            </a>{" "}
            publishes <strong className="text-ink/80">$0.01</strong> over 1,484 services and 12,323 endpoints, computed hourly. The
            two agree on the order of magnitude and differ by about a quarter, which is what two different populations should do: they
            count services and endpoints, we count advertised resources. Neither number is &ldquo;the&rdquo; market price, which is the
            reason both are on the record with their populations attached.
          </p>
        </div>
      </div>

      {/*
        #1691: x402-list.com's directory is a third-party listing we compare against our own 402
        census. The counts, agreement buckets, price sample, envelope-shape grade and body-only v1
        example all come from the generated snapshot (apps/console/src/lib/x402-list.generated.json);
        no audit figure is typed on this page. It is a second observation, not independent verification.
      */}
      <section
        id="x402-list-audit"
        className="mt-10 rounded-lg border border-ink/10 bg-ink/[0.02] p-6"
        aria-labelledby="x402-list-audit-title"
        data-x402-list-audit
      >
        <h2 id="x402-list-audit-title" className="text-base font-semibold text-ink">
          What x402-list.com agrees with our census — and what it does not
        </h2>
        <div className="mt-3 space-y-3 text-sm leading-6 text-ink/80">
          <p>
            <strong className="text-ink/90">Counts.</strong> {x402ListReadSentence()}
          </p>
          <p>
            <strong className="text-ink/90">Agreement audit.</strong> {x402ListAgreementSentence()}
          </p>
          <p>
            <strong className="text-ink/90">Prices.</strong> {withNoWrap(x402ListPriceSentence(), auditSlugs)}
          </p>
          <p>
            <strong className="text-ink/90">A grade.</strong> {x402ListGradeSentence()}
          </p>
          <p>
            <strong className="text-ink/90">What ready means.</strong> {withNoWrap(x402ListPaymentReadySentence(), auditSlugs)}
          </p>
          <p>
            <strong className="text-ink/90">Imports.</strong> {x402ListImportSentence()}
          </p>
          <p>
            <strong className="text-ink/90">Traction reconciliation.</strong>{" "}
            {withNoWrap(x402ListTractionSentence(), auditSlugs)}
          </p>
          <p>
            <strong className="text-ink/90">Where the volume is.</strong>{" "}
            {withNoWrap(x402ListTractionSplitSentence(), auditSlugs)}
          </p>
          <p>
            <strong className="text-ink/90">What decides the total.</strong>{" "}
            {withNoWrap(x402ListTractionDetailSentence(), auditSlugs)}
          </p>
          <p data-x402-list-settlement>
            <strong className="text-ink/90">Both settlement denominators.</strong>{" "}
            {withNoWrap(x402ListSettlementSentence(), auditSlugs)}
          </p>
          <p data-x402-list-settlement-guard>
            {withNoWrap(x402ListSettlementGuardSentence(), auditSlugs)}
          </p>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-ink/60" data-x402-list-attribution>
          {x402ListAttribution()} · read {x402ListFetchDate()} · source:{" "}
          <a
            className="underline decoration-ink/20 underline-offset-2"
            href={X402_LIST.source.url}
            rel="noopener noreferrer"
          >
            x402-list.com API
          </a>{" "}
          · second observation, not independent verification.
        </p>
      </section>

      {/* #741: the holder product's two halves, with their incumbent benchmarks and the USPS cost floor. */}
      <HolderPricingSection />

      {/* #965: three per-call services, each with its source cost, our price and a net margin — or the reason we may not resell it. */}
      <HumanServicesPricingSection />

      {/* #1250: the measured per-call market band beside the human-services catalogue, with the resale wall quoted. */}
      <PerCallMarketSection />

      <section className="mt-10 rounded-lg border border-ink/10 bg-ink/[0.02] p-5" aria-labelledby="paid-us">
        <h2 id="paid-us" className="text-lg font-semibold text-ink">
          Has anyone actually paid us?
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/80">
          <strong>{formatSentence(INCOMING)}</strong>
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/60">
          Checked {CHECKED_ON} over Base mainnet blocks {INCOMING.window.fromBlock.toLocaleString("en-US")}–
          {INCOMING.window.toBlock.toLocaleString("en-US")} ({INCOMING.window.label}). In that window the classifier
          counted <strong className="text-ink/80">{INCOMING.counts.external} external</strong> and{" "}
          {INCOMING.counts.ours} ours. It is generated from{" "}
          <code className="rounded bg-ink/5 px-1 py-0.5">apps/console/src/lib/payments-incoming.generated.json</code>, the
          committed output of <code className="rounded bg-ink/5 px-1 py-0.5">bin/payments-incoming.mjs</code>; the
          classifier and the address list are in the repository.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/80">
          <strong>What that testing cost us.</strong> {SPEND.settlements} settlements moved {SPEND.usdcMoved} USDC — to our own
          payee, so it came straight back; the cost is the gas, which was <strong>${SPEND.gas.burnedUsd}</strong> at{" "}
          {SPEND.gas.gasPriceGweiP90} gwei and ETH ${SPEND.gas.ethUsd}: <strong>{SPEND.gas.percentOfCap}%</strong> of the{" "}
          ${SPEND.cappedAt.usd}/{SPEND.cappedAt.windowDays}-day cap we hold ourselves to, leaving ${SPEND.gas.headroomUsd} of
          headroom. Every payer is ours, and the list is below.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/60">
          Gas is estimated at {SPEND.gas.unitsPerSettlement.toLocaleString("en-US")} gas per settlement — the figure one live
          self-facilitated settlement actually used — priced at the p90 of our measured gas distribution, so the estimate sits on the
          expensive side of normal. Generated by <code className="rounded bg-ink/5 px-1 py-0.5">scripts/loadgen-spend.mjs</code>.
        </p>
        {INCOMING.counts.external === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-ink/80">
            Zero external means exactly that: every transfer in this window came from a wallet on the published list
            below. It is not a claim about demand outside the window, and it is not a statement that the window is long
            enough.
          </p>
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-ink/80">
            The last external transfer was on {INCOMING.lastExternal?.date}. A transfer is not a customer, and this page
            does not call one.
          </p>
        )}
        <p className="mt-3 text-sm leading-relaxed text-ink/80">
          <strong>Explorer caveat.</strong> Our address&apos;s <code className="rounded bg-ink/5 px-1 py-0.5">tx_count</code>{" "}
          on any block explorer includes these transfers. Until an external payment exists, quoting that number as demand
          would be quoting ourselves.
        </p>
        <details open className="mt-4 text-sm text-ink/80">
          <summary className="cursor-pointer font-medium text-ink">
            The {INCOMING.knownPayers.length} addresses this classifier treats as ours
          </summary>
          <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink/70">
            {INCOMING.knownPayers.map((payer) => (
              <li key={payer.address}>
                <code className="rounded bg-ink/5 px-1 py-0.5">{payer.address}</code> — {payer.label} ({payer.role}
                {payer.retired ? ", retired" : ""}) · source: {payer.source}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs leading-relaxed text-ink/60">
            Published in <code className="rounded bg-ink/5 px-1 py-0.5">{INCOMING.knownPayersSource}</code>. A payer on this
            list is ours; every other transfer is external, including one whose payer cannot be read at all. There is no
            third bucket to hide a payment in.
          </p>
        </details>
      </section>

      <section className="mt-10 space-y-3 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">What this is not</h2>
        <p>
          Not a subscription, not per seat, and there is no plan to upgrade to. There is also no service level on the hosted
          endpoint: it is one Worker, and its limits are documented rather than promised.
        </p>
        <h2 className="mt-6 text-lg font-semibold text-ink">If a price changes</h2>
        <p>
          This page and <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">/.well-known/paystage.json</code> carry the
          number, and the manifest is what machines read. A price that changes in one and not the other is a bug, not a
          negotiation.
        </p>
      </section>

      {/*
        Three caps that get confused with each other (#583). Each belongs to somebody different, and a reader deciding what to set needs all three
        plus who says so. Every number here is quoted from the source named beside it, with the date it was read — a cap written from memory is how
        the off-peak rule ended up backwards.
      */}
      <section className="mt-10">
        <h2 className="text-base font-semibold text-ink">The three caps, and whose they are</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/80">
          None of these is a recommendation dressed as a limit. Each is a different thing, set by a different party:
        </p>
        <dl className="mt-4 grid gap-3 text-sm">
          <div className="rounded-lg border border-ink/10 p-4">
            <dt className="font-medium text-ink">0.05 USDC — our examples</dt>
            <dd className="mt-1 text-ink/70">
              The <code className="rounded bg-ink/5 px-1 py-0.5">max_amount</code> in the guard&apos;s README and the starter is 0.05 USDC: a policy
              an integrator writes for a loop of sub-cent calls, not a default the library applies. A policy without{" "}
              <code className="rounded bg-ink/5 px-1 py-0.5">max_amount</code> is invalid — there is no silent fallback, because a cap nobody chose
              is a cap nobody can defend.
            </dd>
          </div>
          <div className="rounded-lg border border-ink/10 p-4">
            <dt className="font-medium text-ink">$1.00 — the x402 client&apos;s own spend control</dt>
            <dd className="mt-1 text-ink/70">
              <code className="rounded bg-ink/5 px-1 py-0.5">@x402/core</code> declares{" "}
              <code className="rounded bg-ink/5 px-1 py-0.5">DEFAULT_MAX_AMOUNT_PER_PAYMENT = &quot;$1&quot;</code> in{" "}
              <code className="rounded bg-ink/5 px-1 py-0.5">dist/cjs/client/index.js:174</code> (read 2026-11-30). It applies to the client whether
              or not our guard is attached, so a policy above $1 does not raise it — it only stops our check from adding a second, looser opinion.
            </dd>
          </div>
          <div className="rounded-lg border border-ink/10 p-4">
            <dt className="font-medium text-ink">5 USDC — the protocol&apos;s per-payment ceiling</dt>
            <dd className="mt-1 text-ink/70">
              Coinbase&apos;s x402 documentation caps a single payment at 5 USDC (read 2026-11-30). That is the ceiling, not a default: nothing about
              it makes a $4 policy sensible for a 0.2¢ call.
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-sm leading-relaxed text-ink/80">
          <strong>What we set for ourselves:</strong> the hosted evaluation is {<span>0.002</span>} USDC per call, and our own loadgen runs under the
          published 30-day cap below. If you are choosing a number for your agent, pick it from what the calls cost — ours is written in{" "}
          <a href="https://github.com/base-buzz/paystage/blob/main/packages/x402-guard/README.md" className="text-deep hover:underline">
            the guard&apos;s README
          </a>
          , not inherited from any of the three above.
        </p>
      </section>

      {/*
        #614: Coinbase states our thesis in its own documentation. An instruction to an agent is not a server-enforced limit — the largest member of the
        x402 Foundation says so plainly, and that sentence is the reason this product exists. Quoted with the URL and the read date, because a paraphrase of
        someone else's docs is a claim about them.
      */}
      <section className="mt-10">
        <h2 className="text-base font-semibold text-ink">Instruction is not enforcement</h2>
        <blockquote className="mt-2 border-l-2 border-ink/20 pl-4 text-sm leading-relaxed text-ink/80">
          &ldquo;Set a research budget before authorizing paid requests; an instruction to the agent is not a server-enforced session spending limit.&rdquo;
          <footer className="mt-1 text-xs text-ink/60">
            — Coinbase, <em>coinbase-for-agents</em>,{" "}
            <a href="https://docs.cdp.coinbase.com/coinbase-for-agents" className="text-deep hover:underline">
              docs.cdp.coinbase.com/coinbase-for-agents
            </a>{" "}
            · read 2026-12-01
          </footer>
        </blockquote>
        <p className="mt-3 text-sm leading-relaxed text-ink/80">
          <strong>Instruction ≠ enforcement, so we enforce.</strong> A prompt that tells an agent to stay under a budget is a sentence in a context window; a
          check that runs before the signature is a limit. That difference is the whole product.
        </p>
      </section>

      <p className="mt-10 text-sm text-ink/60">
        The SM E-facing side is free while it is in build — see{" "}
        <a href="https://vouchguard.app/pricing" className="text-deep hover:underline">
          vouchguard.app/pricing
        </a>
        .
      </p>
    </main>
  );
}
