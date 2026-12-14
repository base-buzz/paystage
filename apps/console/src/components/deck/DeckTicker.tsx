/**
 * The 32px ticker band under the top bar.
 *
 * Its content is the live strip: the settlement tape's newest lines, each labelled with provenance and
 * the window/n/as-of facts. The track is duplicated twice for a seamless 60s marquee; hover and
 * focus-within pause it in CSS, and reduced-motion disables it completely.
 */
export function DeckTicker({ items, pausedLabel = "live settlement ticker" }: { items: string[]; pausedLabel?: string }) {
  const group = (
    <div className="deck-ticker-group" aria-hidden="true">
      {items.map((item, index) => (
        <span className="deck-ticker-item" key={`${index}-${item}`}>
          {item}
        </span>
      ))}
    </div>
  );

  return (
    <section className="deck-ticker" aria-label={pausedLabel} data-arena-ticker>
      <div className="deck-ticker-track">
        {group}
        {group}
      </div>
      <span className="deck-sr-only">{items.join(" · ")}</span>
    </section>
  );
}
