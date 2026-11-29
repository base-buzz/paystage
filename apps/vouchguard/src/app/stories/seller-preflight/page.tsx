import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "The seller preflights the request",
  description:
    "Story 2 of 6: a seller checks an agent's serial before serving, with one public read and no onboarding.",
};

/**
 * Story 2 (#424) — seller preflight via X-Vouch-Serial.
 *
 * The list put this second because it is what turns Vouch from a buyer ornament into something a seller wants: a
 * server can refuse before it spends work. The public read is live; the header that would carry the serial on an
 * ordinary paid request is not, and this page says so.
 */
export default function SellerPreflightStory() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">Story 2 of 6</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-ink">The seller preflights the request</h1>
        <Badge variant="unknown">not built</Badge>
      </div>
      <p className="mt-3 text-sm text-ink/60">Actor: a seller&apos;s server, before it serves a paid resource.</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">The story</h2>
        <p>
          The agent&apos;s request arrives at a seller that has never integrated with Vouch. The request carries a
          serial — proposed as <code className="rounded bg-ink/5 px-1.5 py-0.5">X-Vouch-Serial</code> — and the seller
          does one public read before serving. If the answer is not active, the seller refuses and spends nothing. No
          account, no API key, no sales call.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the product allows</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>The mandate read is public, read-only and needs no credential.</li>
          <li>The answer is a stable JSON object a server can branch on: status and <code className="rounded bg-ink/5 px-1.5 py-0.5">verdict_for_seller</code>.</li>
          <li>A seller that does not understand the answer can fall back to refusing, which fails closed.</li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the rule blocks</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>No seller account.</strong> The preflight cannot be a dashboard query with a session, because the
            rule we keep has no session to query with.
          </li>
          <li>
            <strong>No header in the request path yet.</strong> The serial currently arrives in the pass and the
            payment payload; <code className="rounded bg-ink/5 px-1.5 py-0.5">X-Vouch-Serial</code> is a proposal, not
            a field the engine reads from an arbitrary paid request.
          </li>
          <li>
            <strong>No cached preflight.</strong> A seller that caches &ldquo;active&rdquo; for its own latency budget
            is choosing a stale answer; the endpoint&apos;s no-store header is the only cache rule we control.
          </li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">Real or self-imposed?</h2>
        <p>
          Mixed. The no-account rule is self-imposed and worth keeping: a seller should not have to onboard before
          checking a serial. The missing header is real and mundane — it is not built, so today the seller must read
          the serial out of the payment payload instead. That is a smaller integration, not a different rule.
        </p>
      </section>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">Status: not built</CardTitle>
          <CardDescription>The public read is live; the X-Vouch-Serial header a seller could preflight from is not in the request path yet.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm leading-relaxed text-ink/80">
          <p>
            What this page does not claim: that a seller can install one header and be protected. A preflight is
            advisory to the seller&apos;s own decision, and the seller still has to decide what to do when the engine is
            unreachable. Refusing is the only answer that fails closed.
          </p>
        </CardContent>
      </Card>

      <p className="mt-8 text-sm text-ink/60">
        <Link href="/stories/counterparty-scan" className="text-deep hover:underline">Previous: a stranger scans the pass</Link>{" "}
        · <Link href="/stories" className="text-deep hover:underline">All six stories</Link> ·{" "}
        <Link href="/stories/single-use" className="text-deep hover:underline">Next: this agent may pay this seller once</Link>
      </p>
    </main>
  );
}
