import type { ReactNode } from "react";
import Link from "next/link";

import {
  claimFields,
  type BoardVerdictRow,
  type MeasurementView,
} from "@/lib/board-measurements";
import { BASESCAN_ADDRESS, formatUtc, shortAddress } from "@/lib/board-model";

const COMPACT_LIMIT = 5;
const HEX_CHUNK = 8;
const LONG_SEGMENT = 24;

function timestamp(value: string): string {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? formatUtc(ms) : value;
}

function rowKey(row: BoardVerdictRow): string {
  return String(row.claim_hash || row.id);
}

/**
 * Break long targets and addresses at separators first (`/`, `.`, `_`, `-`, spaces), and — only for a
 * long unbroken run like a 42-character hex address — into even chunks. A browser given no break
 * opportunities wraps a URL mid-word with a one-character orphan; this gives it clean ones instead.
 */
function Breakable({ text }: { text: string }) {
  const tokens = text.split(/([\s/_-]+)/).filter((part) => part.length > 0);
  const pieces: ReactNode[] = [];
  tokens.forEach((token, tokenIndex) => {
    if (/^\s+$/.test(token)) {
      pieces.push(token);
      return;
    }
    if (/^[\/_-]+$/.test(token)) {
      pieces.push(token, <wbr key={`b-${tokenIndex}`} />);
      return;
    }
    if (token.length <= LONG_SEGMENT) {
      pieces.push(token);
      return;
    }
    for (let start = 0; start < token.length; start += HEX_CHUNK) {
      if (start > 0) pieces.push(<wbr key={`w-${tokenIndex}-${start}`} />);
      pieces.push(token.slice(start, start + HEX_CHUNK));
    }
  });
  return <>{pieces}</>;
}

/** Shorten the 0x addresses inside a reason sentence; the full address stays in the title attribute. */
function AddressAware({ text }: { text: string }) {
  const parts = text.split(/(0x[0-9a-fA-F]{40})/g);
  return (
    <>
      {parts.map((part, index) =>
        /^0x[0-9a-fA-F]{40}$/.test(part) ? (
          <span key={`a-${index}`} className="bs-mono" title={part}>
            {shortAddress(part)}
          </span>
        ) : (
          <Breakable key={`t-${index}`} text={part} />
        ),
      )}
    </>
  );
}

function ClaimText({ claim }: { claim: unknown }) {
  const fields = claimFields(claim);
  return (
    <>
      <span className="bs-verdict-claim">
        <span className="bs-verdict-kind">{fields.kind}</span>{" "}
        <span className="bs-verdict-target">
          <Breakable text={fields.target} />
        </span>
      </span>
      {fields.payee || fields.priceUsdc ? (
        <span className="bs-verdict-detail">
          {fields.payee ? (
            <>
              payee{" "}
              <a
                href={BASESCAN_ADDRESS(fields.payee)}
                target="_blank"
                rel="noopener noreferrer"
                title={fields.payee}
                className="bs-mono"
              >
                {shortAddress(fields.payee)}
              </a>
            </>
          ) : null}
          {fields.payee && fields.priceUsdc ? " · " : null}
          {fields.priceUsdc ? `price ${fields.priceUsdc} USDC` : null}
        </span>
      ) : null}
    </>
  );
}

function ClaimMeta({ check, at }: { check: string; at: string }) {
  return (
    <span className="bs-verdict-meta">
      deciding check <code>{check}</code> · {timestamp(at)}
    </span>
  );
}

/**
 * The proof-of-measurement board (#1176): accepted claims credited to their submitter's address, and
 * rejected claims with the reason and the check that decided. Every row comes from `board_verdicts`
 * through `deriveMeasurementBoard()`, which folds duplicate claim hashes so no claim can credit twice.
 *
 * This is a verdict record, not a payment surface: the bond's released/slashed state is shown, and the
 * copy says plainly that no token or USDC moves in this path.
 */
export function MeasurementBoard({
  view,
  unavailable,
  compact = false,
}: {
  view: MeasurementView | null;
  unavailable?: string | null;
  compact?: boolean;
}) {
  if (view === null) {
    return (
      <section className="board-section bs-measurements" aria-labelledby="measurements-heading">
        <div className="board-section-head">
          <h2 id="measurements-heading">Measurement verdicts</h2>
          <span className="board-section-sub">accepted claims credited to their address · rejected claims carry their reason</span>
        </div>
        <div className="board-empty" role="alert">
          <p className="board-empty-count">The verdict index is unavailable</p>
          <p>
            We could not read the measurements table, so this list shows no verdicts rather than an empty one. An
            unreadable index is not an empty one.
            {unavailable ? <> Reason: {unavailable}.</> : null}
          </p>
        </div>
      </section>
    );
  }

  const accepted = compact ? view.accepted.slice(0, COMPACT_LIMIT) : view.accepted;
  const rejected = compact ? view.rejected.slice(0, COMPACT_LIMIT) : view.rejected;
  const credits = compact ? view.credits.slice(0, COMPACT_LIMIT) : view.credits;
  const empty = view.totals.accepted === 0 && view.totals.rejected === 0;

  return (
    <section className="board-section bs-measurements" aria-labelledby="measurements-heading">
      <div className="board-section-head">
        <h2 id="measurements-heading">Measurement verdicts</h2>
        <span className="board-section-sub">
          accepted claims credited to their address · rejected claims carry their reason · no token or USDC moves
        </span>
      </div>

      {empty ? (
        <p className="board-note">
          No measurement verdict has been recorded yet. A claim is judged by the board&apos;s own probe before it
          appears here — accepted claims are credited to the submitter&apos;s address, rejected ones show the check and
          reason.
        </p>
      ) : (
        <>
          <div className="bs-credit-panel">
            <h3>Credited addresses</h3>
            {credits.length === 0 ? (
              <p className="board-note">No accepted claim has credited an address yet.</p>
            ) : (
              <ul className="bs-credit-list">
                {credits.map((credit) => (
                  <li key={credit.address}>
                    <a
                      href={BASESCAN_ADDRESS(credit.address)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="bs-credit-address"
                    >
                      {shortAddress(credit.address)}
                    </a>
                    <span className="bs-credit-count">
                      {credit.acceptedCount} accepted {credit.acceptedCount === 1 ? "claim" : "claims"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="bs-verdict-columns">
            <div className="bs-verdict-column">
              <h3>Accepted · credited to the submitter</h3>
              {accepted.length === 0 ? (
                <p className="board-note">No accepted claim yet.</p>
              ) : (
                <ul className="bs-verdict-list">
                  {accepted.map((row) => (
                    <li key={rowKey(row)} className="bs-verdict bs-verdict-accepted">
                      <div className="bs-verdict-main">
                        <ClaimText claim={row.claim} />
                        <span className="bs-verdict-meta">
                          credited to{" "}
                          <a
                            href={BASESCAN_ADDRESS(String(row.submitter))}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {shortAddress(String(row.submitter))}
                          </a>
                        </span>
                        <span className="bs-verdict-bond bs-verdict-bond-ok">bond released</span>
                        <ClaimMeta check={row.check_id} at={row.created_at} />
                      </div>
                      <span className="bs-verdict-badge bs-verdict-badge-ok">accepted</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bs-verdict-column">
              <h3>Rejected · reason and deciding check</h3>
              {rejected.length === 0 ? (
                <p className="board-note">No rejected claim yet.</p>
              ) : (
                <ul className="bs-verdict-list">
                  {rejected.map((row) => (
                    <li key={rowKey(row)} className="bs-verdict bs-verdict-rejected">
                      <div className="bs-verdict-main">
                        <ClaimText claim={row.claim} />
                        <span className="bs-verdict-reason">
                          <AddressAware text={row.reason ?? "no reason recorded"} />
                        </span>
                        <span className="bs-verdict-bond">bond slashed</span>
                        <ClaimMeta check={row.check_id} at={row.created_at} />
                      </div>
                      <span className="bs-verdict-badge bs-verdict-badge-bad">rejected</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}

      {compact ? (
        <p className="board-note">
          <Link href="/measurements">All measurement verdicts and how to submit a claim →</Link>
        </p>
      ) : null}
    </section>
  );
}
