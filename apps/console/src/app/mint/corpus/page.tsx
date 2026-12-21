import type { Metadata } from "next";

import "../../landing.css";
import "./corpus.css";
import { corpusLicencePageData, type LicenceBlock } from "@/lib/mint/corpus-licence";

export const metadata: Metadata = {
  title: { absolute: "Corpus licence page — mint402" },
  description:
    "Per dataset in the mint402 corpus: the attribution statement, the licence link, the non-endorsement line where the licence requires one, and the share-alike notice where it applies.",
  alternates: { canonical: "https://mint402.xyz/corpus" },
  openGraph: {
    type: "website",
    url: "https://mint402.xyz/corpus",
    siteName: "mint402",
    title: "Corpus licence page — mint402",
    description:
      "Every dataset in the corpus with the attribution statement, licence link, non-endorsement line and share-alike notice its licence carries.",
  },
};

function AttributionRow({ block }: { block: LicenceBlock }) {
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
          <a href={attribution.providerLink}>{attribution.providerLink}</a>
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

function DatasetCard({ block }: { block: LicenceBlock }) {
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
        <a href={block.sourceUrl}>{block.sourceUrl}</a>
        {block.metadataUrl ? <a href={block.metadataUrl}>Catalogue record</a> : null}
      </p>

      <dl className="corpus-dl">
        <dt>Licence</dt>
        <dd>
          <strong>{block.licenceLabel}</strong>{" "}
          <code>{block.licenceId}</code>
          {block.licenceUrl ? (
            <>
              {" — "}
              <a href={block.licenceUrl} title={block.licenceUrl}>
                Open licence ↗
              </a>
            </>
          ) : (
            <span className="corpus-inline-note">
              No canonical licence URL is recorded in the allowlist for this id.
            </span>
          )}
        </dd>

        {block.licenceVersion ? (
          <>
            <dt>Version</dt>
            <dd>{block.licenceVersionSentence ?? block.licenceVersion}</dd>
          </>
        ) : null}

        {block.governingLaw ? (
          <>
            <dt>Governing law</dt>
            <dd>{block.governingLaw}</dd>
          </>
        ) : null}

        {block.governingLaw ? (
          <>
            <dt>Courts</dt>
            <dd>{block.courts ?? "No courts clause is stated in this licence."}</dd>
          </>
        ) : null}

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
        {block.provenance.providerAttributionReadAt
          ? ` · provider attribution read ${block.provenance.providerAttributionReadAt}`
          : ""}
      </p>
    </article>
  );
}

export default function CorpusLicencePage() {
  const data = corpusLicencePageData();
  return (
    <main className="lp">
      <div className="lp-wrap corpus-page">
        <header className="corpus-head">
          <p className="lp-eyebrow">MINT402 · CORPUS LICENCES</p>
          <h1 className="corpus-h1">What the corpus owes each dataset it carries.</h1>
          <p className="corpus-lede">
            Every dataset here was admitted by the licence field its catalogue publishes. This page states, per
            dataset, the attribution statement, the licence link, the non-endorsement line where the licence requires
            one, and the share-alike notice where it applies.
          </p>
          <ul className="corpus-meta">
            <li>Allowlist measured {data.measured ?? "not dated"}</li>
            <li>{data.blocks.length} datasets in wave one</li>
            <li>{data.admitted.length} admitted licence ids</li>
            <li>{data.refused.length} refused ids</li>
          </ul>
        </header>

        <section className="corpus-section" aria-labelledby="how-to-read">
          <h2 id="how-to-read">How the block is built</h2>
          <ul className="corpus-rules">
            <li>
              <strong>Attribution</strong> is the portal&rsquo;s own per-dataset <code>attribution</code> where it
              publishes one (Socrata), otherwise the licence&rsquo;s standard statement from the allowlist.{" "}
              <code>rights</code> is never used as attribution.
            </li>
            <li>
              <strong>Licence link</strong> comes from the allowlist entry&rsquo;s <code>licence_url</code> for the
              dataset&rsquo;s licence id — never from the portal&rsquo;s <code>license</code> text, which can be a
              pointer such as &ldquo;See Terms of Use&rdquo;.
            </li>
            <li>
              <strong>Non-endorsement</strong> is printed when the licence carries that condition (
              {data.nonEndorsementIds.length} admitted ids), and the block always says when the condition is absent.
            </li>
            <li>
              <strong>Share-alike</strong> is printed when the licence carries that condition (
              {data.shareAlikeIds.length} admitted id: {data.shareAlikeIds.join(", ")}). Any derivative database built
              from those rows must be offered under that licence.
            </li>
            <li>
              <strong>Open Government Licences</strong> are eight separate instruments: each block prints that
              jurisdiction&rsquo;s own attribution statement, version, governing law and courts.
            </li>
          </ul>
        </section>

        <section className="corpus-section" aria-labelledby="datasets">
          <h2 id="datasets">Datasets in the corpus</h2>
          <p className="corpus-section-intro">
            Wave one of the corpus: {data.blocks.length} datasets admitted by the catalogue&rsquo;s own licence field.
            Each block prints the attribution, licence link, non-endorsement line, share-alike notice and changes
            statement beside the source it describes.
          </p>
          <div className="corpus-cards">
            {data.blocks.map((block) => (
              <DatasetCard key={block.id} block={block} />
            ))}
          </div>
        </section>

        <section className="corpus-section" aria-labelledby="admitted-licences">
          <h2 id="admitted-licences">Admitted licences</h2>
          <p className="corpus-section-intro">
            The written allowlist the corpus admits by, measured {data.measured ?? "on the corpus snapshot date"}. A
            dataset whose licence field is absent or names a refused id is not in the corpus: it is reported as
            &ldquo;licence not stated&rdquo;.
          </p>
          <div className="corpus-table-wrap">
            <table className="corpus-table">
              <thead>
                <tr>
                  <th scope="col">Licence</th>
                  <th scope="col">Attribution</th>
                  <th scope="col">Non-endorsement</th>
                  <th scope="col">Share-alike</th>
                  <th scope="col">Other conditions</th>
                </tr>
              </thead>
              <tbody>
                {data.admitted.map((entry) => {
                  const url = entry.licence_url?.trim() || null;
                  const other = [
                    entry.conditions.sublicensable ? null : "No sublicensing",
                    entry.conditions.no_additional_restrictions ? "No extra terms" : null,
                  ].filter(Boolean);
                  return (
                    <tr key={entry.id}>
                      <td data-label="Licence">
                        <strong>{entry.label ?? entry.id}</strong>
                        <br />
                        <code>{entry.id}</code>
                        <br />
                        {url ? (
                          <a href={url}>Open licence ↗</a>
                        ) : (
                          <span className="corpus-no">No link recorded</span>
                        )}
                      </td>
                      <td data-label="Attribution">
                        {entry.conditions.attribution_required ? (
                          <span className="corpus-yes">Required</span>
                        ) : (
                          <span className="corpus-no">Not required</span>
                        )}
                      </td>
                      <td data-label="Non-endorsement">
                        {entry.conditions.no_endorsement ? (
                          <span className="corpus-yes">Line printed</span>
                        ) : (
                          <span className="corpus-no">—</span>
                        )}
                      </td>
                      <td data-label="Share-alike">
                        {entry.conditions.share_alike ? (
                          <span className="corpus-yes">Same-licence notice</span>
                        ) : (
                          <span className="corpus-no">—</span>
                        )}
                      </td>
                      <td data-label="Other conditions">
                        {other.length > 0 ? (
                          <span>{other.join(" · ")}</span>
                        ) : (
                          <span className="corpus-no">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="corpus-section" aria-labelledby="refused">
          <h2 id="refused">Refused and not stated</h2>
          <p className="corpus-section-intro">
            These licence fields are pointers or non-answers, not reuse licences. They are refused by the allowlist and
            never admitted, and a dataset with an absent field reports &ldquo;licence not stated&rdquo;.
          </p>
          <ul className="corpus-refused">
            {data.refused.map((entry) => (
              <li key={entry.id}>
                <code>{entry.id}</code> — {entry.report ?? "licence not stated"}: {entry.reason ?? "refused by the allowlist"}
              </li>
            ))}
            <li>
              <code>absent field</code> — licence not stated: {data.absentNote}
            </li>
          </ul>
          <p className="corpus-footnote">
            This page is a reading of the licence texts recorded in the allowlist on {data.measured ?? "the snapshot date"}.
            It is not legal advice and not a claim of compliance. The source data remains its publisher&rsquo;s; mint402
            prints metadata only and links the source.
          </p>
          <p className="corpus-footnote">
            <a href="/mint">← Back to mint402</a>
          </p>
        </section>
      </div>
    </main>
  );
}
