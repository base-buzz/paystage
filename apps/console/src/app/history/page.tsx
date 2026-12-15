import type { Metadata } from "next";
import projection from "@/lib/socrata-history.generated.json";
import { PRODUCT_CLASSES, PRODUCT_NAME, PRODUCT_RULE } from "@/lib/product-names";

/**
 * `/history` — #687: the Socrata snapshot series, rendered from the manifest projection.
 *
 * Every number and date on this page comes from `socrata-history.generated.json`, which the capture
 * script writes from `docs/state/socrata-snapshots.json`. Nothing here is typed by hand: the guard
 * (`scripts/check-socrata-snapshots.mjs`) fails if this file stops reading the projection or if a
 * literal date appears in the source.
 *
 * The copy is load-bearing. "The current row is free; the history is ours" is the row's premise,
 * and "a change is what the history shows, not an accuracy claim" is the only honest way to publish
 * a diff over somebody else's table.
 */
export const metadata: Metadata = {
  title: "Socrata history",
  description:
    "A dated, hashed weekly capture of public Socrata datasets: what the row said, what changed, and which capture a record came from.",
};

function shortHash(hash: string | null) {
  return hash ? `${hash.slice(0, 18)}…` : "—";
}

export default function HistoryPage() {
  return (
    <main className="mx-auto max-w-5xl px-5 py-16">
      <h1 className="text-4xl font-bold tracking-tight text-ink">Socrata history</h1>
      <p className="mt-4 max-w-3xl text-lg leading-relaxed text-ink/80">
        Open data portals serve today&apos;s table for free, with no key. What they served last week is the layer a licence
        cannot hand out, so it is the layer we capture: a dated snapshot of each dataset, its content hash, and a diff
        between consecutive captures.
      </p>

      <p className="mt-6 rounded-md border border-ink/10 bg-ink/[0.03] px-4 py-3 text-sm font-medium text-ink" data-history-window>
        {projection.copy.historyWindow}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-ink/60">{projection.copy.baseline}</p>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/70">{projection.copy.disclaimer}</p>

      <section className="mt-12">
        <h2 className="text-2xl font-bold tracking-tight text-ink">The captured set</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/70">
          {projection.datasets.length} datasets, one per Socrata portal. Each capture keeps the first {projection.cap} rows
          ordered by the dataset&apos;s own key field; the source&apos;s full row count is recorded beside it, so a fixture
          is never presented as the dataset.
        </p>
        <div className="mt-6 overflow-x-auto">
          <table className="history-table w-full min-w-[52rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-ink/15 text-xs uppercase tracking-wide text-ink/50">
                <th className="py-2 pr-4 font-medium">dataset</th>
                <th className="py-2 pr-4 font-medium">portal · 4x4</th>
                <th className="py-2 pr-4 font-medium">key</th>
                <th className="py-2 pr-4 font-medium">captured / source rows</th>
                <th className="py-2 pr-4 font-medium">captures</th>
                <th className="py-2 pr-4 font-medium">latest hash</th>
                <th className="py-2 font-medium">diff</th>
              </tr>
            </thead>
            <tbody>
              {projection.datasets.map((dataset) => (
                <tr key={dataset.slug} className="border-b border-ink/10 align-top">
                  <td data-label="Dataset" className="py-3 pr-4">
                    <span className="font-medium text-ink">{dataset.name}</span>
                    <span className="mt-1 block text-xs text-ink/50">{dataset.licence}</span>
                  </td>
                  <td data-label="Portal · 4x4" className="py-3 pr-4 text-xs text-ink/70">
                    <a className="text-deep hover:underline" href={`https://${dataset.domain}/resource/${dataset.resourceId}.json`}>
                      {dataset.domain}
                    </a>
                    <span className="mt-1 block font-mono text-[11px] text-ink/50">{dataset.resourceId}</span>
                  </td>
                  <td data-label="Key" className="py-3 pr-4 font-mono text-xs text-ink/60">{dataset.keyField}</td>
                  <td data-label="Captured / source rows" className="py-3 pr-4 text-xs text-ink/70">
                    {dataset.capturedRows.toLocaleString("en-US")} / {dataset.sourceRowCount?.toLocaleString("en-US") ?? "—"}
                  </td>
                  <td data-label="Captures" className="py-3 pr-4 text-xs text-ink/70">{dataset.captures}</td>
                  <td data-label="Latest hash" className="py-3 pr-4 font-mono text-xs text-ink/60">
                    <span title={dataset.latestHash ?? undefined}>{shortHash(dataset.latestHash)}</span>
                  </td>
                  <td data-label="Diff" className="py-3 text-xs text-ink/70">
                    {dataset.diff.status === "baseline" ? (
                      <span>baseline — empty until the next capture</span>
                    ) : (
                      <span>
                        +{dataset.diff.added} added · −{dataset.diff.removed} from the window · {dataset.diff.changed} changed
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-bold tracking-tight text-ink">Three lists, three names</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/70">
          {PRODUCT_RULE} The product is <strong>{PRODUCT_NAME}</strong>. Each list carries its own name and definition, and
          the manifest labels every captured dataset with the class it belongs to.
        </p>
        <dl className="mt-6 grid gap-4 sm:grid-cols-3">
          {PRODUCT_CLASSES.map((entry) => (
            <div key={entry.id} className="rounded-md border border-ink/10 bg-ink/[0.03] p-4">
              <dt className="text-sm font-semibold text-ink">
                {entry.name}
                {entry.soldAs ? <span className="font-normal text-ink/60"> (sold as {entry.soldAs})</span> : null}
              </dt>
              <dd className="mt-2 text-sm leading-relaxed text-ink/70">{entry.definition}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-bold tracking-tight text-ink">How a record resolves</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/70">
          A record shown here is not &quot;from the dataset&quot;. Given a dataset, a key and a date, the resolver returns
          the newest capture on or before that date, together with the snapshot id, the file and the hash of the rows it
          read. The same key can be resolved at an earlier date to see what it said then.
        </p>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink/70">
          The served endpoint applies the same rule. Every record it returns carries{" "}
          <code className="text-xs">snapshot_id</code> — the capture&apos;s date and sha256 in one id — so a disputed value
          resolves to a file with a hash and a date. A record that cannot name its snapshot is refused, not served.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-md border border-ink/10 bg-ink/[0.03] px-4 py-3 text-xs leading-relaxed text-ink">
          <code>{`GET /api/history/record?dataset=<slug>&key=<value>&date=<YYYY-MM-DD>

node bin/socrata-snapshot.mjs --resolve \\
  --dataset ramsey-unclaimed-money --key <payee_id> --date <YYYY-MM-DD>`}</code>
        </pre>
        <p className="mt-2 text-xs leading-relaxed text-ink/50">
          No network in this resolver and no key in the request: it reads the committed snapshots and re-hashes their rows.
          A hash mismatch is reported as a mismatch, not served as history.
        </p>
      </section>

      <p className="mt-12 text-xs leading-relaxed text-ink/50">
        Captured by <code>bin/socrata-snapshot.mjs</code>; the manifest and its rules are documented in{" "}
        <code>docs/plan/socrata-snapshots.md</code>. The source portals are the authority on their own data; this page is the
        authority only on what we captured and when.
      </p>
    </main>
  );
}
