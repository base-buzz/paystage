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
 *   - **Licence link** comes from the allowlist entry's `licence_url` for the dataset's licence id —
 *     never from the portal's `license` text, which can be "See Terms of Use" (R418).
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
  licence_version?: string | null;
  licence_version_sentence?: string | null;
  governing_law?: string | null;
  courts?: string | null;
  courts_note?: string | null;
  licence_language?: string | null;
  licence_grant?: string | null;
  licence_url_status?: string | null;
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

/**
 * #1603/R442: the eight Open Government Licence ids are eight separate instruments, not one
 * "OGL v3.0". Their condition flags are shared; the version, governing law, courts, statement and
 * language are per id.
 */
export const OGL_ADMITTED = [
  "uk-ogl",
  "ca-ogl-lgo",
  "yk-oglyk",
  "ns-oglns",
  "nwt-tno",
  "ab-ogla",
  "bc-oglbc",
  "nb-oglnb",
] as const;

export const OGL_VERSIONS: Record<string, string> = {
  "uk-ogl": "3.0",
  "ca-ogl-lgo": "2.0",
  "yk-oglyk": "2.0",
  "ns-oglns": "1.1",
  "nwt-tno": "1.0",
  "ab-ogla": "2.2",
  "bc-oglbc": "2.0",
  "nb-oglnb": "2",
};

export const NWT_ENGLISH_STATEMENT =
  "Contains information licensed under the Open Government Licence Northwest Territories.";
export const NWT_FRENCH_STATEMENT =
  "Contient des renseignements visés par la licence du gouvernement ouvert des Territoires du Nord-Ouest.";
export const NWT_ENGLISH_HOST = "gnwt.ca";
export const NWT_FRENCH_HOST = "gov.nt.ca";

/** Offline guard for the eight OGL entries; see scripts/lib/mint402-corpus.mjs for the same rule. */
export function oglInstrumentProblems(
  allowlist: Pick<AllowlistDoc, "admitted" | "refused"> | { admitted?: AllowlistEntry[] } = ALLOWLIST,
): string[] {
  const problems: string[] = [];
  const admitted = Array.isArray(allowlist?.admitted) ? allowlist.admitted : [];
  const byId = new Map(admitted.filter((entry) => entry && typeof entry === "object").map((entry) => [entry.id, entry]));
  const statements = new Map<string, string>();
  const labels: string[] = [];

  for (const id of OGL_ADMITTED) {
    const entry = byId.get(id);
    if (!entry) {
      problems.push(`allowlist is missing OGL id ${id}`);
      continue;
    }
    for (const field of ["licence_version", "governing_law", "courts"] as const) {
      if (!(field in entry)) problems.push(`OGL id ${id} lacks ${field}`);
    }
    if (typeof entry.licence_version !== "string" || !entry.licence_version.trim()) {
      problems.push(`OGL id ${id} lacks a licence_version string`);
    } else if (entry.licence_version !== OGL_VERSIONS[id]) {
      problems.push(
        `OGL id ${id} licence_version ${JSON.stringify(entry.licence_version)} does not match the recorded ` +
          `version ${JSON.stringify(OGL_VERSIONS[id])}`,
      );
    }
    if (typeof entry.licence_version_sentence !== "string" || !entry.licence_version_sentence.trim()) {
      problems.push(`OGL id ${id} lacks licence_version_sentence (the sentence read from the licence URL)`);
    }
    if (typeof entry.governing_law !== "string" || !entry.governing_law.trim()) {
      problems.push(`OGL id ${id} lacks governing_law`);
    }
    if (id === "uk-ogl") {
      if (entry.courts !== null) {
        problems.push(`OGL id uk-ogl courts must be null (the UK licence states no courts clause)`);
      }
    } else if (typeof entry.courts !== "string" || !entry.courts.trim()) {
      problems.push(`OGL id ${id} lacks courts`);
    }
    if (typeof entry.licence_language !== "string" || !entry.licence_language.trim()) {
      problems.push(`OGL id ${id} lacks licence_language`);
    }

    if (typeof entry.label === "string" && entry.label.trim()) labels.push(entry.label.trim());
    const statement = typeof entry.standard_attribution === "string" ? entry.standard_attribution.trim() : "";
    if (!statement) {
      problems.push(`OGL id ${id} lacks standard_attribution`);
      continue;
    }
    statements.set(id, statement);
    if (id === "uk-ogl") {
      if (!statement.includes("v3.0")) {
        problems.push(`OGL id uk-ogl standard_attribution does not print "v3.0"`);
      }
    } else {
      if (/v3\.0/i.test(statement)) {
        problems.push(`non-UK OGL id ${id} standard_attribution labels it "v3.0": ${JSON.stringify(statement)}`);
      }
      if (/^contains public sector information licensed under the open government licence/i.test(statement)) {
        problems.push(`non-UK OGL id ${id} carries the UK standard_attribution`);
      }
    }
  }

  if (statements.size === OGL_ADMITTED.length && new Set(statements.values()).size === 1) {
    problems.push(`all eight OGL ids share one standard_attribution: ${JSON.stringify([...statements.values()][0])}`);
  }
  if (labels.length === OGL_ADMITTED.length && new Set(labels).size === 1) {
    problems.push(`all eight OGL ids share one label: ${JSON.stringify(labels[0])}`);
  }

  const nwt = byId.get("nwt-tno");
  if (nwt) {
    const statement = typeof nwt.standard_attribution === "string" ? nwt.standard_attribution.trim() : "";
    const url = typeof nwt.licence_url === "string" ? nwt.licence_url : "";
    const language = typeof nwt.licence_language === "string" ? nwt.licence_language.toLowerCase() : "";
    const english = statement === NWT_ENGLISH_STATEMENT;
    const french = statement === NWT_FRENCH_STATEMENT;
    if (!english && !french) {
      problems.push(
        `OGL id nwt-tno standard_attribution is neither the English GNWT sentence nor the French served ` +
          `sentence: ${JSON.stringify(statement)}`,
      );
    }
    if (english) {
      if (language !== "en") {
        problems.push(`OGL id nwt-tno carries the English statement but licence_language is ${JSON.stringify(nwt.licence_language)}`);
      }
      if (!url.includes(NWT_ENGLISH_HOST)) {
        problems.push(
          `OGL id nwt-tno carries the English statement but licence_url ${JSON.stringify(url)} is not the ` +
            `English ${NWT_ENGLISH_HOST} page — an English statement is refused while the only licence text is French`,
        );
      }
    }
    if (french) {
      if (language !== "fr") {
        problems.push(`OGL id nwt-tno carries the French statement but licence_language is ${JSON.stringify(nwt.licence_language)}`);
      }
      if (!url.includes(NWT_FRENCH_HOST)) {
        problems.push(`OGL id nwt-tno carries the French statement but licence_url ${JSON.stringify(url)} is not the French ${NWT_FRENCH_HOST} page`);
      }
    }
  }
  return problems;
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
  licenceVersion: string | null;
  licenceVersionSentence: string | null;
  governingLaw: string | null;
  courts: string | null;
  licenceLanguage: string | null;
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
    licenceLabel: entry.label ?? source.licence?.licenceLabel ?? entry.id,
    licenceUrl: licenceUrlFor(entry),
    licenceVersion: cleanText(entry.licence_version),
    licenceVersionSentence: cleanText(entry.licence_version_sentence),
    governingLaw: cleanText(entry.governing_law),
    courts: cleanText(entry.courts),
    licenceLanguage: cleanText(entry.licence_language),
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
 * must resolve to an admitted allowlist entry, every source whose licence requires attribution must
 * have a structured `licence_url` (never a link parsed out of prose), and every block must carry the
 * attribution statement and the applicable condition lines.
 */
export function validateLicencePageData(data: CorpusLicencePageData = corpusLicencePageData()): LicenceBlockProblems {
  const problems: string[] = [];
  if (data.blocks.length === 0) problems.push("corpus licence page has no datasets");
  for (const block of data.blocks) {
    if (!block.licenceId) problems.push(`${block.id}: licence id is missing`);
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
  if (data.shareAlikeIds.length === 0) {
    problems.push("no admitted licence carries the share-alike condition; the shared notice would never render");
  }
  if (data.nonEndorsementIds.length === 0) {
    problems.push("no admitted licence carries the non-endorsement condition; the line would never render");
  }
  problems.push(...oglInstrumentProblems({ admitted: data.admitted, refused: data.refused }));
  return { problems };
}
