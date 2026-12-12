import type { Metadata } from "next";

import "../../landing.css";
import { ProspectsTable } from "@/components/admin/ProspectsTable";
import { categoryCounts, countProspects } from "@/lib/prospects-query";

/**
 * Prospects — the 106 researched targets.
 *
 * The header is two lines and the table starts immediately: the page is a tool, not a brochure. Search, filters and sorting live in the
 * client table, which fetches already-filtered rows from `/api/prospects`, and every filter and sort writes the URL so a view can be shared.
 */
export const metadata: Metadata = {
  title: "Prospects",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function ProspectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const [total, categories] = await Promise.all([countProspects(), categoryCounts()]);
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const many = (value: string | string[] | undefined) => (Array.isArray(value) ? value.join(",") : value) ?? "";

  return (
    <main>
      <h1 className="admin-title">
        Prospects <span className="admin-title-note">{total} sources, no API</span>
      </h1>
      <p className="admin-lead">
        Public sources worth reaching — targets, not customers.
      </p>
      {/*
        The dollar column is deliberately absent. The only formula the data supports is category × a shared price, which produces three
        distinct values across 46 rows and ties every Texas property-tax row with every California registry row — a category sort with a
        dollar sign. An empty column that says why is worth more than a full column that ties.
      */}
      <p className="admin-meta">
        Potential revenue is not estimated yet: it needs a buyer count per prospect, which arrives with the demand log (#696). Nothing here
        guesses one.
      </p>
      <ProspectsTable
        initialQuery={one(params.q)}
        initialCategory={many(params.category)}
        initialVerdict={many(params.verdict)}
        initialEase={many(params.ease)}
        initialMinPayers={Number(one(params.minPayers)) || 0}
        initialSort={one(params.sort) || null}
        initialDir={one(params.dir) || null}
        categories={categories.map((entry) => entry.category)}
      />
    </main>
  );
}
