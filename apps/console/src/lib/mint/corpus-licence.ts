import allowlistJson from "../../../../../data/mint402-corpus/licence-allowlist.json";
import providerAttributionsJson from "../../../../../data/mint402-corpus/provider-attributions.json";
import waveOneJson from "../../../../../docs/state/mint402-corpus-wave-one.json";

/**
 * The corpus licence block (#1303), built from the committed allowlist and wave-one corpus.
 *
 * One rule decides every field, and it never guesses:
 *
 *   - **Attribution** is the provider's own `attribution` field when the portal publishes one (Socrata
 *     `/api/views/{id}.json`), otherwise the licence's standard statement from the allowlist. `rights`
 *     is never used as attribution (R409). A public-domain licence that does not require attribution
 *     still prints the provider's credit when the portal supplies one, labelled as not required.
 *   - **Licence line** is the allowlist entry's label plus its `licence_url` for the dataset's licence
 *     id — never the portal's `license` title or text, which can be "See Terms of Use" (R418).
 *   - **Changes** states what the corpus did to the data (none / reformatted / subset); the corpus
 *     reads the dataset, it does not alter it.
 *   - **Non-endorsement** is printed when the licence carries that condition (10 of 23 admitted ids).
 *   - **Share-alike** is printed when the licence carries that condition (1 of 23: CC-BY-SA-4.0).
 *   - **Sublicensable** and **no-additional-restrictions** are printed beside the block when they apply,
 *     because a buyer's resale licence and our own terms turn on them (R397).
 *
 * This is a reading of the licence texts (2026-12-15), not legal advice and not a claim of compliance.
 */

export type LicenceConditions = {
  attribution_required: boolean;
  share_alike: boolean;
  sublicensable: boolean;
  no_endorsement: boolean;
  no_additional_restrictions: boolean;
};

export type AllowlistEntry = {
  id: string;
  label?: string;
  source?: string;
  rows?: number;
  condition?: string;
  conditions: LicenceConditions;
  standard_attribution: string | null;
  licence_url?: string | null;
  licence_url_source?: string | null;
  licence_url_checked?: string | null;
};

export type AllowlistRefusal = {
  id: string;
  source?: string;
  rows?: number;
  reason?: string;
  report?: string;
};

export type AllowlistDoc = {
  schema?: number;
  measured?: string;
  note?: string;
  counts?: Record<string, unknown>;
  admitted: AllowlistEntry[];
  refused: AllowlistRefusal[];
  absent?: { field?: string; rows?: number; records?: number; reason?: string; report?: string };
  licence_url_note?: string;
};

export type CorpusSource = {
  id: string;
  portal: string;
  engine: string;
  title: string;
  url: string;
  shape: string;
  dataset?: { id?: string; name?: string; title?: string; metadataUrl?: string };
  resourceName?: string | null;
  licence: {
    field: string;
    value: string | null;
    title?: string | null;
    fieldUrl?: string | null;
    readFrom?: string;
    admitted?: boolean;
    matchedId?: string | null;
    licenceLabel?: string | null;
  };
};

export type CorpusArtefact = {
  schemaVersion?: number;
  row?: string;
  wave?: string;
  scannedAt?: string;
  measured?: string;
  allowlist?: Record<string, unknown>;
  sources: CorpusSource[];
};

export type ProviderAttribution = {
  portal?: string;
  engine?: string;
  fieldUrl?: string | null;
  attribution?: string | null;
  attributionLink?: string | null;
  readAt?: string;
  note?: string;
};

export type ProviderAttributionsDoc = {
  schema?: number;
  row?: string;
  measured?: string;
  rule?: string;
  sources: Record<string, ProviderAttribution>;
};

export const ALLOWLIST = allowlistJson as unknown as AllowlistDoc;
export const PROVIDER_ATTRIBUTIONS = providerAttributionsJson as unknown as ProviderAttributionsDoc;
export const WAVE_ONE = waveOneJson as unknown as CorpusArtefact;

/** The safe display line for a licence with a non-endorsement condition. */
export const NON_ENDORSEMENT_NOTICE =
  "Not endorsed by the Information Provider. This licence does not grant any right to use the Information in a way that suggests official status or that the Information Provider and/or Licensor endorses you or your use of the Information.";

/** The display line for the one admitted share-alike licence. */
export const SHARE_ALIKE_NOTICE =
  "Share-alike: if you remix, transform, or build upon this material, you must distribute your contributions under the same licence as the original. Any derivative database built from these rows must be offered under that licence.";

/** The display line for the CC-family no-additional-restrictions clause. */
export const NO_ADDITIONAL_RESTRICTIONS_NOTICE =
  "No additional restrictions: you may not apply legal terms or technological measures that legally restrict others from doing anything the licence permits.";

/** The display line for the two non-sublicensable admitted ids. */
export const NO_SUBLICENSE_NOTICE =
  "Not sublicensable: this licence forbids sublicensing the database or material.";

/** What this page did to the data, for the changes indication the licences ask for. */
export const CHANGES_STATEMENT =
  "None — this page prints the dataset's metadata and links the source; it does not alter the data.";

const HTTP_URL = /^https?:\/\//i;

function cleanUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return HTTP_URL.test(trimmed) ? trimmed : null;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function allowlistEntry(id: string | null | undefined, allowlist: AllowlistDoc = ALLOWLIST): AllowlistEntry | null {
  if (!id) return null;
  return (allowlist.admitted ?? []).find((entry) => entry.id === id) ?? null;
}

export function licenceUrlFor(entry: AllowlistEntry | null): string | null {
  return cleanUrl(entry?.licence_url);
}

export type AttributionSource = "provider" | "licence_standard" | "not_required";

export type AttributionBlock = {
  required: boolean;
  text: string | null;
  source: AttributionSource;
  providerLink: string | null;
};

export type LicenceBlock = {
  id: string;
  title: string;
  portal: string;
  engine: string;
  shape: string;
  sourceUrl: string;
  metadataUrl: string | null;
  licenceId: string | null;
  licenceLabel: string;
  licenceUrl: string | null;
  licenceField: { name: string; value: string | null; fieldUrl: string | null };
  attribution: AttributionBlock;
  nonEndorsement: string | null;
  shareAlike: string | null;
  sublicensable: string | null;
  noAdditionalRestrictions: string | null;
  changes: string;
  conditions: LicenceConditions | null;
  provenance: {
    licenceReadAt: string | null;
    providerAttributionReadAt: string | null;
    providerAttributionNote: string | null;
  };
};

/**
 * The attribution rule in one function: provider statement if the portal supplied one, else the
 * licence's standard statement when attribution is required, else an explicit "not required".
 */
export function attributionFor(
  entry: AllowlistEntry,
  provider: ProviderAttribution | null | undefined,
): AttributionBlock {
  const providerText = cleanText(provider?.attribution);
  const required = entry.conditions.attribution_required;
  if (providerText) {
    return {
      required,
      text: providerText,
      source: "provider",
      providerLink: cleanUrl(provider?.attributionLink),
    };
  }
  if (required) {
    return {
      required,
      text: cleanText(entry.standard_attribution),
      source: "licence_standard",
      providerLink: null,
    };
  }
  return { required: false, text: null, source: "not_required", providerLink: null };
}

export function nonEndorsementNoticeFor(entry: AllowlistEntry): string | null {
  return entry.conditions.no_endorsement ? NON_ENDORSEMENT_NOTICE : null;
}

export function shareAlikeNoticeFor(entry: AllowlistEntry): string | null {
  if (!entry.conditions.share_alike) return null;
  return `${SHARE_ALIKE_NOTICE} This dataset's licence is ${entry.label ?? entry.id}.`;
}

export function buildLicenceBlock(
  source: CorpusSource,
  {
    allowlist = ALLOWLIST,
    providerAttributions = PROVIDER_ATTRIBUTIONS,
  }: { allowlist?: AllowlistDoc; providerAttributions?: ProviderAttributionsDoc } = {},
): LicenceBlock {
  const licenceId = cleanText(source.licence?.value);
  const entry = allowlistEntry(licenceId, allowlist);
  if (!entry) {
    throw new Error(
      `corpus source ${source.id} has licence ${JSON.stringify(licenceId)} which is not on the admitted allowlist`,
    );
  }
  const provider = source.id ? providerAttributions.sources?.[source.id] ?? null : null;
  return {
    id: source.id,
    title: source.title,
    portal: source.portal,
    engine: source.engine,
    shape: source.shape,
    sourceUrl: source.url,
    metadataUrl: cleanUrl(source.dataset?.metadataUrl) ?? cleanUrl(source.licence?.fieldUrl),
    licenceId: entry.id,
    licenceLabel: entry.label ?? entry.id,
    licenceUrl: licenceUrlFor(entry),
    licenceField: {
      name: source.licence?.field ?? (source.engine === "Socrata" ? "licenseId" : "license_id"),
      value: licenceId,
      fieldUrl: cleanUrl(source.licence?.fieldUrl),
    },
    attribution: attributionFor(entry, provider),
    nonEndorsement: nonEndorsementNoticeFor(entry),
    shareAlike: shareAlikeNoticeFor(entry),
    sublicensable: entry.conditions.sublicensable === false ? NO_SUBLICENSE_NOTICE : null,
    noAdditionalRestrictions:
      entry.conditions.no_additional_restrictions === true ? NO_ADDITIONAL_RESTRICTIONS_NOTICE : null,
    changes: CHANGES_STATEMENT,
    conditions: entry.conditions,
    provenance: {
      licenceReadAt: cleanText(provider?.readAt) ?? cleanText(allowlist.measured) ?? null,
      providerAttributionReadAt: cleanText(provider?.readAt),
      providerAttributionNote: cleanText(provider?.note),
    },
  };
}

export type CorpusLicencePageData = {
  measured: string | null;
  scannedAt: string | null;
  blocks: LicenceBlock[];
  admitted: AllowlistEntry[];
  refused: AllowlistRefusal[];
  absentNote: string;
  shareAlikeIds: string[];
  nonEndorsementIds: string[];
  sublicensableIds: string[];
  noAdditionalRestrictionsIds: string[];
};

export function corpusLicencePageData({
  allowlist = ALLOWLIST,
  artefact = WAVE_ONE,
  providerAttributions = PROVIDER_ATTRIBUTIONS,
}: {
  allowlist?: AllowlistDoc;
  artefact?: CorpusArtefact;
  providerAttributions?: ProviderAttributionsDoc;
} = {}): CorpusLicencePageData {
  const blocks = (artefact.sources ?? []).map((source) =>
    buildLicenceBlock(source, { allowlist, providerAttributions }),
  );
  const admitted = allowlist.admitted ?? [];
  return {
    measured: cleanText(allowlist.measured),
    scannedAt: cleanText(artefact.scannedAt),
    blocks,
    admitted,
    refused: allowlist.refused ?? [],
    absentNote: cleanText(allowlist.absent?.reason) ?? "the licence field is absent",
    shareAlikeIds: admitted.filter((entry) => entry.conditions.share_alike).map((entry) => entry.id),
    nonEndorsementIds: admitted.filter((entry) => entry.conditions.no_endorsement).map((entry) => entry.id),
    sublicensableIds: admitted.filter((entry) => entry.conditions.sublicensable === false).map((entry) => entry.id),
    noAdditionalRestrictionsIds: admitted
      .filter((entry) => entry.conditions.no_additional_restrictions)
      .map((entry) => entry.id),
  };
}

export type LicenceBlockProblems = { problems: string[] };

/**
 * Guard for the page's data. Exercised by the test and usable from a script: every wave-one source
 * must resolve to an admitted allowlist entry, every admitted id whose licence requires attribution
 * must have a structured `licence_url` (never a link parsed out of prose), and every block must carry
 * its three parts — attribution, licence name + URL, changes — plus the applicable condition lines.
 */
export function validateLicencePageData(data: CorpusLicencePageData = corpusLicencePageData()): LicenceBlockProblems {
  const problems: string[] = [];
  if (data.blocks.length === 0) problems.push("corpus licence page has no datasets");
  for (const block of data.blocks) {
    if (!block.licenceId) problems.push(`${block.id}: licence id is missing`);
    if (!block.licenceLabel) problems.push(`${block.id}: licence name is missing`);
    if (!block.changes?.trim()) problems.push(`${block.id}: changes statement is missing`);
    if (!block.conditions) problems.push(`${block.id}: conditions are not computed`);
    if (block.attribution.required && !block.attribution.text) {
      problems.push(`${block.id}: licence requires attribution but the block has no statement`);
    }
    if (block.attribution.required && !block.licenceUrl) {
      problems.push(`${block.id}: licence ${block.licenceId} requires attribution but has no licence_url`);
    }
    if (block.conditions?.no_endorsement && !block.nonEndorsement) {
      problems.push(`${block.id}: no_endorsement is true but the block prints no line`);
    }
    if (block.conditions?.share_alike && !block.shareAlike) {
      problems.push(`${block.id}: share_alike is true but the block prints no notice`);
    }
    if (block.conditions && !block.conditions.share_alike && block.shareAlike) {
      problems.push(`${block.id}: share-alike notice printed for a licence without the condition`);
    }
    if (block.conditions && !block.conditions.no_endorsement && block.nonEndorsement) {
      problems.push(`${block.id}: non-endorsement line printed for a licence without the condition`);
    }
    if (block.attribution.source === "provider" && !block.attribution.text) {
      problems.push(`${block.id}: provider attribution source is set with no text`);
    }
  }
  for (const entry of data.admitted) {
    if (entry.conditions.attribution_required && !licenceUrlFor(entry)) {
      problems.push(`${entry.id}: licence requires attribution but has no licence_url`);
    }
  }
  if (data.shareAlikeIds.length === 0) {
    problems.push("no admitted licence carries the share-alike condition; the shared notice would never render");
  }
  if (data.nonEndorsementIds.length === 0) {
    problems.push("no admitted licence carries the non-endorsement condition; the line would never render");
  }
  return { problems };
}
