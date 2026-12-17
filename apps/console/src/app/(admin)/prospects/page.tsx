import type { Metadata } from "next";

import "../../landing.css";
import { ProspectsTable } from "@/components/admin/ProspectsTable";
import { countProspects } from "@/lib/prospects-query";

/**
 * Prospects — the 106 researched targets.
 *
 * The header is two lines and the table starts immediately: the page is a tool, not a brochure. Search, filters and sorting live in the
 * client table (it scrolls, so a full page reload would lose the position), and every filter writes the URL so a view can be shared.
 * The URL filters (`category`, `product`, …) are read on the server and handed to the table as its initial state, so a link from
 * `/products` lands on the filtered table rather than flashing the whole 106 and wiping the query string.
 */
export const metadata: Metadata = {
  title: "Prospects",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function listParam(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).filter(Boolean);
}

function stringParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const total = await countProspects();
  const params = await searchParams;
  const minPayers = Number(stringParam(params.minPayers)) || 0;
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
        initialQuery={stringParam(params.q)}
        initialCategories={listParam(params.category)}
        initialProduct={stringParam(params.product)}
        initialVerdicts={listParam(params.verdict)}
        initialEases={listParam(params.ease)}
        initialMinPayers={minPayers}
      />
    </main>
  );
}
