import { ARENA_HOST, ARENA_SEASON, ARENA_SOURCE_URL } from "@/lib/arena";
import { formatNzdt } from "@/lib/deck";

/** 33px footer: season, the source, and the as-of stamp in New Zealand time. */
export function DeckFooter({ now }: { now: number }) {
  return (
    <footer className="deck-footer" aria-label="Deck footer">
      <span>{ARENA_SEASON}</span>
      <span aria-hidden="true">·</span>
      <a href={ARENA_SOURCE_URL} target="_blank" rel="noopener noreferrer">
        source
      </a>
      <span aria-hidden="true">·</span>
      <span>
        {ARENA_HOST.replace(/^https?:\/\//, "")}
      </span>
      <span aria-hidden="true">·</span>
      <span data-arena-asof>{`as of ${formatNzdt(now)}`}</span>
      <span aria-hidden="true">·</span>
      <span>settlements, not HTTP calls</span>
    </footer>
  );
}
