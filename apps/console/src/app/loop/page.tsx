import type { Metadata } from "next";
import Link from "next/link";
import "../landing.css";
import "./loop.css";

import { LoopSeriesPanel } from "@/components/LoopSeriesPanel";
import { LOOP_SERIES } from "@/lib/loop-series";

/**
 * `/loop` — the weekly loop series (#1202).
 *
 * Reliability and throughput are different claims: a week can close rows on every day while the count stays
 * flat, or close a burst on two days and be dark on the other five. This page prints both beside the queue
 * and the merge count for every week, and states whether throughput doubled and by how much. It never types
 * a figure: every number is read from `loop-series.generated.json`, derived by `scripts/gen-loop-series.mjs`
 * and guarded by `scripts/check-loop-series.mjs` (which fails when a week has no entry).
 */
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "The loop, week by week — reliability beside throughput",
  description:
    "A weekly series of the loop's days-with-a-closure (reliability) and closures/day (throughput) beside open and available rows and the merge count, stating whether throughput doubled and by how much.",
  alternates: { canonical: "https://paystage.xyz/loop" },
  robots: { index: true, follow: true },
};

export default function LoopPage() {
  return (
    <main className="lp lp-shell loop-series-page">
      <div className="lp-wrap">
        <nav className="loop-series-back" aria-label="Breadcrumb">
          <Link href="/lab">← Lab</Link>
        </nav>
        <LoopSeriesPanel record={LOOP_SERIES} />
      </div>
    </main>
  );
}
