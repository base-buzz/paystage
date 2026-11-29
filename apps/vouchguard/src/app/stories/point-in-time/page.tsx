import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Was this valid at 14:02 on 3 February?",
  description:
    "Story 6 of 6: point-in-time verification — what makes a pass evidence rather than a status light, and the history it still needs.",
};

/**
 * Story 6 (#424) — point-in-time verification.
 *
 * This is the story that separates a status light from evidence. A receipt names a payment and a time; an auditor
 * asks what the authority said at that moment. The present-tense answer is live and carries as_of, but no transitions
 * are stored, so the past cannot be reconstructed. The page states the rule and the gap.
 */
export default function PointInTimeStory() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">Story 6 of 6</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Was this valid at 14:02 on 3 February?</h1>
        <Badge variant="unknown">not built</Badge>
      </div>
      <p className="mt-3 text-sm text-ink/60">Actor: an auditor reading a receipt after the fact.</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">The story</h2>
        <p>
          An auditor has a receipt for a payment made on 3 February at 14:02. The pass was revoked later that week. The
          auditor&apos;s question is not &ldquo;what does the pass say now?&rdquo; — it is &ldquo;what did it say at
          14:02, when the money moved?&rdquo; A present-tense status cannot answer that, and neither can a screenshot.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the product allows</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Every answer carries <code className="rounded bg-ink/5 px-1.5 py-0.5">as_of</code>, so a reader can see when it was computed.</li>
          <li>A revocation statement carries <code className="rounded bg-ink/5 px-1.5 py-0.5">revoked_at</code>, a signed instant, not a log line.</li>
          <li>The mandate carries <code className="rounded bg-ink/5 px-1.5 py-0.5">issued_at</code> and <code className="rounded bg-ink/5 px-1.5 py-0.5">expires_at</code>.</li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the rule blocks</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Reading today&apos;s status backwards.</strong> A revoked pass was active at 14:02; answering
            &ldquo;revoked&rdquo; for a past instant is as wrong as answering &ldquo;active&rdquo; for today.
          </li>
          <li>
            <strong>Reconstructing from the current row.</strong> The store keeps the latest state, not the transitions,
            so it cannot say whether a revocation happened before or after the payment in question.
          </li>
          <li>
            <strong>Guessing when history is missing.</strong> With no transition to read, the honest answer is
            &ldquo;unknown for that instant&rdquo;. A reconstructed timeline that invents an ordering is worse than no
            answer.
          </li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">Real or self-imposed?</h2>
        <p>
          Real. This needs stored, signed transitions — issue, revoke, expire — and a query that filters them at a
          timestamp. It is the difference between a verification product and a status page, which is why it is worth
          building and why a page cannot substitute for it.
        </p>
      </section>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">Status: not built</CardTitle>
          <CardDescription>Every answer carries as_of for the present, but no history is stored, so a past state cannot be reconstructed.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm leading-relaxed text-ink/80">
          <p>
            What this page does not claim: that a signed receipt plus a current status is an audit trail. The receipt
            can prove what was agreed; only stored transitions can prove what the authority was at the instant the
            payment settled.
          </p>
        </CardContent>
      </Card>

      <p className="mt-8 text-sm text-ink/60">
        <Link href="/stories/revoke" className="text-deep hover:underline">Previous: revoke the whole pass, or one agent</Link>{" "}
        · <Link href="/stories" className="text-deep hover:underline">All six stories</Link> ·{" "}
        <Link href="/brand" className="text-deep hover:underline">The mark and the kit</Link>
      </p>
    </main>
  );
}
