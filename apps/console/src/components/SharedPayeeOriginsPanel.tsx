import {
  SHARED_PAYEE_ORIGINS,
  assertSharedPayeeOriginsTraceable,
  type BuyerWindow,
} from "@/lib/shared-payee-origins";

const WINDOW_ORDER: BuyerWindow[] = ["24h", "7d", "30d"];

/**
 * #2012 / R894 — the shared row `0x480cd4` on `/market/payees`, beside the shared-seller overlap.
 *
 * x402scan's recipient page names four origins for the one address — api.bitrefill.com,
 * next.moonbeam.network, data.taifoon.dev, search.taifoon.dev — so "which host owns the row" has
 * no single answer. Its seller row is 17 tx / 9 buyers (24h), 279 tx / 61 buyers (7d) and 1,046 tx
 * / 115 buyers (30d); all 9 of the 24h buyers are in the 7d set (9/9), so the 24h row adds no new
 * buyer. Every figure and sentence is read from the committed R894 record, read 2026-12-25.
 */
export function SharedPayeeOriginsPanel() {
  assertSharedPayeeOriginsTraceable();
  const record = SHARED_PAYEE_ORIGINS;
  const labels = record.labels;

  return (
    <section
      className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      id="shared-payee-origins"
      data-shared-payee-origins
      data-shared-row-origins
      data-shared-payee={record.payee}
      data-shared-row-capture-date={record.measured_on}
      data-shared-row-source={record.source.file}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">
        R894 · the shared row {record.short} · read {record.measured_on}
      </p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        The shared row {record.short} has four origins, not one host
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-payee-origins-headline>
        <strong>{labels.headline}</strong>
      </p>

      <div className="mt-4 min-w-0" data-shared-payee-origin-list>
        <p className="text-xs font-semibold uppercase tracking-wide text-ink/55">The four origins x402scan names</p>
        <ul className="mt-1 space-y-1 text-xs text-ink/70">
          {record.origins.map((origin) => (
            <li key={origin.host} data-shared-origin-host={origin.host} style={{ overflowWrap: "anywhere" }}>
              <code className="font-mono text-[11px] text-ink/80">{origin.host}</code>
              <span className="text-ink/50"> — {origin.title}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-payee-origins-sentence>
          {labels.origins}
        </p>
      </div>

      <div className="mt-4 min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4" data-shared-payee-buyers>
        <p className="text-xs font-semibold uppercase tracking-wide text-ink/55">The 24h row's buyers are the listed buyers</p>
        <p className="mt-1 max-w-4xl text-sm leading-relaxed text-ink/80" data-shared-payee-buyers-sentence>
          <strong>{labels.buyers}</strong>
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-payee-overlap-sentence>
          {labels.overlap}
        </p>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/70" data-shared-payee-windows-sentence>
          {labels.windows}
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full table-auto border-collapse text-xs">
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-1 pr-3 font-normal">x402scan window</th>
                <th className="py-1 pr-3 text-right font-normal">tx</th>
                <th className="py-1 pr-3 text-right font-normal">buyers</th>
                <th className="py-1 text-right font-normal">USD</th>
              </tr>
            </thead>
            <tbody>
              {WINDOW_ORDER.map((window) => {
                const counts = record.buyer_windows[window];
                return (
                  <tr key={window} className="border-t border-ink/10" data-buyer-window={window}>
                    <td className="py-1 pr-3 font-semibold text-ink/70">{window}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{counts.tx}</td>
                    <td className="py-1 pr-3 text-right tabular-nums" data-buyer-count={window}>
                      {counts.buyers} buyers ({window})
                    </td>
                    <td className="py-1 text-right tabular-nums">${counts.usd}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <p className="mt-3 max-w-4xl text-xs leading-relaxed text-ink/60" data-shared-payee-origins-different-definition>
        {labels.different_definition}
      </p>
      <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/50" data-shared-payee-origins-source>
        {labels.source} Source: <span className="font-mono">{record.source.file}</span>, read {record.source.read_on}.
        One recipient address, four origins; facilitator {record.facilitator}.
      </p>
    </section>
  );
}
