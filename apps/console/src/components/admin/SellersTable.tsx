"use client";

/**
 * The sellers table on `/sellers`, rendered by the shared `AdminTable`.
 *
 * The page used to hand-write a `<table>` with inline padding and border styles — one of the five
 * conventions the guide replaced. Behaviour is unchanged: every row is a real catalogue host, a
 * missing demand or income figure reads `unknown` (never zero), the score is the only editable field
 * and posts back through the same session gate, and `data-prospect` stays on the row for the tests.
 */
import { AdminTable, type Col } from "@/components/admin/AdminTable";
import type { ProspectRow } from "@/lib/sift-prospects";
import { transfersIndexCount } from "@/lib/transfers-index";

function number(value: number | null, unit = ""): string {
  if (value === null) return "unknown";
  return `${value.toLocaleString("en-US")}${unit}`;
}

function price(value: number | null): string {
  if (value === null) return "unknown";
  return `$${value.toFixed(value < 0.01 ? 4 : 3)}`;
}

function demand(row: ProspectRow): string {
  if (!row.demand) return "unknown";
  return `${row.demand.payments.toLocaleString("en-US")} payments · $${row.demand.valueUsd.toFixed(2)} · x402scan ${row.demand.capturedOn}`;
}

function settlements(row: ProspectRow): string {
  if (!row.listing) return "not in the market snapshot";
  return `${transfersIndexCount(row.listing.transfers7d)} · ${number(row.listing.payers7d)} payers · ${row.listing.income7dUsd === null ? "income unknown" : `$${row.listing.income7dUsd.toFixed(2)}`}`;
}

function scoreCell(row: ProspectRow, max: number): string {
  if (row.score === null) return "unscored";
  return `${row.score} / ${max}`;
}

function columns(scoreMin: number, scoreMax: number): Col<ProspectRow>[] {
  return [
  {
    key: "host",
    header: "Host",
    render: (row) => (
      <>
        <strong>{row.name}</strong>
        <div className="admin-cell-sub">
          {row.host} · {row.routes} route{row.routes === 1 ? "" : "s"}
        </div>
      </>
    ),
  },
  {
    key: "category",
    header: "Category",
    render: (row) => (
      <>
        {row.category}
        {row.categories.length > 1 ? <div className="admin-cell-sub">{row.categories.join(", ")}</div> : null}
      </>
    ),
  },
  {
    key: "price",
    header: "Price",
    align: "right",
    mono: true,
    title: (row) => (row.minPriceUsd === null ? "the catalogue has no advertised price for this host" : undefined),
    render: (row) => price(row.minPriceUsd),
  },
  {
    key: "demand",
    header: "x402scan demand",
    title: (row) => (row.demand ? undefined : "x402scan did not attribute a demand row to this host"),
    render: (row) => demand(row),
  },
  {
    key: "settlements",
    header: "Observatory 7d",
    title: (row) => (row.listing ? undefined : "this host is not in the committed market snapshot"),
    render: (row) => settlements(row),
  },
  {
    key: "score",
    header: "Score",
    render: (row) => {
      const id = `score-${row.host.replace(/[^a-z0-9]+/gi, "-")}`;
      return (
        <>
          <div>{scoreCell(row, scoreMax)}</div>
          <form
            action={`/api/prospects/${encodeURIComponent(row.host)}/score`}
            method="post"
            style={{ display: "flex", gap: 4, marginTop: 4 }}
          >
            <label className="visually-hidden" htmlFor={id}>
              Score for {row.host}
            </label>
            <select
              id={id}
              name="score"
              defaultValue={row.score === null ? "" : String(row.score)}
              aria-label={`Score for ${row.host}`}
            >
              <option value="">unscored</option>
              {Array.from({ length: scoreMax - scoreMin + 1 }, (_, index) => scoreMin + index).map((value) => (
                <option key={value} value={String(value)}>
                  {value}
                </option>
              ))}
            </select>
            <button type="submit">Save</button>
          </form>
          {row.scoreUpdatedAt ? <div className="admin-cell-sub">set {row.scoreUpdatedAt.slice(0, 10)}</div> : null}
        </>
      );
    },
  },
  {
    key: "verified",
    header: "Verified",
    render: (row) => (
      <>
        {row.lastVerifiedOn}
        <div className="admin-cell-sub">{row.verifiedSource}</div>
      </>
    ),
  },
  ];
}

export function SellersTable({
  rows,
  scoreMin,
  scoreMax,
  sourceLabel,
}: {
  rows: ProspectRow[];
  scoreMin: number;
  scoreMax: number;
  sourceLabel: string;
}) {
  return (
    <AdminTable
      rows={rows}
      columns={columns(scoreMin, scoreMax)}
      rowKey={(row) => row.host}
      rowAttrs={(row) => ({ "data-prospect": row.host })}
      caption="Prospects from the checked-seller catalogue with market demand and operator score"
      source={sourceLabel}
      emptyReason="the committed catalogue is empty — regenerate the catalogue snapshot before reading an empty list as no prospects"
    />
  );
}
