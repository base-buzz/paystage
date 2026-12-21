import type { Metadata } from "next";
import "../landing.css";
import { SolanaFirstEvmCohortPanel } from "@/components/SolanaFirstEvmCohortPanel";
import {
  EMPTY_MESSAGE,
  loadWalletView,
  type WalletCategories,
  type WalletView,
} from "@/lib/payee-category-view";

export const dynamic = "force-dynamic";

/**
 * `/wallets` — the minimal page for #310.
 *
 * It renders the hosted API's observation rows and labels, with the source and the date that source was
 * read beside every one. It has no score, no "trust" badge and no inferred reputation, because those are
 * exactly what the item forbids.
 *
 * `robots: noindex` while collecting is still a follow-up: an empty observation page should not be the
 * version a search engine files. Remove this only when there is a collector writing rows.
 */
export const metadata: Metadata = {
  title: "Payee categories",
  description:
    "What named sources observed about an EVM, Solana or Stellar payee, with the source and the date each observation was read.",
  robots: { index: false, follow: false },
};

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function Value({ value }: { value: unknown }) {
  return <code>{formatValue(value)}</code>;
}

const WALLET_STYLES = `
  .wallets-freshness {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin: 0 0 24px;
  }
  .wallets-freshness > div {
    border: 1px solid color-mix(in oklab, currentColor 16%, transparent);
    border-radius: 10px;
    padding: 12px 14px;
    min-width: 0;
  }
  .wallets-freshness dt {
    font-size: 12px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    opacity: 0.7;
    margin-bottom: 4px;
  }
  .wallets-freshness dd {
    margin: 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13.5px;
    overflow-wrap: anywhere;
  }
  .wallets-table {
    width: 100%;
    border-collapse: collapse;
  }
  .wallets-table th,
  .wallets-table td {
    text-align: left;
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  .wallets-table td code {
    overflow-wrap: anywhere;
  }
  @media (max-width: 640px) {
    .wallets-freshness {
      grid-template-columns: minmax(0, 1fr);
    }
    .wallets-table,
    .wallets-table tbody,
    .wallets-table tr,
    .wallets-table td {
      display: block;
      width: 100%;
    }
    .wallets-table thead {
      display: none;
    }
    .wallets-table tr {
      padding: 10px 0;
      border-bottom: 1px solid color-mix(in oklab, currentColor 12%, transparent);
    }
    .wallets-table td {
      border: 0;
      padding: 2px 0;
    }
    .wallets-table td::before {
      content: attr(data-label) ": ";
      font-weight: 600;
      opacity: 0.7;
    }
  }
`;

function Categories({ categories }: { categories: WalletCategories }) {
  return (
    <>
      <style>{WALLET_STYLES}</style>
      <p className="lp-lead">
        {categories.observations.length} observation{categories.observations.length === 1 ? "" : "s"} for{" "}
        <code style={{ overflowWrap: "anywhere", fontSize: "clamp(9.5px, 3vw, 14.4px)" }}>{categories.address}</code>. Every label below names the source and
        the date that source was read. There is no score and no combined verdict: a missing field means no source
        recorded it, not a default value.
      </p>

      <section aria-label="Observation freshness">
        <dl className="wallets-freshness">
          <div>
            <dt>Store-wide last collected</dt>
            <dd>
              <time dateTime={categories.last_collected_at ?? undefined}>
                {categories.last_collected_at ?? "not recorded"}
              </time>
            </dd>
          </div>
          <div>
            <dt>This address newest observation</dt>
            <dd>
              <time dateTime={categories.newest_observed_at ?? undefined}>
                {categories.newest_observed_at ?? "not recorded"}
              </time>
            </dd>
          </div>
        </dl>
      </section>

      <h2>Labels</h2>
      <table className="wallets-table">
        <thead>
          <tr>
            <th>Field</th>
            <th>Value</th>
            <th>Source</th>
            <th>Read at</th>
          </tr>
        </thead>
        <tbody>
          {categories.labels.map((label, index) => (
            <tr key={`${label.field}-${formatValue(label.value)}-${index}`}>
              <td data-label="Field">
                <code>{label.field}</code>
              </td>
              <td data-label="Value">
                <Value value={label.value} />
              </td>
              <td data-label="Source">
                {label.provenance.map((entry) => (
                  <div key={`${entry.source}-${entry.observed_at}`}>
                    <code>{entry.source}</code>
                  </div>
                ))}
              </td>
              <td data-label="Read at">
                {label.provenance.map((entry) => (
                  <div key={`${entry.source}-${entry.observed_at}-at`}>{entry.observed_at}</div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {categories.disagreements.length > 0 ? (
        <>
          <h2>Disagreements</h2>
          <p>
            These fields were claimed differently by more than one source. Both claims are kept. Nothing below picks a
            winner.
          </p>
          <table className="wallets-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
                <th>Source</th>
                <th>Read at</th>
              </tr>
            </thead>
            <tbody>
              {categories.disagreements.flatMap((disagreement) =>
                disagreement.values.map((entry, index) => (
                  <tr key={`${disagreement.field}-${entry.source}-${entry.observed_at}-${index}`}>
                    <td data-label="Field">
                      <code>{disagreement.field}</code>
                    </td>
                    <td data-label="Value">
                      <Value value={entry.value} />
                    </td>
                    <td data-label="Source">
                      <code>{entry.source}</code>
                    </td>
                    <td data-label="Read at">{entry.observed_at}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </>
      ) : null}

      <h2>Observations</h2>
      <table className="wallets-table">
        <thead>
          <tr>
            <th>Source</th>
            <th>Read at</th>
            <th>Field</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          {categories.observations.map((observation, index) => (
            <tr key={`${observation.source}-${observation.observed_at}-${observation.field}-${index}`}>
              <td data-label="Source">
                <code>{observation.source}</code>
              </td>
              <td data-label="Read at">{observation.observed_at}</td>
              <td data-label="Field">
                <code>{observation.field}</code>
              </td>
              <td data-label="Value">
                <Value value={observation.value} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function AddressForm({ address }: { address: string }) {
  return (
    <form method="get" action="/wallets" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "16px 0" }}>
      <label htmlFor="address" style={{ flexBasis: "100%" }}>
        Payee address (EVM, Solana or Stellar)
      </label>
      <input
        id="address"
        name="address"
        defaultValue={address}
        placeholder="0x…"
        autoComplete="off"
        spellCheck={false}
        style={{
          flex: "1 1 18rem",
          minWidth: 0,
          maxWidth: "100%",
          boxSizing: "border-box",
          fontFamily: "monospace",
          fontSize: "clamp(11.5px, 3.1vw, 14px)",
          padding: "8px 10px",
        }}
      />
      <button type="submit" style={{ padding: "8px 14px", flex: "0 0 auto" }}>
        Read observations
      </button>
    </form>
  );
}

export default async function WalletsPage({
  searchParams,
}: {
  searchParams: Promise<{ address?: string | string[] }>;
}) {
  const params = await searchParams;
  const raw = typeof params.address === "string" ? params.address : "";
  const address = raw.trim();

  let view: WalletView;
  if (address === "") view = { kind: "idle" };
  else view = await loadWalletView(address);

  return (
    <main className="lp-wrap lp-prose">
      <h1>Payee categories</h1>
      <SolanaFirstEvmCohortPanel />
      <AddressForm address={address} />

      {view.kind === "idle" ? (
        <p className="lp-lead">
          Enter an EVM address to read the observations recorded for it. This page reads stored observations; it does not
          collect them itself.
        </p>
      ) : null}

      {view.kind === "empty" ? <p>{EMPTY_MESSAGE}</p> : null}

      {view.kind === "unavailable" ? (
        <p>
          <strong>Could not read this address:</strong> {view.reason}. This is not the same as an address with no
          observations.
        </p>
      ) : null}

      {view.kind === "ready" ? <Categories categories={view.categories} /> : null}
    </main>
  );
}
