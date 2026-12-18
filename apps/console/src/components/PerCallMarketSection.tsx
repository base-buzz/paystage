import {
  BAND_NOTE,
  BENCHMARKS,
  HEADLINE,
  READ_ON,
  RESEARCH_ID,
  RESALE_WALL,
  assertMarketBenchmarks,
} from "@/lib/per-call-market";
import type { MarketBenchmark, ResaleWallTerm } from "@/lib/per-call-market";

/**
 * R371 (#1250) — the measured per-call market on `/pricing`.
 *
 * Every figure, vendor, URL, quoted sentence and read date is read from `per-call-market.json`.
 * Nothing in this file types a benchmark or a resale term: the block is a view over the JSON, and
 * `assertMarketBenchmarks()` runs at build time so a row without provenance or without a resale
 * basis stops the page rather than publishing a price we have no right to quote as sellable.
 */

assertMarketBenchmarks();

function BenchmarkCard({ row }: { row: MarketBenchmark }) {
  return (
    <article
      data-benchmark-id={row.id}
      data-vendor={row.vendor}
      data-price-usd={row.priceUsd}
      data-price-high-usd={row.priceHighUsd ?? ""}
      data-source-url={row.url}
      data-source-read-on={row.readOn}
      data-resale-term={row.resale.term}
      className="rounded-lg border border-ink/10 bg-white/60 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{row.category}</h3>
        <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">
          {row.resale.status}
        </span>
      </div>
      <p className="mt-1 text-sm text-ink/70">
        <strong className="font-medium text-ink/80">{row.vendor}</strong> · {row.unit}
      </p>
      <p className="mt-3 text-base font-semibold tabular-nums text-ink">{row.priceText}</p>

      <div className="mt-3 border-t border-ink/10 pt-2">
        <p className="break-words text-xs leading-relaxed text-ink/70">
          <em>&ldquo;{row.quote}&rdquo;</em>
          {row.secondQuote ? (
            <>
              {" "}
              <em>&ldquo;{row.secondQuote}&rdquo;</em>
            </>
          ) : null}
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-ink/70">
          <a className="block break-words underline decoration-ink/20 underline-offset-2" href={row.url}>
            {row.url}
          </a>
          <span className="whitespace-nowrap">read {row.readOn}</span>
        </p>
        {row.note ? <p className="mt-1 text-xs leading-relaxed text-ink/70">{row.note}</p> : null}
        <p className="mt-2 break-words rounded-md border border-amber-200 bg-amber-50/60 p-3 text-xs leading-relaxed text-ink/70">
          <strong className="text-ink/80">{row.resale.term}:</strong> {row.resale.status}
          {row.resale.reason ? ` — ${row.resale.reason}` : ""} Quoted in the resale wall.{" "}
          <a className="underline decoration-ink/20 underline-offset-2" href={row.resale.url}>
            {row.resale.url}
          </a>
          , <span className="whitespace-nowrap">read {row.resale.readOn}</span>.
        </p>
      </div>
    </article>
  );
}

function WallTerm({ term }: { term: ResaleWallTerm }) {
  return (
    <li data-wall-term-id={term.id} className="rounded-md border border-ink/10 bg-white/60 p-3">
      <p className="text-xs font-semibold text-ink">
        {term.vendor} — {term.term}
      </p>
      <p className="mt-1 break-words text-xs leading-relaxed text-ink/70">
        <em>&ldquo;{term.quote}&rdquo;</em>
        {term.secondQuote ? (
          <>
            {" "}
            <em>&ldquo;{term.secondQuote}&rdquo;</em>
          </>
        ) : null}
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-ink/70">
        <a className="block break-words underline decoration-ink/20 underline-offset-2" href={term.url}>
          {term.url}
        </a>
        <span className="whitespace-nowrap">read {term.readOn}</span>
      </p>
      {term.reason ? <p className="mt-1 text-xs leading-relaxed text-ink/70">{term.reason}</p> : null}
    </li>
  );
}

function withNowrapDates(text: string) {
  return text.split(/(\d{4}-\d{2}-\d{2})/g).map((part, index) =>
    /^\d{4}-\d{2}-\d{2}$/.test(part) ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function PerCallMarketSection() {
  return (
    <section
      id="per-call-market"
      aria-labelledby="per-call-market-title"
      className="mt-12 scroll-mt-28 rounded-lg border border-ink/10 bg-ink/[0.02] p-5"
    >
      <h2 id="per-call-market-title" className="text-lg font-semibold text-ink">
        The per-call market around these rows: a cent a call, and no right to resell it
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink/80">
        The per-call services above are not the whole market. What a human already buys per call is priced in
        fractions of a cent, and the vendors in these categories forbid reselling the call on a standalone basis. The
        benchmarks and the wall are read from{" "}
        <code className="rounded bg-ink/5 px-1 py-0.5 text-[11px]">per-call-market.json</code> ({RESEARCH_ID}, read{" "}
        <span className="whitespace-nowrap">{READ_ON}</span>); every row carries its vendor, price, source URL and read date, and none becomes a catalogue row.
      </p>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-ink/70">The measured band</h3>
          {BENCHMARKS.map((row) => (
            <BenchmarkCard key={row.id} row={row} />
          ))}
          <p className="rounded-md border border-ink/10 bg-white/60 p-3 text-xs leading-relaxed text-ink/70">
            {withNowrapDates(BAND_NOTE)}
          </p>
        </div>

        <aside aria-labelledby="resale-wall-title" className="min-w-0 space-y-3">
          <h3 id="resale-wall-title" className="text-sm font-semibold uppercase tracking-wide text-ink/70">
            The resale wall, quoted
          </h3>
          <p className="break-words rounded-md border border-amber-200 bg-amber-50/70 p-3 text-sm font-medium leading-relaxed text-ink/90">
            {HEADLINE}
          </p>
          <p className="text-xs leading-relaxed text-ink/70">{RESALE_WALL.sentence}</p>
          <ul className="space-y-2">
            {RESALE_WALL.terms.map((term) => (
              <WallTerm key={term.id} term={term} />
            ))}
          </ul>
        </aside>
      </div>
    </section>
  );
}
