import Link from "next/link";
import { scanKindLabel, type ScanResult } from "@/lib/scan";

/**
 * Break a method/path subtitle between its segments, never inside one. A plain `<wbr>` after each `/` is not
 * enough: the browser still prefers the hyphen in `q-verdict`, because it is a later break opportunity that
 * fits. Each `segment/` is therefore an inline block that moves whole; `overflow-wrap:anywhere` on the parent
 * still lets a segment longer than the card wrap rather than overflow it.
 */
function subtitleParts(value: string) {
  const parts = value.split("/");
  return parts.map((part, index) => (
    <span className="scan-path-part" key={`${index}-${part}`}>
      {index < parts.length - 1 ? `${part}/` : part}
      {index < parts.length - 1 ? <wbr /> : null}
    </span>
  ));
}

/**
 * One scan result, with the kind label as a real DOM attribute.
 *
 * `data-kind-label` is the promise in machine-readable form: a host listing renders `host · listing`, a
 * settlement payee renders `payee · settlement`. A test asserts those two strings differ and stay on the
 * card, so a future refactor cannot quietly make a listing read as a settlement.
 */
export function ScanResultCard({ result }: { result: ScanResult }) {
  const label = scanKindLabel(result);
  return (
    <li
      className={`scan-result scan-result-${result.kind}`}
      data-scan-result
      data-kind={result.kind}
      data-kind-label={label}
      data-basis={result.basis}
    >
      <div className="scan-result-head">
        <span className="scan-kind" data-scan-kind={result.kind}>
          {label}
        </span>
        {result.href ? (
          <Link className="scan-result-title" href={result.href}>
            {result.title}
          </Link>
        ) : (
          <span className="scan-result-title">{result.title}</span>
        )}
        {result.externalHref ? (
          <a className="scan-result-external" href={result.externalHref} rel="nofollow noopener">
            visit ↗
          </a>
        ) : null}
      </div>
      {result.subtitle ? <p className="scan-result-sub">{subtitleParts(result.subtitle)}</p> : null}
      <dl className="scan-facts">
        {result.facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>
              {fact.value}
              {fact.note ? <span className="scan-fact-note">{fact.note}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      <p className="scan-source">
        <span>source: {result.source.label}</span>
        <span> — {result.source.date}</span>
        {result.source.joinedDate ? <span> · joined {result.source.joinedDate}</span> : null}
        {result.source.note ? <span className="scan-source-note"> · {result.source.note}</span> : null}
      </p>
    </li>
  );
}

export function ScanResultsList({ results }: { results: ScanResult[] }) {
  if (results.length === 0) return null;
  return (
    <ul className="scan-results" aria-label="Scan results">
      {results.map((result) => (
        <ScanResultCard result={result} key={result.id} />
      ))}
    </ul>
  );
}
