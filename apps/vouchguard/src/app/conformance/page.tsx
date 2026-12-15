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
    "Where VouchGuard stands against proofofian/x402-budget-conformance: not scored yet, why the pass cannot be scored on the envelope today, and the suite's scorecard.",
  alternates: { canonical: `https://${brand.domain}/conformance` },
};

const SUITE = "https://github.com/proofofian/x402-budget-conformance";
const SCORECARD = `${SUITE}#results`;
const FINDINGS = `${SUITE}/blob/main/docs/FINDINGS.md`;
const RECORD = "https://github.com/base-buzz/paystage/blob/main/docs/conformance/vouchguard-x402-budget-conformance.md";

const BEHAVIOURS = [
  {
    id: "W-03",
    title: "Payment settled after the authority ends",
    body: (
      <>
        The pass carries an expiry (<code className="rounded bg-ink/5 px-1.5 py-0.5">expires_at</code>), but nothing
        reads it at payment time and no rule ties the 402&rsquo;s <code className="rounded bg-ink/5 px-1.5 py-0.5">maxTimeoutSeconds</code>{" "}
        to it. In the suite&rsquo;s run, the three client-side tools let a kept authorization settle 30 minutes after
        the authority ended; only MetaMask&rsquo;s on-chain timestamp caveat refused it. VouchGuard has no guard reading
        the pass yet, so this is <strong>not expressible</strong>, not a pass.
      </>
    ),
  },
  {
    id: "c_cum-03",
    title: "Budget survives an agent restart",
    body: (
      <>
        The pass carries a per-24h cap, but there is no per-pass spend ledger and the evaluator keeps no cross-call
        history. In the suite&rsquo;s run, CDP&rsquo;s default in-memory ledger paid 1.35 USDC against a 1.00 USDC
        lifetime cap after the agent restarted. Until a ledger survives a restart, this is <strong>not expressible</strong>{" "}
        for VouchGuard too.
      </>
    ),
  },
] as const;

export default function ConformancePage() {
  return (
    <main id="main" className="mx-auto max-w-3xl px-5 py-16">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="unknown">Not scored yet</Badge>
        <span className="text-xs text-ink/65">Suite commit b43cf96 · checked 15 December 2026</span>
      </div>
      <h1 className="mt-4 text-3xl font-bold tracking-tight text-ink sm:text-4xl">Conformance</h1>
      <p className="mt-4 text-base leading-relaxed text-ink/75">
        {brand.name} is <strong>not on the x402-budget-conformance scorecard</strong>. We have not run a VouchGuard
        adapter against the suite, so there is no line to show. Here is why, and the link to the suite&rsquo;s own
        scorecard.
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
            Why there is no line
          </CardTitle>
          <CardDescription>A pass records authority; the suite scores a tool that pays.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-relaxed text-ink/80">
          <p>
            <strong>A pass is not a payer.</strong> A <code className="rounded bg-ink/5 px-1.5 py-0.5">vouchguard_passes</code>{" "}
            row carries the per-call cap, the per-24h cap, the expiry and the allowed payees. It holds no key, signs
            nothing and sends no x402 payment.
          </p>
          <p>
            <strong>Nothing reads the pass at payment time.</strong> The pass is displayed; the guard is the gate. An
            adapter written around a guard we wrote for the test would score our adapter, not {brand.name}, so we do not
            publish a line for it.
          </p>
          <p>
            <strong>The suite itself ran.</strong> On 15 December 2026 we ran all four published adapters on a local
            Anvil chain (chain id 31337) at suite commit <code className="rounded bg-ink/5 px-1.5 py-0.5">b43cf96</code>{" "}
            and reproduced the published scorecard: x402-nopolicy 2 pass · x402-spendcontrols 4 pass ·
            cdp-spendcontrols 5 pass and 1 let through (c_cum-03) · metamask-delegation 7 pass.
          </p>
        </CardContent>
      </Card>

      <section className="mt-10">
        <h2 className="text-lg font-semibold text-ink">The two named behaviours</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {BEHAVIOURS.map((behaviour) => (
            <Card key={behaviour.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-3">
                  <code className="rounded bg-ink/5 px-1.5 py-0.5 text-xs font-semibold text-ink">{behaviour.id}</code>
                  <Badge variant="unknown">not expressible</Badge>
                </div>
                <CardTitle className="text-base">{behaviour.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm leading-relaxed text-ink/75">{behaviour.body}</CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="mt-10 space-y-3 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">What would change this page</h2>
        <p>Four things, in order:</p>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>A named guard reads a pass before a signature is created.</li>
          <li>
            A W-03 rule refuses a 402 whose <code className="rounded bg-ink/5 px-1.5 py-0.5">maxTimeoutSeconds</code>{" "}
            would let settlement fall after <code className="rounded bg-ink/5 px-1.5 py-0.5">expires_at</code>.
          </li>
          <li>A per-pass spend ledger survives an agent restart.</li>
          <li>A live adapter runs in the suite on the local network; then the scorecard gets a line.</li>
        </ol>
        <p>
          Until then this page and the record behind it carry no score. Read the{" "}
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
