/**
 * The property status on the published portfolio is a probe, not a typed string (#1245).
 *
 * On 2026-12-14 `https://mint402.xyz/` answered `200` while the portfolio rendered it as "no site yet".
 * The profile document was generated from a handwritten `state` field, so the page could not disagree
 * with its source even when its source disagreed with the wire. This module puts the HTTPS GET in the
 * build path: `state` is derived here, and a property that returns 200 while its line or state claims
 * there is no site fails the emit instead of shipping.
 *
 * Vocabulary of the derived `state`:
 *   - `live`    — the property URL answered HTTP 200;
 *   - `no-site` — DNS did not resolve, or the connection was refused/unreachable;
 *   - `down`    — it answered with another status, or failed some other way (timeout, TLS, 5xx).
 *
 * `declaredState` is kept beside a derived `state` only when the two differ, so the plan record is not
 * erased when the wire moves ahead of it (for example a property that is planned and resolves to nothing).
 */

/** Error codes that mean "there is no site to connect to", not "the site is broken". */
export const NO_SITE_CODES = Object.freeze([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

/** The claim a 200 property may not render anywhere in its profile line. */
export const NO_SITE_CLAIM = /\b(no site(?: yet)?|registered,?\s*no site|not yet published|nothing is served)\b/i;

export const PROBE_TIMEOUT_MS = 15_000;
const USER_AGENT = "paystage-profile-probe/1.0 (+https://paystage.xyz)";

/** What mint402's line must state now that it wraps as well as mints (#1245). */
export const WRAPPING_MODEL_PATTERNS = Object.freeze([
  { name: "uploaded or wrapped", pattern: /uploaded\s+or\s+wrapped/i },
  { name: "any seller", pattern: /any\s+seller/i },
  { name: "no affiliation", pattern: /no\s+affiliation/i },
]);

/**
 * Probe one property URL. Exported separately so tests can inject a fetch and never touch the network.
 * Never throws: a network failure is a status, which is the whole point of the module.
 */
export async function probeProperty(domain, { fetchImpl = globalThis.fetch, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const url = `https://${domain}/`;
  try {
    const res = await fetchImpl(url, {
      redirect: "follow",
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const status = Number(res.status);
    if (status === 200) return { domain, url, state: "live", httpStatus: 200, label: "live · 200" };
    return { domain, url, state: "down", httpStatus: status, label: `down · ${status}` };
  } catch (error) {
    const code = error?.cause?.code ?? error?.code ?? "";
    if (NO_SITE_CODES.includes(code)) {
      return { domain, url, state: "no-site", httpStatus: 0, label: "no site yet", code };
    }
    return { domain, url, state: "down", httpStatus: 0, label: `down · ${code || error?.name || "unreachable"}`, code };
  }
}

/** Probe every property in parallel. The result is a Map keyed by domain. */
export async function probeAllProperties(properties, options = {}) {
  const probes = new Map();
  await Promise.all(
    properties.map(async (entry) => {
      const domain = String(entry?.domain ?? "").trim().toLowerCase();
      if (!domain) return;
      probes.set(domain, await probeProperty(domain, options));
    }),
  );
  return probes;
}

/**
 * The contradiction the build must refuse: a property returns 200, while the profile still renders it
 * as having no site (its declared state is not live, or its one-liner/blocking says no site).
 * Returns a sentence, or `null` when the entry is consistent with the wire.
 */
export function contradictionOf(entry, probe) {
  if (!probe || probe.httpStatus !== 200) return null;
  const domain = String(entry?.domain ?? probe.domain ?? "property");
  const state = String(entry?.state ?? "").trim().toLowerCase();
  if (!/^live\b/.test(state)) {
    return `${domain} returned 200 but its state is "${entry?.state ?? "(missing)"}"`;
  }
  const text = [entry?.oneSentence, ...(Array.isArray(entry?.blocking) ? entry.blocking : [])]
    .filter((value) => typeof value === "string")
    .join(" ");
  const claim = NO_SITE_CLAIM.exec(text);
  if (claim) return `${domain} returned 200 but its line says "${claim[0]}"`;
  return null;
}

/**
 * Turn a generated profile source into the published document:
 *   - `state` comes from the probe, never the source;
 *   - `declaredState` is retained when it differs, so no plan fact is silently lost;
 *   - every 200 property is checked against its rendered line first, and any contradiction throws.
 *
 * Returns the exact object `apps/console/scripts/emit-profile-projects.mjs` writes to
 * `public/profile-projects.json` (and `scripts/check-published-profile.mjs` expects).
 */
export function deriveProfile(parsed, probes) {
  if (!Array.isArray(parsed?.properties)) {
    throw new Error("profile source has no properties array");
  }
  const byDomain = probes instanceof Map ? probes : new Map(Object.entries(probes ?? {}));
  const contradictions = [];
  const properties = [...parsed.properties]
    .map((entry) => {
      const domain = String(entry?.domain ?? "").trim().toLowerCase();
      const probe = byDomain.get(domain);
      if (!probe) throw new Error(`profile-projects: no probe result for ${domain || "(empty domain)"}`);
      const conflict = contradictionOf(entry, probe);
      if (conflict) contradictions.push(conflict);
      const declaredState = typeof entry.state === "string" ? entry.state : undefined;
      const next = { ...entry, state: probe.state };
      if (declaredState !== undefined && declaredState !== probe.state) next.declaredState = declaredState;
      else delete next.declaredState;
      return next;
    })
    .sort((a, b) => String(a.domain).localeCompare(String(b.domain)));

  if (contradictions.length) {
    throw new Error(
      `a property that returns 200 cannot render as "no site": ${contradictions.join("; ")}`,
    );
  }

  return {
    ...parsed,
    live: properties.filter((property) => property.state === "live").length,
    count: properties.length,
    statusSource: "build-time HTTPS probe (200 → live, DNS refusal → no-site, other → down)",
    properties,
    publishedFrom: "docs/state/profile-projects.json",
  };
}

/**
 * The wrapping model mint402's line must state (#1245): any dataset, uploaded or wrapped, any seller,
 * no affiliation. Returns the missing phrases, so a test or check can name what drifted.
 */
export function missingWrappingModel(entry) {
  const line = typeof entry?.oneSentence === "string" ? entry.oneSentence : "";
  return WRAPPING_MODEL_PATTERNS.filter(({ pattern }) => !pattern.test(line)).map(({ name }) => name);
}
