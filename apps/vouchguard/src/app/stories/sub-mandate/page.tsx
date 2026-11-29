import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "An agent hires a second agent",
  description:
    "Story 4 of 6: a sub-mandate chain — narrower authority below a parent, and the subset rule that has to hold.",
};

/**
 * Story 4 (#424) — the sub-mandate chain.
 *
 * An agent that hires another agent is the story nobody else in this market tells, and it is nearly free once the
 * mandate state machine exists. The rule is simple to state and hard to fake: a child may only be narrower than its
 * parent. The mandate object has no parent field yet, so the page shows the rule rather than a feature.
 */
export default function SubMandateStory() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">Story 4 of 6</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-ink">An agent hires a second agent</h1>
        <Badge variant="unknown">not built</Badge>
      </div>
      <p className="mt-3 text-sm text-ink/60">Actor: an agent delegating part of its own authority.</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-ink/80">
        <h2 className="text-lg font-semibold text-ink">The story</h2>
        <p>
          The first agent has $20 to spend and needs a specialist for part of the job. It grants the specialist a
          mandate with a $5 cap for one seller, expiring an hour before its own authority ends. The parent&apos;s
          ceiling still holds: the child can spend less, on fewer payees, for less time — never more.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the product allows</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>A signed scope with a per-payment cap, a window ceiling, a window length and an optional payee list.</li>
          <li>An expiry the verifier checks against its own clock.</li>
          <li>Each mandate is independently signed and independently revocable, so a child can be stopped without the parent.</li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">What the rule blocks</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>A widening child.</strong> There is no parent serial in the mandate object, so nothing can refuse a
            child whose cap is higher, whose expiry is later, or whose payee list is larger than its parent&apos;s.
          </li>
          <li>
            <strong>Double counting.</strong> Even a narrower child&apos;s spend does not count against the parent&apos;s
            window, so a parent could issue ten children and spend ten times its own ceiling through them.
          </li>
          <li>
            <strong>Unbounded depth.</strong> Nothing says how many levels a chain may have, or that a child cannot
            issue a grandchild after it has expired.
          </li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-ink">Real or self-imposed?</h2>
        <p>
          Real. This needs two things the object does not have: a parent reference the verifier can walk, and spend that
          rolls up to the parent&apos;s window. The rule itself is not controversial — a delegated authority cannot be
          larger than the authority that delegated it — which is exactly why a page is not enough.
        </p>
      </section>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">Status: not built</CardTitle>
          <CardDescription>The mandate has no parent serial and the evaluator keeps no parent spend, so a widening child is legal.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm leading-relaxed text-ink/80">
          <p>
            What this page does not claim: that signing two mandates in a row creates a chain. A chain is a
            relationship the verifier can prove, and today there is no field, no walk and no roll-up.
          </p>
        </CardContent>
      </Card>

      <p className="mt-8 text-sm text-ink/60">
        <Link href="/stories/single-use" className="text-deep hover:underline">Previous: this agent may pay this seller once</Link>{" "}
        · <Link href="/stories" className="text-deep hover:underline">All six stories</Link> ·{" "}
        <Link href="/stories/revoke" className="text-deep hover:underline">Next: revoke the whole pass, or one agent</Link>
      </p>
    </main>
  );
}
