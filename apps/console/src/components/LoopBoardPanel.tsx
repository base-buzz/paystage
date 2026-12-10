import {
  LOOP_BOARD,
  LOOP_BOARD_HEADING,
  WITNESS_FLOOR_LABEL,
  WITNESS_FLOOR_NOTE,
  closureSentence,
  sourcesSentence,
  witnessFloorSentence,
  type LoopBoardRecord,
} from "@/lib/loop-board";

/**
 * #981: the loop's two record figures, each with its own measurement date.
 *
 * The closure count is cumulative and moves when a row closes. The witness floor is a **ratchet** recorded from
 * the closures baseline: struck rows, how many of them carry no witness, and therefore a floor on proven work,
 * not a count of good closures. The two were measured a day apart, and the page shows both dates — there is no
 * single "as of" for this block, and `assertSeparateDates` refuses to render one.
 */
export function LoopBoardPanel({ record = LOOP_BOARD }: { record?: LoopBoardRecord }) {
  return (
    <section className="board-section board-loop" aria-labelledby="board-loop-heading">
      <div className="board-section-head">
        <h2 id="board-loop-heading">{LOOP_BOARD_HEADING}</h2>
        <span className="board-section-sub">two figures, each with the date it was measured</span>
      </div>
      <dl className="board-facts">
        <div>
          <dt>Closures</dt>
          <dd>
            <time dateTime={record.closure.measuredAt}>{closureSentence(record)}</time>
          </dd>
        </div>
        <div>
          <dt>Witness floor</dt>
          <dd>
            <time dateTime={record.witnessFloor.measuredAt}>{witnessFloorSentence(record)}</time>
            <span className="board-note">
              {" "}
              — {WITNESS_FLOOR_LABEL}: {record.witnessFloor.witnessed} of {record.witnessFloor.struck} struck rows
              carry a witness, and the other {record.witnessFloor.unwitnessed} are the unwitnessed remainder.{" "}
              {WITNESS_FLOOR_NOTE}.
            </span>
          </dd>
        </div>
      </dl>
      <p className="board-note">{sourcesSentence(record)}</p>
    </section>
  );
}
