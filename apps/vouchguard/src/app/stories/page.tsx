import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NO_ACCOUNT_RULE, VOUCH_STORIES, storyHref } from "@/lib/vouch-stories";

export const metadata: Metadata = {
  title: "Six stories, one rule",
  description:
    "The six Vouch user stories we chose to build from twenty-four, each with the rule it exercises — and the one rule we keep: no account layer.",
};

/**
 * `/stories` (#424) — the index of the six surviving stories.
 *
 * The list this came from was 24 stories across six actors. The useful part was not the count; it was the third
 * column, "is the block real or self-imposed?". These six are the ones that list put in build order, and each page
 * says which of the two its rule is.
 *
 * The index is also a honesty device: a story that is still a sketch says `not built` here and on its own page. A
 * storybook that only shows finished things cannot tell a reader where the product actually stops.
 */
export default function StoriesPage() {
  return (
    <main className="mx-auto max-w-5xl px-5 py-16">
      <Badge variant="secondary">Six stories from twenty-four</Badge>
      <h1 className="mt-4 text-4xl font-bold tracking-tight text-ink">What a spending limit is actually for</h1>
      <p className="mt-4 max-w-3xl text-lg leading-relaxed text-ink/80">
        Each story is about authority, not features: what the product allows, what a rule blocks, and whether that block
        is real or one we chose. Two are live at the engine today. Four are still sketches, and their pages say so rather
        than describing a mechanism that does not exist.
      </p>

      <Card className="mt-8 border-gold/40 bg-gold/10">
        <CardHeader>
          <CardTitle className="text-base">The one rule we keep</CardTitle>
          <CardDescription>Decided when the list was cut; the stories that need it wait.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm leading-relaxed text-ink/80">
          <p>{NO_ACCOUNT_RULE}</p>
          <p>
            A key-held, read-only index of mandates would unlock three enterprise stories with no custody. It would also
            make &ldquo;no account, no email&rdquo; conditional and create a new identity surface, so those stories stay
            off this list on purpose.
          </p>
        </CardContent>
      </Card>

      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        {VOUCH_STORIES.map((story) => (
          <Link key={story.slug} href={storyHref(story)} className="group block">
            <Card className="h-full transition-colors group-hover:border-ink/25">
              <CardHeader>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold tabular-nums text-ink/50">
                    Story {String(story.n).padStart(2, "0")}
                  </span>
                  <Badge variant={story.status === "live" ? "active" : "unknown"}>{story.status}</Badge>
                </div>
                <CardTitle className="text-lg">{story.title}</CardTitle>
                <CardDescription>{story.premise}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm text-ink/75">
                <p>
                  <span className="font-medium text-ink">Actor:</span> {story.actor}.
                </p>
                <p>
                  <span className="font-medium text-ink">The rule:</span> {story.rule}
                </p>
                <p className="inline-flex items-center gap-1 pt-1 font-medium text-deep">
                  Read the story <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <p className="mt-10 text-sm text-ink/60">
        The verification answer these stories check is the engine&apos;s, not this site&apos;s:{" "}
        <code className="rounded bg-ink/5 px-1.5 py-0.5">GET https://api.paystage.xyz/v1/mandate/&lt;serial&gt;</code>.
        Read <Link href="/privacy" className="text-deep hover:underline">what this instance holds</Link> or{" "}
        <Link href="/terms" className="text-deep hover:underline">what it is not</Link>.
      </p>
    </main>
  );
}
