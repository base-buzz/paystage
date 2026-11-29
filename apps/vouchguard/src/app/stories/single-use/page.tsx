import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "This agent may pay this seller once",
  description:
    "Story 3 of 6: a single-use pass — the clearest demonstration of authority, and the consumed state it still needs.",
};

/**
 * Story 3 (#424) — the single-use pass.
 *
 * Of the six, this is the one a person understands in a sentence: one payment, one seller, one day. It is also the
 * cleanest place to show the difference between a cap (bounded amount) and a use (bounded count). The state does not
 * exist yet, so the page shows the rule and refuses to pretend.
 */
export default function SingleUseStory() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">Story 3 of 6</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-ink">This agent may pay this seller once</h1>
        <Badge variant="unknown">not built</Badge>
      </div>
      <p className="mt-3 text-sm text-ink/60">Actor: a principal granting one purchase.</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">The story</h2>
        <p>
          A person needs one thing bought: <em>&ldquo;this agent may pay this seller once, $5, today.&rdquo;</em> They
          grant exactly that. The agent pays. A second attempt — the agent retries, or a compromised agent tries again —
          must find nothing left to spend.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the product allows</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>A per-payment cap of <code className="rounded bg-ink/5 px-1.5 py-0.5">$5.00</code>, inclusive.</li>
          <li>An allowed-payee list naming the one seller.</li>
          <li>An expiry that ends the authority today.</li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the rule blocks</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Amount, not count.</strong> The window ceiling bounds the total inside the window. If the cap is
            $5 and the window ceiling is $20, four $5 payments are all within the mandate — the count is not a rule.
          </li>
          <li>
            <strong>No consumed state.</strong> Nothing records that this serial has been used, so nothing can refuse
            the second payment for being second. A retry is indistinguishable from the first attempt.
          </li>
          <li>
            <strong>Retries are not idempotent at the mandate.</strong> The pass can say &ldquo;once&rdquo; on its face;
            without a settlement-time consumption record, the face is a promise rather than a mechanism.
          </li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">Real or self-imposed?</h2>
        <p>
          Real. This one needs engine work — a consumed field or a consumption record written when the payment settles,
          plus the refusal rule it implies. It is nearly free once the state machine exists, which is why it is on the
          list, but it is not a copy change and this page will not describe it as one.
        </p>
      </section>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">Status: not built</CardTitle>
          <CardDescription>No consumed state exists, so a second payment inside the window is still within the mandate.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm leading-relaxed text-ink/80">
          <p>
            What this page does not claim: that setting a $5 cap and a one-payee allow-list makes a pass single-use.
            It makes one payment bounded. The second payment is a different question, and the product does not answer
            it yet.
          </p>
        </CardContent>
      </Card>

      <p className="mt-8 text-sm text-ink/60">
        <Link href="/stories/seller-preflight" className="text-deep hover:underline">Previous: the seller preflights the request</Link>{" "}
        · <Link href="/stories" className="text-deep hover:underline">All six stories</Link> ·{" "}
        <Link href="/stories/sub-mandate" className="text-deep hover:underline">Next: an agent hires a second agent</Link>
      </p>
    </main>
  );
}
