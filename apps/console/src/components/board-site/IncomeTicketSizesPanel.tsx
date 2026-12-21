import {
  INCOME_TICKET_SIZES,
  MOONBEAM_OWN_PAYEE,
  SHARED_PAYEE,
  formatTicketCount,
  formatTicketShare,
  formatTicketUsd,
  sharedPayeeSentence,
  ticketFindingSentence,
  ticketPayee,
  ticketShareSentence,
  x402CountSentence,
} from "@/lib/income-ticket-sizes";

/**
 * The transfer-size histogram that sits beside the income figure (#1800 / R729).
 *
 * An income number is a sum, and a sum of 27 sub-cent x402 calls and 94 $5–$500 gift-card tickets
 * is indistinguishable from 121 calls of one size. This panel prints the distribution, then the two
 * shares of **value** it contains: the part at or under the advertised 402 price, and the part in
 * the ticket band. The average is printed last and labelled, never as the finding.
 *
 * Every figure is read from `income-ticket-sizes.generated.json`; nothing here is typed.
 */
export function IncomeTicketSizesPanel() {
  const shared = ticketPayee(SHARED_PAYEE);
  const own = ticketPayee(MOONBEAM_OWN_PAYEE);
  if (!shared || !own) return null;
  const record = INCOME_TICKET_SIZES;
  return (
    <section
      className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5"
      id="income-ticket-sizes"
      data-income-ticket-sizes
      data-income-ticket-measured-at={record.measuredAt}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">
        R729 · transfer sizes · measured {record.measuredAt} · beside the income
      </p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        The income is ticket sales, not x402 revenue
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-ticket-finding={shared.address}>
        {ticketFindingSentence(shared)}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-ticket-x402-share={shared.x402ScaleShare}>
        {ticketShareSentence(shared)}
      </p>
      <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/60" data-income-ticket-count-read>
        {x402CountSentence(shared)}
      </p>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-xs sm:text-sm" data-income-ticket-histogram={shared.address}>
          <caption className="pb-3 text-left text-xs text-ink/60">
            {formatTicketCount(shared.transfers)} inbound Base USDC transfers to {shared.label}, {record.window.fromTs} →{" "}
            {record.window.toTs}. Bands are half-open [min, max) except the last; every transfer falls in exactly one.
          </caption>
          <thead>
            <tr className="text-left text-ink/60">
              <th className="py-2 pr-2 text-left font-normal sm:pr-4">transfer size</th>
              <th className="py-2 pr-2 text-right font-normal sm:pr-4">transfers</th>
              <th className="py-2 pr-2 text-right font-normal sm:pr-4">USDC</th>
              <th className="py-2 text-right font-normal">share of value</th>
            </tr>
          </thead>
          <tbody>
            {shared.bands.map((band) => (
              <tr key={band.key} className="border-t border-ink/10" data-income-ticket-band={band.key}>
                <td className="whitespace-nowrap py-2 pr-2 font-mono text-xs sm:pr-4">{band.label}</td>
                <td className="py-2 pr-2 text-right tabular-nums sm:pr-4">{formatTicketCount(band.transfers)}</td>
                <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:pr-4">{formatTicketUsd(band.usd)}</td>
                <td className="py-2 text-right tabular-nums">
                  {formatTicketShare(shared.usd === 0 ? null : band.usd / shared.usd)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-ink/20 font-semibold" data-income-ticket-total>
              <td className="py-2 pr-2 sm:pr-4">total</td>
              <td className="py-2 pr-2 text-right tabular-nums sm:pr-4">{formatTicketCount(shared.transfers)}</td>
              <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:pr-4">{formatTicketUsd(shared.usd)}</td>
              <td className="py-2 text-right tabular-nums">{formatTicketShare(1)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3" data-income-ticket-cards>
        <div className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4" data-income-ticket-ticket-share={shared.ticketShare}>
          <p className="text-xs uppercase tracking-wide text-ink/60">ticket-sized value</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{formatTicketShare(shared.ticketShare)}</p>
          <p className="mt-1 text-xs leading-snug text-ink/60">
            {formatTicketUsd(shared.ticketUsd)} across {formatTicketCount(shared.ticketTransfers)} transfers of $
            {record.ticketBand.min}–${record.ticketBand.max}
          </p>
        </div>
        <div className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4" data-income-ticket-x402-card={shared.x402ScaleShare}>
          <p className="text-xs uppercase tracking-wide text-ink/60">x402-scale value</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{formatTicketShare(shared.x402ScaleShare)}</p>
          <p className="mt-1 text-xs leading-snug text-ink/60">
            {formatTicketUsd(shared.x402ScaleUsd, 6)} at or under the advertised {formatTicketUsd(shared.advertisedPriceUsd, 6)} price
          </p>
        </div>
        <div className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4" data-income-ticket-average={shared.averageUsd}>
          <p className="text-xs uppercase tracking-wide text-ink/60">average per transfer</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{formatTicketUsd(shared.averageUsd)}</p>
          <p className="mt-1 text-xs leading-snug text-ink/60">printed last: it sits between the two modes and describes neither</p>
        </div>
      </div>

      <p className="mt-4 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-ticket-moonbeam-own={own.address}>
        {sharedPayeeSentence(shared, own)} {formatTicketCount(own.transfers)} transfers / {formatTicketUsd(own.usd, 6)} to the
        own address: {own.bands.map((band) => `${formatTicketCount(band.transfers)} × ${band.label}`).join(", ")}.
      </p>

      <p className="mt-3 max-w-4xl text-xs leading-relaxed text-ink/60">
        {record.method} Advertised prices: {shared.advertisedPriceSource}. The x402-scale share is value at or under that
        price; it is a ceiling on x402 revenue, not a measure of it, because a transfer at that size need not be a
        paid call. Source files: <span className="font-mono">{record.sources.raw.file}</span> (sha256{" "}
        {record.sources.raw.sha256.slice(0, 16)}…) and <span className="font-mono">{record.sources.research.file}</span>.
        A payee is an address, not a person or an agent.
      </p>
    </section>
  );
}
