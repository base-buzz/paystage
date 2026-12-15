import { Fragment } from "react";

import type { LicenceBlock } from "@/lib/mint/corpus-licence";

/** A short id is shown only when the licence label does not already name it (avoids `PDDL PDDL`). */
function labelNamesId(label: string, id: string | null): boolean {
  if (!id) return false;
  return label
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter(Boolean)
    .includes(id.toLowerCase());
}

/** Give long URLs a break opportunity after each `/` while keeping the URL intact for copy and href. */
function BreakableUrl({ url }: { url: string }) {
  const parts = url.split(/(?<=\/)/);
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part}
          {index < parts.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </>
  );
}

/** The per-dataset licence block (#1322): credit, licence name + URL, and the changes statement. */
export function AttributionRow({ block }: { block: LicenceBlock }) {
  const attribution = block.attribution;
  if (attribution.source === "not_required") {
    return <dd className="corpus-muted">Not required by this licence.</dd>;
  }
  return (
    <dd>
      {attribution.text}
      {attribution.providerLink ? (
        <>
          {" "}
          <a href={attribution.providerLink}>
            <BreakableUrl url={attribution.providerLink} />
          </a>
        </>
      ) : null}
      <span className="corpus-inline-note">
        {attribution.source === "provider"
          ? `Provider statement read from ${block.portal} metadata${
              attribution.required ? "" : " — the licence does not require attribution, but the portal supplies this credit"
            }.`
          : `Licence standard statement — ${block.portal} carries no per-dataset attribution field.`}
      </span>
    </dd>
  );
}

export function CorpusDatasetCard({ block }: { block: LicenceBlock }) {
  return (
    <article className="corpus-card" id={block.id} aria-labelledby={`${block.id}-title`}>
      <div className="corpus-card-top">
        <p className="corpus-card-id">
          {block.id} · {block.portal} · {block.engine}
        </p>
        <span className="corpus-card-shape">{block.shape}</span>
      </div>
      <h3 id={`${block.id}-title`}>{block.title}</h3>
      <p className="corpus-card-links">
        <a href={block.sourceUrl}>
          <BreakableUrl url={block.sourceUrl} />
        </a>
        {block.metadataUrl ? <a href={block.metadataUrl}>Catalogue record</a> : null}
      </p>

      <dl className="corpus-dl">
        <dt>Licence</dt>
        <dd>
          <strong>{block.licenceLabel}</strong>
          {labelNamesId(block.licenceLabel, block.licenceId) ? null : (
            <>
              {" · "}
              <code>{block.licenceId}</code>
            </>
          )}
          {block.licenceUrl ? (
            <>
              {" ("}
              <a href={block.licenceUrl} title={block.licenceUrl}>
                <BreakableUrl url={block.licenceUrl} />
              </a>
              {")"}
            </>
          ) : (
            <span className="corpus-inline-note">
              No canonical licence URL is recorded in the allowlist for this id.
            </span>
          )}
        </dd>

        <dt>Attribution</dt>
        <AttributionRow block={block} />

        <dt>Non-endorsement</dt>
        <dd>
          {block.nonEndorsement ? (
            <span className="corpus-notice">{block.nonEndorsement}</span>
          ) : (
            <span className="corpus-muted">No non-endorsement condition in this licence.</span>
          )}
        </dd>

        <dt>Share-alike</dt>
        <dd>
          {block.shareAlike ? (
            <span className="corpus-notice corpus-notice-share">{block.shareAlike}</span>
          ) : (
            <span className="corpus-muted">No share-alike condition in this licence.</span>
          )}
        </dd>

        {block.sublicensable ? (
          <>
            <dt>Sublicensing</dt>
            <dd>
              <span className="corpus-notice">{block.sublicensable}</span>
            </dd>
          </>
        ) : null}

        {block.noAdditionalRestrictions ? (
          <>
            <dt>Additional restrictions</dt>
            <dd>
              <span className="corpus-notice">{block.noAdditionalRestrictions}</span>
            </dd>
          </>
        ) : null}

        <dt>Changes</dt>
        <dd>{block.changes}</dd>
      </dl>

      <p className="corpus-card-foot">
        Licence field read from {block.engine}{" "}
        <code>
          {block.licenceField.name} = {block.licenceField.value}
        </code>
        {block.provenance.providerAttributionReadAt ? (
          <>
            {" · provider attribution read "}
            <span className="corpus-nowrap">{block.provenance.providerAttributionReadAt}</span>
          </>
        ) : null}
      </p>
    </article>
  );
}
