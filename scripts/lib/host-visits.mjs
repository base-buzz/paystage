/**
 * The three visit states a priced host can be in (#795 / R137).
 *
 * R137 found the observatory's single `live` boolean carrying two different facts at once: whether a
 * host was ever **visited**, and what the visit **measured**. Of 1,691 not-live hosts in the capture,
 * 1,260 had no check date at all — they were never visited — while not one of the 3,401 live hosts
 * lacked a check date. A boolean that is both "no visit" and "a verdict" cannot be read or corrected.
 *
 * This module keeps them apart and is the pure, offline half of the record:
 *
 *   confirmed          a listed path (or the observatory's own check) answered a priced/challenge
 *                      status — a 402 whose amount we could read, or `valid x402 v1/v2 terms`;
 *   visited-unpriced   a listed path was called and either answered without a readable price
 *                      (200/400/401/402-without-terms/…) or did not answer at all (timeout, DNS, TLS);
 *   never-visited      no listed path has ever been called. This survives as a state: no probe, a
 *                      failed probe and a 404 are three different findings and never collapse.
 *
 * Every row also carries the **last status seen** — code, URL and date where they exist, and the
 * exact failure kind where they do not. A timeout, a DNS failure, a TLS refusal and an HTTP status are
 * recorded as themselves; the record stores `null` for a code it never saw rather than inventing one.
 *
 * The observatory publishes `checkedAt` and `verifiedBy` per host (e.g. `HTTP 404 instead of 402`,
 * `timed out after 8000 ms`). Those are a recorded visit and can be split into the three states without
 * a new request; the URL it called is **not** published, so it stays `null`. Our own probes supply a
 * URL. "Never invent a status" is enforced by keeping `null` and the note beside every unknown.
 */

/** The exact three states. Order is the report's order. */
export const VISIT_STATES = ["confirmed", "visited-unpriced", "never-visited"];

/** Failure kinds a probe can record, in report order. `http` means a status answered. */
export const PROBE_FAILURE_KINDS = ["timeout", "dns", "tls", "network", "other"];

const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
const isInteger = (value) => Number.isInteger(value);

/** Micro-USD per USD (USDC carries six decimals). */
export const MICRO_USD_PER_USD = 1_000_000;

/** A host is priced when the listings row carries a price at all, from either source. */
export function isPricedRow(row) {
  return (
    (typeof row?.cheapestUsd === "number" && Number.isFinite(row.cheapestUsd)) ||
    (typeof row?.minPriceUsd === "number" && Number.isFinite(row.minPriceUsd))
  );
}

/**
 * Split the observatory's `verifiedBy` string into the finding it actually recorded.
 *
 * The vocabulary is the observatory's, not ours: `valid x402 v2 terms` is a readable challenge,
 * `HTTP 404 instead of 402` is an HTTP status, `timed out after 8000 ms` is a timeout, and the
 * `getaddrinfo ENOTFOUND` / certificate rows keep their kind. Anything else is `other` with the note
 * kept — never rounded into a neighbour.
 */
export function parseObservatoryStatus(verifiedBy) {
  const text = String(verifiedBy ?? "").trim();
  if (/^valid x402/i.test(text)) return { code: 402, kind: "priced-402", note: null };
  const http = /^HTTP\s+(\d{3})\b/i.exec(text);
  if (http) return { code: Number(http[1]), kind: "http", note: text };
  if (/^402 without readable/i.test(text)) return { code: 402, kind: "http", note: text };
  if (/timed out/i.test(text)) return { code: null, kind: "timeout", note: text };
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(text)) return { code: null, kind: "dns", note: text };
  if (/CERT|SSL|TLS|EPROTO|handshake|certificate|altnames/i.test(text)) return { code: null, kind: "tls", note: text };
  if (text === "" || text === "null" || text === "undefined") return { code: null, kind: "unknown", note: null };
  return { code: null, kind: "other", note: text };
}

/**
 * Classify a recorded fetch failure. Status wins: a 404 answered, so it is `http` even though the
 * legacy wrapper called it `not_found`. Only a request that received no status can be a timeout / DNS
 * / TLS / network finding.
 */
export function classifyProbeFailure(result) {
  if (isInteger(result?.status)) return "http";
  const outcome = String(result?.outcome ?? "");
  if (outcome === "timeout") return "timeout";
  const text = String(result?.error ?? "");
  const code = String(result?.errorCode ?? "");
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(`${code} ${text}`)) return "dns";
  if (/CERT|SSL|TLS|EPROTO|handshake|certificate|altnames|UNABLE_TO_VERIFY/i.test(`${code} ${text}`)) return "tls";
  if (outcome === "" && text === "") return "other";
  return "network";
}

/**
 * The observation a probe makes of one host, kept whole.
 *
 * `code` is the HTTP status when one answered and `null` when none did. `kind` says which finding it
 * is: `priced-402` for a readable challenge, `http` for any other status, or one of the failure kinds.
 * `url` is the listed path that was actually called — never the host root.
 */
export function probeLastStatus(probe) {
  if (!probe) return null;
  const status = isInteger(probe.status) ? probe.status : null;
  const amounts = Array.isArray(probe.challenge?.amountsMicroUsd) ? probe.challenge.amountsMicroUsd : [];
  const priced = status === 402 && amounts.some((amount) => isInteger(amount) && amount >= 0);
  let kind;
  let note = null;
  if (priced) {
    kind = "priced-402";
  } else if (status !== null) {
    kind = "http";
    if (status === 402) note = "402 without a readable amount";
  } else {
    kind = classifyProbeFailure(probe);
    if (probe.error) note = String(probe.error).slice(0, 200);
  }
  return {
    code: status,
    url: typeof probe.url === "string" && probe.url !== "" ? probe.url : null,
    date: isDate(probe.readOn) ? probe.readOn.slice(0, 10) : null,
    kind,
    note,
  };
}

/** The observatory's visit, from a listings row. `url` stays null: the observatory publishes no URL. */
export function observatoryLastStatus(row) {
  if (!isDate(row?.checkedAt)) return null;
  const parsed = parseObservatoryStatus(row?.verifiedBy);
  return {
    code: parsed.code,
    url: null,
    date: row.checkedAt.slice(0, 10),
    kind: parsed.kind,
    note: parsed.note,
  };
}

/**
 * The state a row is in, from whichever evidence exists.
 *
 * `probe` (a capture target's probe) outranks the observatory record because it is newer and names the
 * URL. A target with no probe is `never-visited` — the listed path could not be resolved, and saying
 * "unreachable" instead would be a finding we did not make.
 */
export function deriveVisitState({ row, probe, hasListedPath }) {
  if (probe) {
    const status = probeLastStatus(probe);
    return status?.kind === "priced-402" ? "confirmed" : "visited-unpriced";
  }
  if (isDate(row?.checkedAt)) return row?.live === true ? "confirmed" : "visited-unpriced";
  if (hasListedPath === true) return "never-visited";
  return "never-visited";
}

/**
 * Derive the complete visit record for every priced host from two committed inputs:
 *
 *   - `listings` — the observatory capture: price, `live`, `checkedAt`, `verifiedBy`;
 *   - `capture`  — R137's raw probes of the hosts that had no check date.
 *
 * Every priced row appears exactly once. A row that was never checked and could not be probed at a
 * listed path stays `never-visited` with the reason, rather than acquiring a state it did not earn.
 */
export function deriveProviderVisits({ capture, listings }) {
  if (!capture || !Array.isArray(capture.targets)) throw new Error("host-visits: the capture has no targets");
  if (!listings || !Array.isArray(listings.listings)) throw new Error("host-visits: the listings capture has no rows");

  const captureByHost = new Map();
  for (const target of capture.targets) {
    if (captureByHost.has(target.host)) throw new Error(`host-visits: duplicate capture target ${target.host}`);
    captureByHost.set(target.host, target);
  }

  const captureDate = isDate(listings.generatedAt) ? listings.generatedAt.slice(0, 10) : null;
  const providers = [];
  const seen = new Set();
  const byStatus = {};
  const byErrorKind = {};
  let probesAttempted = 0;
  let answered402 = 0;
  let answeredPriced = 0;
  let answeredOther = 0;
  let errors = 0;

  for (const row of listings.listings) {
    if (!isPricedRow(row)) continue;
    const host = String(row.host ?? "");
    if (seen.has(host)) throw new Error(`host-visits: duplicate priced host ${host}`);
    seen.add(host);
    const target = captureByHost.get(host) ?? null;
    const probe = target?.probe ?? null;
    const listedPath = target?.listedPath?.url ?? target?.listedPath?.path ?? null;
    const visitState = deriveVisitState({ row, probe, hasListedPath: listedPath !== null });
    if (visitState === "never-visited" && probe) {
      throw new Error(`host-visits: ${host} was probed but derives never-visited`);
    }

    let lastStatus = null;
    let origin = "observatory-unchecked";
    if (probe) {
      lastStatus = probeLastStatus(probe);
      origin = "probe";
      probesAttempted += 1;
      if (isInteger(probe.status)) {
        byStatus[String(probe.status)] = (byStatus[String(probe.status)] ?? 0) + 1;
        if (probe.status === 402) {
          answered402 += 1;
          if (lastStatus.kind === "priced-402") answeredPriced += 1;
        }
        /**
         * **The buckets must partition, not overlap.** A 402 whose amount could not be read was counted as both
         * `answered402` and `answeredOther`, so the summary read 899 + 54 + 8 = 961 against 959 probes — a guard line
         * that does not add up is how a number stops being checkable. Only a non-402 counts as "answered unpriced" here;
         * the unreadable 402s stay inside `answered402` and are named by `answeredPriced`.
         */
        if (probe.status !== 402) answeredOther += 1;
      } else {
        errors += 1;
        const kind = lastStatus.kind;
        byErrorKind[kind] = (byErrorKind[kind] ?? 0) + 1;
      }
    } else if (isDate(row.checkedAt)) {
      lastStatus = observatoryLastStatus(row);
      origin = "observatory";
    }

    const price =
      typeof row.cheapestUsd === "number" && Number.isFinite(row.cheapestUsd)
        ? row.cheapestUsd
        : Number(row.minPriceUsd);
    providers.push({
      host,
      priceUsd: price,
      priceText: `$${price}`,
      priceDate: isDate(row.cheapestUsdAt) ? row.cheapestUsdAt.slice(0, 10) : captureDate,
      visitState,
      origin,
      lastStatus,
      /** The listed path the record carries, or the one R137 called. Never the root. */
      listedPath,
      /** The observatory's record date, kept so the visit state cannot be read as a price date. */
      checkedOn: isDate(row.checkedAt) ? row.checkedAt.slice(0, 10) : null,
      /** Present only on a host that stayed never-visited: no listed path was available to call. */
      neverVisitedReason:
        visitState === "never-visited"
          ? target?.listedPath
            ? "a listed path was resolved but no probe was recorded"
            : target
              ? "the hosted pages listed no path to call"
              : "no listed path exists in the committed provider record"
          : null,
    });
  }

  /** A capture target whose host is absent from the priced listings is a capture error, not a row. */
  for (const target of capture.targets) {
    if (!seen.has(target.host)) throw new Error(`host-visits: capture target ${target.host} is not a priced host`);
  }

  const countState = (state) => providers.filter((provider) => provider.visitState === state).length;
  return {
    schema: "paystage-provider-visits/v1",
    sampledOn: isDate(capture.sampledOn) ? capture.sampledOn.slice(0, 10) : null,
    source: capture.source ?? null,
    population: {
      priced: providers.length,
      confirmed: countState("confirmed"),
      visitedUnpriced: countState("visited-unpriced"),
      neverVisited: countState("never-visited"),
      probed: providers.filter((provider) => provider.origin === "probe").length,
      probesAttempted,
      answered402,
      answeredPriced,
      answeredOther,
      errors,
      byStatus,
      byErrorKind,
    },
    providers,
  };
}

/**
 * Re-derive everything and return every reason the record is unsupportable. Kept exported so a fixture
 * can prove each refusal without another party's host.
 */
export function auditProviderVisits(record, capture, listings) {
  const problems = [];
  if (!record || typeof record !== "object") return ["the visit record is not an object"];
  if (record.schema !== "paystage-provider-visits/v1") {
    problems.push(`schema is "${record.schema}", expected paystage-provider-visits/v1`);
  }
  const providers = Array.isArray(record.providers) ? record.providers : [];
  if (providers.length === 0) problems.push("the visit record has no providers");
  if (!isDate(record.sampledOn)) problems.push("the visit record has no sampledOn date");

  const hosts = new Set();
  const stateCount = { confirmed: 0, "visited-unpriced": 0, "never-visited": 0 };
  let probed = 0;
  for (const provider of providers) {
    const where = provider.host ?? "no host";
    if (typeof provider.host !== "string" || provider.host.trim() === "") problems.push("a provider has no host");
    if (hosts.has(provider.host)) problems.push(`${where}: duplicate host`);
    hosts.add(provider.host);
    if (!VISIT_STATES.includes(provider.visitState)) {
      problems.push(`${where}: visitState is "${provider.visitState}", expected one of ${VISIT_STATES.join(" / ")}`);
      continue;
    }
    stateCount[provider.visitState] += 1;
    if (provider.origin === "probe") probed += 1;

    /** The last status is stored, never collapsed: a state without its finding is a bare boolean. */
    if (provider.visitState === "never-visited") {
      if (provider.lastStatus !== null) problems.push(`${where}: never-visited carries a last status`);
      if (typeof provider.neverVisitedReason !== "string" || provider.neverVisitedReason === "") {
        problems.push(`${where}: never-visited does not say why it was never visited`);
      }
    } else {
      if (!provider.lastStatus || typeof provider.lastStatus !== "object") {
        problems.push(`${where}: "${provider.visitState}" has no last status`);
      } else {
        const { code, url, date, kind } = provider.lastStatus;
        if (code !== null && !isInteger(code)) problems.push(`${where}: last status code is not an integer or null`);
        if (url !== null && !/^https:\/\//.test(String(url))) problems.push(`${where}: last status URL is not https`);
        if (!isDate(date)) problems.push(`${where}: last status has no date`);
        if (typeof kind !== "string" || kind === "") problems.push(`${where}: last status has no kind`);
        if (provider.visitState === "confirmed" && kind !== "priced-402") {
          problems.push(`${where}: confirmed without a priced 402`);
        }
        if (provider.visitState === "visited-unpriced" && kind === "priced-402") {
          problems.push(`${where}: visited-unpriced carries a priced 402`);
        }
      }
    }
    /** A probed host must record the URL it called — the listed path, never the root. */
    if (provider.origin === "probe") {
      if (!provider.lastStatus || typeof provider.lastStatus.url !== "string" || !/^https:\/\//.test(provider.lastStatus.url)) {
        problems.push(`${where}: a probed host has no recorded URL`);
      }
    }
    if (provider.origin === "observatory" && provider.lastStatus?.url !== null) {
      problems.push(`${where}: the observatory publishes no URL, but one was recorded`);
    }
  }

  /** The capture is the evidence: every target appears once, with a probe or a stated no-path reason. */
  const targets = Array.isArray(capture?.targets) ? capture.targets : [];
  if (targets.length === 0) problems.push("the capture has no targets");
  const targetHosts = new Set();
  for (const target of targets) {
    if (targetHosts.has(target.host)) problems.push(`${target.host}: duplicate capture target`);
    targetHosts.add(target.host);
    const provider = providers.find((row) => row.host === target.host);
    if (!provider) {
      problems.push(`${target.host}: a capture target is missing from the visit record`);
      continue;
    }
    if (provider.origin !== "probe" && provider.visitState !== "never-visited") {
      problems.push(`${target.host}: a capture target kept "${provider.origin}" instead of its probe`);
    }
    if (target.probe) {
      if (provider.origin !== "probe") problems.push(`${target.host}: probed in the capture but not marked "probe"`);
      if (!provider.lastStatus) problems.push(`${target.host}: probed with no last status`);
    } else if (provider.visitState !== "never-visited") {
      problems.push(`${target.host}: unprobed in the capture but reported "${provider.visitState}"`);
    }
  }

  if (record.population?.confirmed !== stateCount.confirmed) {
    problems.push(`population.confirmed is ${record.population?.confirmed}, the rows derive ${stateCount.confirmed}`);
  }
  if (record.population?.visitedUnpriced !== stateCount["visited-unpriced"]) {
    problems.push(`population.visitedUnpriced is ${record.population?.visitedUnpriced}, the rows derive ${stateCount["visited-unpriced"]}`);
  }
  if (record.population?.neverVisited !== stateCount["never-visited"]) {
    problems.push(`population.neverVisited is ${record.population?.neverVisited}, the rows derive ${stateCount["never-visited"]}`);
  }
  if (record.population?.priced !== providers.length) {
    problems.push(`population.priced is ${record.population?.priced}, the rows derive ${providers.length}`);
  }
  if (record.population?.probed !== probed) problems.push(`population.probed is ${record.population?.probed}, the rows derive ${probed}`);
  const states = Object.values(stateCount).reduce((total, value) => total + value, 0);
  if (states !== providers.length) problems.push(`${states} state rows do not close against ${providers.length} providers`);

  /** The committed record must equal what the two captures derive, field for field. */
  if (capture && listings) {
    const expected = deriveProviderVisits({ capture, listings });
    if (JSON.stringify(expected.population) !== JSON.stringify(record.population)) {
      problems.push("the population does not re-derive from the two captures");
    }
    if (JSON.stringify(expected.providers) !== JSON.stringify(providers)) {
      problems.push("the provider rows do not re-derive from the two captures");
    }
  }
  return problems;
}
