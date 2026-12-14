import { ARENA_HOST, ARENA_SEASON } from "@/lib/arena";
import { nzClock, nzZone } from "@/lib/arena-time";

/**
 * The 33px footer: season, source, and the time the shell was rendered.
 *
 * Two groups on one line, not one long run: the left group says what this page is (season, sample marker, source) and
 * the right group is the datum that changes (the render time). `space-between` puts them at the same 16px margin with
 * the same 16px line box, so their baselines are one baseline — the defect this replaces was a footer whose left text
 * and right-hand data each found their own alignment, and the fix is measured as `top` equality in the browser, not
 * eyeballed.
 *
 * The deck is a sample shell in this lane, so the footer says what it is reading rather than implying a live aggregate:
 * `season 1 · sample rows · source … · rendered <time> NZDT`. Lane B replaces `sample rows` with the settlement source
 * and its as-of.
 */
export function DeckFooter({ now }: { now: number }) {
  return (
    <footer className="deck-footer" data-deck-footer>
      <span className="deck-footer-left" data-footer-left>
        <span>{ARENA_SEASON}</span>
        <span aria-hidden="true">·</span>
        <span>sample rows — settlement read lands in the data lane</span>
        <span aria-hidden="true">·</span>
        <span>source: {ARENA_HOST}</span>
      </span>
      <span className="deck-footer-right" data-footer-right>
        <span>
          rendered {nzClock(now)} {nzZone(now)}
        </span>
      </span>
    </footer>
  );
}
