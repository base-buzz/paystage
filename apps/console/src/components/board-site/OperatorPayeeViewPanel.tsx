import Link from "next/link";
import {
  OPERATOR_PAYEE_VIEW,
  formatOperatorPayeeCount,
  formatOperatorPayeeUsd,
  formatOperatorPayeeUsdExact,
  halowerkAttributionSentence,
  sharedPayeeIncomeRule,
  sharedPayeeRows,
  type OperatorPayeeRow,
  type OperatorPayeeViewRecord,
} from "@/lib/operator-payee-view";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAVEAT, INFLOW_LABEL } from "@/lib/market-inflow";

function shortPayee(address: string): string {
  return address.length <= 16 ? address : `${address.slice(0, 8)}…${address.slice(-6)}`;
}

/**
 * #1318 — the operator view: one row per shared payee, beside the census host rows.
 *
 * The 2026-12-15 census has 428 payees shared across more than one host row. The observatory's
 * `income7dUsd` repeats the payee's own figure on every host sharing it, so a per-host sum
 * multiplies one payee's income by its host count. This table counts each shared payee once,
 * carries its CDP resource count and host count, and names HALOWERK with its own-site
 * attribution labelled as an inference — "one payee, 126 hosts", not proof of one company.
 */
export function OperatorPayeeViewPanel({ record = OPERATOR_PAYEE_VIEW }: { record?: OperatorPayeeViewRecord }) {
  const rows = sharedPayeeRows(record);
  return (
    <section
      className="board-section board-operator-payee-view"
      aria-labelledby="operator-payee-view-heading"
      data-operator-payee-view
      data-operator-view-beside-host-rows
    >
      <div className="board-section-head">
        <h2 id="operator-payee-view-heading">Operator view — one row per shared payee</h2>
        <span className="board-section-sub">
          {formatOperatorPayeeCount(rows.length)} shared payees · census capture {record.at} · operator rows beside the
          host rows
        </span>
      </div>

      <p className="board-summary" data-operator-payee-summary>
        {record.headline.sentence}
      </p>
      <p className="board-note" data-operator-payee-rule>
        {sharedPayeeIncomeRule(record)}
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-operator-payee-table>
          <caption className="board-caption">
            One row per shared payee on the {record.at} census, largest host footprint first. A row is one payee, not
            one seller or one company: hosts and CDP resources are a footprint, and a shared settlement wallet is not
            proof of a single legal entity.
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Operator / payee</th>
              <th scope="col" title="Census host rows carrying this payee.">Hosts</th>
              <th scope="col" title="Advertised CDP discovery resources carrying this payee (one resource is one URL).">CDP resources</th>
              <th scope="col" title="The payee's own 7-day observatory USDC inflow, counted once. Repeated on every host sharing the payee; never summed per host and not x402 revenue.">
                Payee {INFLOW_LABEL} 7d (once)
              </th>
              <th scope="col" title="What summing the repeated figure over the host rows would give — shown as the overstatement it would be, never as income.">
                If summed per host (not income)
              </th>
              <th scope="col">Host rows</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <OperatorPayeeRowView key={row.payee} row={row} rank={index + 1} at={record.at} />
            ))}
          </tbody>
        </table>
      </div>

      <p className="board-note" data-operator-payee-attribution>
        <strong>Attribution, labelled as inference.</strong> {halowerkAttributionSentence(record)}
      </p>
      <p className="board-note" data-operator-payee-resource-note>
        <strong>Resource count note.</strong> {record.headline.resourceNote}
      </p>
      <p className="board-note" data-inflow-caveat>
        <strong>{INFLOW_LABEL}, not x402 revenue.</strong> {INFLOW_CAVEAT}. No per-transfer average is shown here: the
        census rows carry no transfer count for these payees, so the ratio is not measured.
      </p>
      <p className="board-note" data-operator-payee-source>
        Sources: the {record.at} census host rows and CDP/Circle payee sets, the {record.at} discovery index and the{" "}
        {record.at} observatory snapshot; HALOWERK&apos;s own site is quoted, not measured. Method: {record.method.income}{" "}
        <span data-income-repeat-sentence>{INCOME_REPEAT_WARNING}</span>
      </p>
    </section>
  );
}

function OperatorPayeeRowView({ row, rank, at }: { row: OperatorPayeeRow; rank: number; at: string }) {
  const income = row.income7dUsd;
  const isHalowerk = row.operator === "HALOWERK";
  return (
    <tr data-operator-row={row.payee} data-operator={row.operator ?? ""}>
      <td className="board-rank" data-source="observatory" data-captured-at={at} data-label="Rank">
        {rank}
      </td>
      <td data-source="observatory" data-captured-at={at} data-label="Operator / payee">
        {isHalowerk ? (
          <>
            <strong data-operator-label>{row.operator}</strong>{" "}
            <code className="board-payee-address" title={row.payee}>
              {shortPayee(row.payee)}
            </code>
          </>
        ) : (
          <code className="board-payee-address" title={row.payee}>
            {shortPayee(row.payee)}
          </code>
        )}
        <Link className="board-seller-card-link" href={`/p/${row.payee}`}>
          payee card →
        </Link>
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={at} data-label="Hosts">
        <strong data-host-count>{formatOperatorPayeeCount(row.host_count)}</strong> hosts
        <span className="board-dim" style={{ display: "block", fontSize: 10.5, whiteSpace: "nowrap" }}>
          one payee, {formatOperatorPayeeCount(row.host_count)} hosts
        </span>
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={at} data-label="CDP resources">
        <strong data-cdp-resources>{formatOperatorPayeeCount(row.resources_cdp)}</strong>
        {row.resources_circle > 0 ? (
          <span className="board-dim" style={{ display: "block", fontSize: 10.5 }}>
            +{formatOperatorPayeeCount(row.resources_circle)} Circle
          </span>
        ) : null}
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={at} data-label="Payee USDC inflow 7d (once)">
        {income === null ? (
          <span className="board-dim">unknown</span>
        ) : (
          <>
            <strong data-income-once title={formatOperatorPayeeUsdExact(income)}>
              {formatOperatorPayeeUsd(income)}
            </strong>
            <span className="board-dim" style={{ display: "block", fontSize: 10.5, lineHeight: 1.55 }}>
              once · {row.incomeHostsReporting} of {row.host_count} host rows repeat it
              {row.distinctIncomeValues > 1 ? " (most common value; other rows name another payee)" : ""}
            </span>
          </>
        )}
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={at} data-label="If summed per host (not income)">
        {income === null ? (
          <span className="board-dim">—</span>
        ) : (
          <>
            <span className="board-dim" data-host-sum data-not-income>
              {formatOperatorPayeeUsd(row.hostSum7dUsd)} · not income
            </span>
            {isHalowerk && row.halowerk_com_hosts && row.halowerk_com_hostSum7dUsd ? (
              <span className="board-dim" style={{ display: "block", marginTop: 8, fontSize: 11, lineHeight: 1.8, overflowWrap: "anywhere" }} data-halowerk-sum>
                {formatOperatorPayeeUsd(row.halowerk_com_hostSum7dUsd)} across the {row.halowerk_com_hosts} halowerk.com
                host rows — not income
              </span>
            ) : null}
          </>
        )}
      </td>
      <td data-source="observatory" data-captured-at={at} data-label="Host rows">
        <span className="board-shared-hosts">
          {row.hosts.slice(0, 1).map((host) => (
            <span className="board-shared-host" key={host}>
              {host}
            </span>
          ))}
          {row.hosts.length > 1 ? (
            <span className="board-dim">+{formatOperatorPayeeCount(row.hosts.length - 1)} more host rows</span>
          ) : null}
        </span>
      </td>
    </tr>
  );
}
