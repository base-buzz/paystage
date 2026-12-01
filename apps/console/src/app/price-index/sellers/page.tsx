import type { Metadata } from "next";
import Link from "next/link";

import { AttributionTable } from "@/components/AttributionTable";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Per-seller attribution — who the index counts",
  description: "Every payee the x402 index attributes transfers to, with the count, the USDC and the latest settlement, computed from the published CSV.",
};

/**
 * The per-seller half of the auditable index (#653).
 *
 * The index publishes one aggregate number; this page shows **whose transfers that number is made of**, and it is computed from the same CSV a reader can download —
 * so the page and the file cannot disagree without the disagreement being visible.
 */
export default function AttributionPage() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight text-ink">Per-seller attribution</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        The index publishes one number. This is who it is made of: every payee with a counted transfer in the window, from the same file the number is derived from.
      </p>
      <AttributionTable />
      <p className="mt-10 text-sm text-ink/60">
        <Link href="/price-index" className="text-deep hover:underline">
          ← the index
        </Link>{" "}
        ·{" "}
        <a href="/api/index-transfers" className="text-deep hover:underline">
          the raw CSV
        </a>
      </p>
    </main>
  );
}
