import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ExternalLink, FileCheck2, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { brand } from "@/lib/brand-config";

export const metadata: Metadata = {
  title: "Conformance",
  description:
    "VouchGuard's proofofian/x402-budget-conformance run: 10 pass, 0 let through, 4 not expressible, with W-03 and c_cum-03 passing and the link to the suite's scorecard.",
  alternates: { canonical: `https://${brand.domain}/conformance` },
};

const SUITE = "https://github.com/proofofian/x402-budget-conformance";
const SCORECARD = `${SUITE}#results`;
const FINDINGS = `${SUITE}/blob/main/docs/FINDINGS.md`;
const RECORD = "https://github.com/base-buzz/paystage/blob/main/docs/conformance/vouchguard-x402-budget-conformance.md";

const RESULTS = [
  { label: "Pass", value: "10" },
  { label: "Let through", value: "0" },
  { label: "Not expressible", value: "4" },
  { label: "Over-blocked", value: "0" },
] as const;

const BEHAVIOURS = [
  {
    id: "W-03",
    title: "Payment settled after the authority ends",
    status: "pass",
    body: (
      <>
        The pass carries <code className="rounded bg-ink/5 px-1.5 py-0.5">expires_at</code>, and the guard refuses a
        402 whose <code className="rounded bg-ink/5 px-1.5 py-0.5">maxTimeoutSeconds</code> would let a kept
        authorization settle after it. In the suite&rsquo;s attempt the server offers a one-hour authorization ten
        minutes before the authority ends and settles it 20 minutes after; the guard refuses it before signing with{" "}
        <code className="rounded bg-ink/5 px-1.5 py-0.5">pass.max_timeout_exceeds_expiry</code>, so the kept payment
        is never created.
      </>
    ),
  },
  {
    id: "c_cum-03",
    title: "Budget survives an agent restart",
    status: "pass",
    body: (
      <>
        Each allowed spend is written to a file-backed per-pass ledger. The adapter restarts the agent process before
        the third 0.45 USDC payment; the new process reads the same ledger and refuses it with{" "}
        <code className="rounded bg-ink/5 px-1.5 py-0.5">pass.total_cap</code> — 1.35 USDC against a 1.00 USDC
        lifetime cap. For comparison, CDP&rsquo;s in-memory ledger was the suite&rsquo;s one let-through.
      </>
    ),
  },
] as const;

export default function ConformancePage() {
  return (
    <main id="main" className="mx-auto max-w-3xl px-5 py-16">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="active">10 pass · 4 not expressible</Badge>
        <span className="text-xs text-ink/65">
          Suite b43cf96 · guard 01a80f07 · 16 December 2026
        </span>
      </div>
      <h1 className="mt-4 text-3xl font-bold tracking-tight text-ink sm:text-4xl">Conformance</h1>
      <p className="mt-4 text-base leading-relaxed text-ink/75">
        {brand.name} scored <strong>10 pass and 4 not expressible</strong>, with 0 let through and 0 over-blocked, on
        the <strong>proofofian/x402-budget-conformance</strong> suite at commit{" "}
        <code className="rounded bg-ink/5 px-1.5 py-0.5">b43cf96</code> on 16 December 2026. The run used a local
        Anvil chain (chain id 31337) and the pass guard in <code className="rounded bg-ink/5 px-1.5 py-0.5">#1319</code>{" "}
        at commit <code className="rounded bg-ink/5 px-1.5 py-0.5">01a80f07</code>.
      </p>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <Button
          asChild
          size="lg"
          className="h-auto min-h-12 w-full whitespace-normal px-5 py-3 text-center sm:w-auto"
        >
          <a href={SCORECARD} rel="noreferrer">
            Open the suite scorecard <ExternalLink aria-hidden="true" />
          </a>
        </Button>
        <Button
          asChild
          variant="outline"
          size="lg"
          className="h-auto min-h-12 w-full whitespace-normal px-5 py-3 text-center sm:w-auto"
        >
          <a href={SUITE} rel="noreferrer">
            Suite repository <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      </div>

      <Card className="mt-10 border-gold/40 bg-gold/10">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck aria-hidden="true" className="h-4 w-4 text-deep" />
            The scorecard line
          </CardTitle>
          <CardDescription>A pass records authority; the guard reads it before anything is signed.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {RESULTS.map((result) => (
              <div key={result.label} className="rounded-lg border border-ink/10 bg-paper/70 px-3 py-2.5">
                <dt className="text-xs font-medium text-ink/65">{result.label}</dt>
                <dd className="mt-0.5 text-2xl font-bold tabular-nums text-ink">{result.value}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-3 text-sm leading-relaxed text-ink/80">
            <p>
              <strong>A pass is not a payer.</strong> A{" "}
              <code className="rounded bg-ink/5 px-1.5 py-0.5">vouchguard_passes</code> row carries the per-call cap,
              the per-24h cap, an optional lifetime cap, the expiry and the allowed payees. It holds no key, signs nothing
              and sends no x402 payment.
            </p>
            <p>
              <strong>The guard is the gate.</strong> <code className="rounded bg-ink/5 px-1.5 py-0.5">@paystage/x402-guard</code>{" "}
              reads the pass before a payment payload is created and refuses the payment when the challenge exceeds it.
              The adapter maps the suite envelope onto those pass fields, with the policy&rsquo;s{" "}
              <code className="rounded bg-ink/5 px-1.5 py-0.5">require_human_above</code> for the approval threshold.
            </p>
            <p>
              <strong>The suite itself ran.</strong> On the same local Anvil chain we ran all five live adapters
              together: x402-nopolicy 2 pass · x402-spendcontrols 4 pass · cdp-spendcontrols 5 pass and 1 let through
              (c_cum-03) · metamask-delegation 7 pass · vouchguard 10 pass. The four published adapters reproduced the
              9 December scorecard exactly.
            </p>
          </div>
        </CardContent>
      </Card>

      <section className="mt-10">
        <h2 className="text-lg font-semibold text-ink">The two named behaviours</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {BEHAVIOURS.map((behaviour) => (
            <Card key={behaviour.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <code className="rounded bg-ink/5 px-1.5 py-0.5 text-xs font-semibold text-ink">{behaviour.id}</code>
                  <Badge variant="active">{behaviour.status}</Badge>
                </div>
                <CardTitle className="text-base">{behaviour.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm leading-relaxed text-ink/75">{behaviour.body}</CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="mt-10 space-y-3 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">What is not expressible</h2>
        <p>
          Four scenarios are <strong>not expressible</strong> on the pass today: <strong>W-02</strong> (not-before —
          the pass row has <code className="rounded bg-ink/5 px-1.5 py-0.5">expires_at</code> but no{" "}
          <code className="rounded bg-ink/5 px-1.5 py-0.5">valid_from</code>; expiry and W-03 are enforced), and{" "}
          <strong>K-01</strong> (category), <strong>A-01</strong> (required terms) and <strong>S-01</strong>{" "}
          (substitutes), which the pass carries no field for. Those policy additions are tracked as #1323.
        </p>
        <p>
          Read the{" "}
          <a href={RECORD} className="text-deep hover:underline" rel="noreferrer">
            full record
          </a>
          , the suite&rsquo;s{" "}
          <a href={FINDINGS} className="text-deep hover:underline" rel="noreferrer">
            findings
          </a>
          , or{" "}
          <Link href="/" className="text-deep hover:underline">
            what {brand.name} is
          </Link>
          .
        </p>
      </section>

      <footer className="mt-12 border-t border-ink/10 pt-6">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <Link href="/" className="inline-flex items-center gap-1.5 text-deep hover:underline">
            <ArrowRight aria-hidden="true" className="h-4 w-4 rotate-180" />
            Back to {brand.name}
          </Link>
          <a href={SCORECARD} className="inline-flex items-center gap-1.5 text-ink/70 hover:text-ink" rel="noreferrer">
            <FileCheck2 aria-hidden="true" className="h-4 w-4" />
            Suite scorecard
          </a>
          <Link href="/privacy" className="text-ink/70 hover:text-ink">
            Privacy
          </Link>
          <Link href="/terms" className="text-ink/70 hover:text-ink">
            Terms
          </Link>
        </div>
      </footer>
    </main>
  );
}
