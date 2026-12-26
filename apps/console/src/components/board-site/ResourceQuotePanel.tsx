import {
  RESOURCE_QUOTE_CAPTURE,
  RESOURCE_QUOTE_CLASSES,
  RESOURCE_QUOTE_ROUTES,
  resourceQuoteClassDescription,
  resourceQuoteRoute,
  resourceQuoteRoutes,
  resourceQuoteSummary,
  type ResourceQuoteClass,
  type ResourceQuoteRoute,
} from "@/lib/resource-quote";

/**
 * #1653 — the 402 quote beside the endpoint we called.
 *
 * One section on 402board /market: the class table says what each label means and how many hosts
 * carry it, and each class opens into its rows (host, called URL, the quote's `resource.url`, the
 * description and the model it names). `canonical-host` is a note, not a mismatch; `no-resource-url`
 * is "cannot be checked", never "wrong"; only `path-diff` and `relative` are flagged.
 */

const FLAGGED: readonly ResourceQuoteClass[] = ["path-diff", "relative"];
const NOTE: readonly ResourceQuoteClass[] = ["canonical-host", "scheme"];

function short(value: string, max = 180): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${at > max * 0.6 ? cut.slice(0, at) : cut}…`;
}

/**
 * A URL split at its own separators, so a narrow column wraps at `/`, `.`, `-` or `?` rather than
 * mid-token ("hergertsynth|ora.com"). Each piece is its own inline span; the full URL stays in the
 * element's title and in `data-full` for a reader that wants to copy it.
 *
 * A *host* splits by label from the right, so a subdomain stays whole and the registrable part is
 * kept together where it fits: `sentiment.` `hergertsynthora.com`, never `sentiment.hergertsynthora.` `com`.
 */
function breakable(value: string): string[] {
  return value.match(/[^/._?&=:-]+[/._?&=:-]*|[/._?&=:-]+/g) ?? [value];
}

function breakableHost(host: string): string[] {
  const labels = host.split(".");
  if (labels.length <= 2) return [host];
  return [`${labels[0]}.`, ...breakable(labels.slice(1).join("."))];
}

function badge(cls: ResourceQuoteClass): string {
  if (FLAGGED.includes(cls)) return "flagged";
  if (NOTE.includes(cls)) return "note";
  if (cls === "no-resource-url") return "cannot be checked";
  if (cls === "identifier") return "no path";
  return "identity";
}

function share(count: number, total: number): string {
  return `${((count / total) * 100).toFixed(1)}%`;
}

function QuoteCells({ route }: { route: ResourceQuoteRoute }) {
  return (
    <>
      <td data-label="Host">
        <span className="board-seller bs-quote-host" title={route.host}>
          {breakableHost(route.host).map((piece, index) => (
            <span key={`${piece}-${index}`}>{piece}</span>
          ))}
        </span>
      </td>
      <td data-label="Called">
        <code className="bs-quote-url" title={route.called_url} data-full={route.called_url}>
          {breakable(short(route.called_url)).map((piece, index) => (
            <span key={`${piece}-${index}`}>{piece}</span>
          ))}
        </code>
      </td>
      <td data-label="Quote resource.url">
        {route.resource_url === null ? (
          <span className="bs-quote-absent">no resource.url</span>
        ) : (
          <code className="bs-quote-url" title={route.resource_url} data-full={route.resource_url}>
            {breakable(short(route.resource_url)).map((piece, index) => (
              <span key={`${piece}-${index}`}>{piece}</span>
            ))}
          </code>
        )}
      </td>
      <td data-label="Description">
        {route.description === null ? (
          <span className="bs-quote-absent">no description</span>
        ) : (
          <span className="bs-quote-description" title={route.description}>
            {short(route.description, 240)}
          </span>
        )}
      </td>
      <td data-label="Model named">
        {route.description_model === null ? (
          <span className="bs-quote-absent">none</span>
        ) : (
          <code className="bs-quote-model">{route.description_model}</code>
        )}
      </td>
      <td data-label="Class">
        <span className={`bs-quote-class bs-quote-class-${route.class}`} data-quote-class={route.class}>
          {route.class}
        </span>
        <span className="bs-quote-badge">{badge(route.class)}</span>
      </td>
    </>
  );
}

/** One endpoint's quote identity as a line a seller/envelope row can drop in. */
export function ResourceQuoteLine({ host }: { host: string }) {
  const route = resourceQuoteRoute(host);
  if (!route) {
    return (
      <span className="bs-quote-line" data-quote-host={host}>
        quote identity: not probed
      </span>
    );
  }
  return (
    <span className="bs-quote-line" data-quote-host={host} data-quote-class={route.class}>
      <span className={`bs-quote-class bs-quote-class-${route.class}`}>{route.class}</span>
      <code className="bs-quote-url">{route.resource_url ?? "no resource.url"}</code>
      {route.description ? (
        <span className="bs-quote-description" title={route.description}>
          {short(route.description, 140)}
        </span>
      ) : null}
    </span>
  );
}

function ClassGroup({ cls }: { cls: ResourceQuoteClass }) {
  const rows = resourceQuoteRoutes(cls);
  const total = RESOURCE_QUOTE_ROUTES.length;
  const withModel = rows.filter((route) => route.description_model !== null).length;
  return (
    <details
      className="bs-quote-group"
      data-quote-group={cls}
      open={FLAGGED.includes(cls) ? true : undefined}
    >
      <summary>
        <span className={`bs-quote-class bs-quote-class-${cls}`}>{cls}</span>{" "}
        <strong>{rows.length.toLocaleString("en-US")}</strong> host{rows.length === 1 ? "" : "s"} ·{" "}
        {share(rows.length, total)} · {badge(cls)}{" "}
        <span className="bs-quote-meaning">
          {resourceQuoteClassDescription(cls)} · {withModel} name a model in the description
        </span>
      </summary>
      {rows.length === 0 ? (
        <p className="board-note">No host carries this class in the capture.</p>
      ) : (
        <div className="board-table-wrap">
          <table className="board-table bs-quote-table">
            <thead>
              <tr>
                <th scope="col">Host</th>
                <th scope="col">Called</th>
                <th scope="col">Quote resource.url</th>
                <th scope="col">Description</th>
                <th scope="col">Model named</th>
                <th scope="col">Class</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((route) => (
                <tr key={`${route.host}-${route.called_url}`} data-quote-host={route.host} data-quote-class={route.class}>
                  <QuoteCells route={route} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

function NamedHosts({ label, hosts }: { label: string; hosts: string[] }) {
  return (
    <p className="board-note" data-quote-named={label}>
      <strong>{label}</strong> ({hosts.length}):{" "}
      {hosts.map((host) => (
        <span className="bs-quote-named-host" key={host}>
          <code className="bs-quote-url">{host}</code>
          <span aria-hidden="true"> · </span>
        </span>
      ))}
    </p>
  );
}

export function ResourceQuotePanel() {
  const summary = resourceQuoteSummary();
  const { summary: recorded } = RESOURCE_QUOTE_CAPTURE;
  const total = summary.total;
  return (
    <section className="board-section bs-resource-quotes" aria-labelledby="resource-quotes-heading" data-resource-quotes>
      <div className="board-section-head">
        <h2 id="resource-quotes-heading">The 402 quote beside the endpoint we called</h2>
        <span className="board-section-sub">
          {total} census 402 envelopes · probed{" "}
          <time dateTime={summary.measured_on}>{summary.measured_on}</time> · one path per host
        </span>
      </div>

      <p className="board-summary" data-quote-summary>
        Of <strong>{total}</strong> sampled hosts that still answered 402, <strong>{summary.classes.same}</strong> quoted
        exactly the URL we called, <strong>{summary.classes["canonical-host"]}</strong> quoted the same path on a
        canonical host, <strong>{summary.classes.scheme}</strong> differed only by scheme, and{" "}
        <strong>{summary.flagged}</strong> are flagged: <strong>{summary.classes["path-diff"]}</strong> with a different
        path and <strong>{summary.classes.relative}</strong> quoting a relative path. <strong>{summary.classes["no-resource-url"]}</strong>{" "}
        carried no <code>resource.url</code> at all (mostly v1-body challenges) and <strong>{summary.classes.identifier}</strong>{" "}
        quoted a service name. A canonical host is not a mismatch, and no resource URL is not a wrong one.
      </p>

      <p className="board-note" data-quote-boundary>
        Seven path differences are one operator&apos;s subhost→API mapping (
        <code>*.hergertsynthora.com/service</code> → <code>api.hergertsynthora.com/v1/&lt;name&gt;</code>), so they are
        labelled canonical mappings rather than wrong sellers; <code>www.aurelianflo.com</code> was probed with a literal{" "}
        <code>:address</code> placeholder that the quote resolved, which is a probe artefact. Only{" "}
        <code>path-diff</code> and <code>relative</code> are flagged. The per-model description check is a different
        unit: the fleet&apos;s 20 of 457 routes are per-route work (#1625), not this one-path census sample.
      </p>

      <NamedHosts label="Canonical mappings" hosts={recorded.canonical_mapping_hosts} />
      <NamedHosts label="Other path differences" hosts={recorded.path_diff_other_hosts} />
      <NamedHosts label="Placeholder probe" hosts={recorded.placeholder_hosts} />
      <NamedHosts label="Relative path, different" hosts={recorded.relative_diff_path_hosts} />
      <NamedHosts label="Relative path, same" hosts={recorded.relative_same_path_hosts} />
      <NamedHosts label="Service identifier" hosts={recorded.identifier_hosts} />

      <div className="bs-quote-groups">
        {RESOURCE_QUOTE_CLASSES.map((cls) => (
          <ClassGroup key={cls} cls={cls} />
        ))}
      </div>

      <p className="board-note" data-quote-source>
        Source: R609&apos;s re-probe of 599 hosts from the R589 and R600 300-host samples at the recorded path/method;
        559 still answered 402. Committed capture{" "}
        <code>data/resource-quotes/r609-2026-12-18.capture.json</code> (sha256{" "}
        <code>{RESOURCE_QUOTE_CAPTURE.source_sha256.slice(0, 16)}…</code> of the source file). One probe per host, so the
        fleet&apos;s per-model routes are not in this sample.
      </p>
    </section>
  );
}
