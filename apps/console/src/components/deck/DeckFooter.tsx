import { ARENA_HOST, ARENA_SEASON } from "@/lib/arena";
import { nzClock, nzZone } from "@/lib/arena-time";

/**
 * The 33px footer: season, source, and the time the shell was rendered.
 *
 * The deck is a sample shell in this lane, so the footer says what it is reading rather than implying a live aggregate:
 * `season 1 · sample rows · rendered <time> NZDT`. Lane B replaces `sample rows` with the settlement source and its
 * as-of.
 */
export function DeckFooter({ now }: { now: number }) {
  return (
    <footer className="deck-footer" data-deck-footer>
      <span>{ARENA_SEASON}</span>
      <span aria-hidden="true">·</span>
      <span>sample rows — settlement read lands in the data lane</span>
      <span aria-hidden="true">·</span>
      <span>source: {ARENA_HOST}</span>
      <span aria-hidden="true">·</span>
      <span>
        rendered {nzClock(now)} {nzZone(now)}
      </span>
    </footer>
  );
}
