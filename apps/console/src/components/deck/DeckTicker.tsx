import { ArenaLive } from "@/components/arena/ArenaLive";

/**
 * The 32px ticker band under the top bar.
 *
 * The live feed is not reimplemented: `ArenaLive` keeps its poll, its cursor, its flash-on-diff budget and its committed
 * capture fallback. This lane restyles it from a list under a banner into one 12/16 line inside a 32px band, with the
 * duplicated track scrolling as `ticker-marquee` and pausing on hover and focus-within.
 */
export function DeckTicker() {
  return (
    <div className="deck-ticker" data-deck-ticker aria-label="Live Base stream band">
      <ArenaLive />
    </div>
  );
}
