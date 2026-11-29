import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "A stranger scans the pass",
  description:
    "Story 1 of 6: a seller who has never heard of us checks an agent's pass before serving — and unknown is a complete answer.",
};

/**
 * Story 1 (#424) — the counterparty scan.
 *
 * This is the story the whole product rests on: the person checking authority is not the person who issued it, and
 * they must be able to do it without an account and without trusting the agent in front of them. The page is written
 * against the live endpoint, not a drawing.
 */
export default function CounterpartyScanStory() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">Story 1 of 6</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-ink">A stranger scans the pass</h1>
        <Badge variant="active">live</Badge>
      </div>
      <p className="mt-3 text-sm text-ink/60">Actor: a seller who has never heard of us.</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">The story</h2>
        <p>
          An agent asks a seller for a paid resource. The seller has never seen this agent, this principal or this
          product. Before doing any work, the seller opens the serial printed under the QR and gets one answer: active,
          revoked, expired or unknown. Nothing about the agent&apos;s word is used.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the product allows</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>The pass carries the serial, the per-payment cap, the window, the expiry and the principal label.</li>
          <li>
            <code className="rounded bg-ink/5 px-1.5 py-0.5">GET /v1/mandate/&lt;serial&gt;</code> answers with the
            status, the scope and a <code className="rounded bg-ink/5 px-1.5 py-0.5">verdict_for_seller</code>.
          </li>
          <li>The same answer is reachable from a phone at <code className="rounded bg-ink/5 px-1.5 py-0.5">/m/&lt;serial&gt;</code>.</li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the rule blocks</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>No cache.</strong> The answer is sent <code className="rounded bg-ink/5 px-1.5 py-0.5">no-store</code>,
            because a cached &ldquo;active&rdquo; would outlive the revocation that makes it wrong.
          </li>
          <li>
            <strong>No 404 for an unknown serial.</strong> It is HTTP 200 with status <code className="rounded bg-ink/5 px-1.5 py-0.5">unknown</code>,
            because a scanner must always get an answer and a 404 cannot be told apart from a typo or a CDN miss.
          </li>
          <li>
            <strong>No account and no scan telemetry.</strong> The URL is the pass&apos;s public identifier, and a
            verification surface must not become a tracking surface.
          </li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">Real or self-imposed?</h2>
        <p>
          Self-imposed, almost entirely. The only real requirement is a network request to the engine. The block on
          accounts is our choice, kept because the seller in this story should not have to sign up to check a serial —
          and because an agent cannot fill in a signup form. The cost is that there is no seller dashboard, no history
          of who scanned what, and no way to ask &ldquo;which of my passes were checked today?&rdquo;. We accept that
          cost in this story.
        </p>
      </section>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">Status: live</CardTitle>
          <CardDescription>The endpoint and the page are live; the only real requirement is a network request, not a login.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm leading-relaxed text-ink/80">
          <p>
            What this page does not claim: it is not a fraud check. An active answer says the authority exists and has
            not been revoked; it says nothing about whether the seller will deliver, and it does not prove the agent
            in front of you holds the pass it is showing.
          </p>
        </CardContent>
      </Card>

      <p className="mt-8 text-sm text-ink/60">
        <Link href="/stories" className="text-deep hover:underline">All six stories</Link> ·{" "}
        <Link href="/stories/seller-preflight" className="text-deep hover:underline">Next: the seller preflights the request</Link>
      </p>
    </main>
  );
}
