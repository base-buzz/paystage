import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Revoke the whole pass, or one agent",
  description:
    "Story 5 of 6: revocation is a signed statement per serial — one agent can be stopped while its sibling keeps spending.",
};

/**
 * Story 5 (#424) — revoke whole or per agent.
 *
 * The pass advertises revocation, so the story only counts if the mechanism exists: a signed statement that names one
 * serial, is verified against the stored record, and is visible on the next scan. The hosted mandate revoke route is
 * live, and a VouchGuard pass owner can now revoke a stored pass from its own dashboard page (#1306); the hosted
 * mandate route still requires an operator token. The page separates the two.
 */
export default function RevokeStory() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">Story 5 of 6</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Revoke the whole pass, or one agent</h1>
        <Badge variant="active">live</Badge>
      </div>
      <p className="mt-3 text-sm text-ink/60">Actor: a principal who has changed their mind.</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">The story</h2>
        <p>
          A principal has two agents spending under two passes. One agent goes wrong. The principal revokes that serial,
          and the sibling keeps working. The next scan of the revoked pass says <strong>revoked</strong> — not expired,
          not unknown, not still active because a CDN remembered yesterday.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the product allows</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <code className="rounded bg-ink/5 px-1.5 py-0.5">POST /v1/mandate/&lt;serial&gt;/revoke</code> takes one
            signed revocation statement and verifies it against the stored envelope.
          </li>
          <li>Revocation is per serial, and a serial belongs to one agent — so per-agent revocation is the same rule, not a second feature.</li>
          <li>The public read answers <code className="rounded bg-ink/5 px-1.5 py-0.5">revoked</code> immediately, with no cache.</li>
          <li>A revocation outranks expiry: a pass revoked today still reads revoked after it would have expired.</li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the rule blocks</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>A second timestamp.</strong> A repeated revoke is answered with the first revocation&apos;s time and
            no write; two revocations must not produce two stories.
          </li>
          <li>
            <strong>A statement for another serial.</strong> The path names the record; a body naming a different serial
            is refused rather than ignored, so a copy-paste error cannot revoke the wrong pass.
          </li>
          <li>
            <strong>Unset authority.</strong> The route refuses everyone when no revoke token is configured, rather than
            defaulting open. That is a real limit on who can revoke today.
          </li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">Real or self-imposed?</h2>
        <p>
          Mixed. Revocation as a signed statement is real and shipped: the mechanism exists and the next scan sees it.
          A VouchGuard pass owner can now press Revoke on the pass&apos;s dashboard page — the signed statement sets
          <code className="rounded bg-ink/5 px-1.5 py-0.5">revoked_at</code>, the next download is voided, and the Wallet
          update tag moves. The hosted mandate route still needs an operator token, so a hosted-mandate principal
          cannot yet revoke from their phone. The pass&apos;s back says revocation is instant server-side; that sentence
          is true, and for a stored VouchGuard pass it is now self-serve.
        </p>
      </section>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">Status: live, self-serve for stored passes</CardTitle>
          <CardDescription>The signed revoke route is live per serial and a pass owner can revoke a stored VouchGuard pass from its dashboard; the hosted mandate route still needs an operator token.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm leading-relaxed text-ink/80">
          <p>
            What this page does not claim: that a hosted-mandate principal can revoke from the phone without an
            operator token. They cannot yet. For a VouchGuard-issued pass the dashboard button is real — it signs the
            statement for that serial and owner, writes the revoke time, makes the next download a voided card and
            moves the Wallet update tag.
          </p>
        </CardContent>
      </Card>

      <p className="mt-8 text-sm text-ink/60">
        <Link href="/stories/sub-mandate" className="text-deep hover:underline">Previous: an agent hires a second agent</Link>{" "}
        · <Link href="/stories" className="text-deep hover:underline">All six stories</Link> ·{" "}
        <Link href="/stories/point-in-time" className="text-deep hover:underline">Next: was this valid at 14:02 on 3 February?</Link>
      </p>
    </main>
  );
}
