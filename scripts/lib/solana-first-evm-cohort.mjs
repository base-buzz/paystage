/**
 * Derive the EVM-payee cohort behind the 126 Solana-first hosts (#1643 / R604 / R588 / R631).
 *
 * The 126 hosts are the `solana` host rows in `docs/state/other-chain-payees-2026-12-17.json`.
 * The 55 EVM payees they advertise, their 7-day Base USDC receipts, the shared/dedicated split and
 * the price-match split are all re-derived from committed captures; no figure is typed here.
 *
 * The 10 shared payees are the R618 shared set: their volume is never one Solana-first host's volume.
 * The dedicated 45 are the clean subset, and R631's advertised-price match is shown beside the total
 * so 57.18 USDC is never published as x402 volume.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const SOURCES = Object.freeze({
  r604: 'docs/research/r604-base-usdc-incoming-2026-12-18.json',
  r588: 'docs/research/r588-solana-hosts-full-accepts-2026-12-18.json',
  r631Match: 'docs/research/r631-dedicated-match-2026-12-19.json',
  r652Outliers: 'docs/state/r652-outliers-2026-12-19.json',
  otherChain: 'docs/state/other-chain-payees-2026-12-17.json',
  shared: 'apps/console/src/lib/shared-payee-attribution.generated.json',
  collection: 'docs/state/payee-collection.json',
  collectionAdditions: 'docs/state/payee-collection-additions-2026-12-18.json',
  generated: 'apps/console/src/lib/solana-first-evm-cohort.generated.json',
});

export const EXPECTED = Object.freeze({
  solanaFirstHosts: 126,
  hostsWithEvm: 70,
  solanaOnlyHosts: 56,
  evmPayees: 55,
  activePayees: 35,
  transfers: 2358,
  usdc: 167.222864,
  shared: { payees: 10, active: 8, transfers: 2006, usdc: 110.041674 },
  dedicated: { payees: 45, active: 27, transfers: 352, usdc: 57.18119 },
  inCleanPassMap: { payees: 5, transfers: 111, usdc: 99.62399 },
  notInCleanPassMap: { payees: 50, active: 31, transfers: 2247, usdc: 67.598874 },
  recordedPath: { transfers: 142, usdc: 1.544 },
  anyAdvertised: { transfers: 248, usdc: 3.089 },
  unmatched: { transfers: 104, usdc: 54.09219 },
  outliers: { transfers: 3, usdc: 53 },
});

const micros = (value) => Math.round(Number(value) * 1e6);
const round6 = (value) => Math.round(Number(value) * 1e6) / 1e6;
const lower = (value) => String(value ?? '').trim().toLowerCase();

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function readJson(root, relative) {
  const path = join(root, relative);
  if (!existsSync(path)) throw new Error(`missing source ${relative}`);
  return { path, text: readFileSync(path, 'utf8'), data: JSON.parse(readFileSync(path, 'utf8')) };
}

export function loadInputs(root = ROOT) {
  const sources = {};
  for (const [key, relative] of Object.entries(SOURCES)) {
    if (key === 'generated' || key === 'collection' || key === 'collectionAdditions') continue;
    const { text, data } = readJson(root, relative);
    sources[key] = { file: relative, sha256: sha256(text), data };
  }
  const collection = readJson(root, SOURCES.collection);
  const additions = readJson(root, SOURCES.collectionAdditions);
  return { ...sources, collection: { ...collection, file: SOURCES.collection }, collectionAdditions: { ...additions, file: SOURCES.collectionAdditions } };
}

function sumVolumes(rows) {
  return rows.reduce(
    (acc, row) => {
      const transfers = Number(row.transfers ?? row.count ?? 0);
      const usdc = Number(row.usdc ?? row.totalUsdc ?? 0);
      acc.transfers += transfers;
      acc.usdc += usdc;
      if (transfers > 0) acc.active += 1;
      return acc;
    },
    { active: 0, transfers: 0, usdc: 0 },
  );
}

/**
 * Pure derivation from the loaded captures. The collection-before/added fields are stable when a
 * existing `solana_first_evm` block is present, so the generated artefact is byte-idempotent.
 */
export function deriveCohort(inputs) {
  const r604 = inputs.r604.data;
  const r588 = inputs.r588.data;
  const r631 = inputs.r631Match.data;
  const outliers = inputs.r652Outliers.data.outliers ?? [];
  const sharedArtifact = inputs.shared.data;
  const collection = inputs.collection.data;
  const censusAdditions = inputs.collectionAdditions.data.additions ?? [];

  if (!Array.isArray(r604.payees) || r604.payees.length !== EXPECTED.evmPayees) {
    throw new Error(`R604 has ${r604.payees?.length ?? 'no'} payees, expected ${EXPECTED.evmPayees}`);
  }
  if (!Array.isArray(r588.hosts) || r588.hosts.length !== EXPECTED.solanaFirstHosts) {
    throw new Error(`R588 has ${r588.hosts?.length ?? 'no'} hosts, expected ${EXPECTED.solanaFirstHosts}`);
  }
  const withEvm = r588.hosts.filter((host) => Array.isArray(host.evm) && host.evm.length > 0);
  const solanaOnly = r588.hosts.filter((host) => !(Array.isArray(host.evm) && host.evm.length > 0));
  if (withEvm.length !== EXPECTED.hostsWithEvm || solanaOnly.length !== EXPECTED.solanaOnlyHosts) {
    throw new Error(`R588 EVM host coverage ${withEvm.length}/${solanaOnly.length} is not ${EXPECTED.hostsWithEvm}/${EXPECTED.solanaOnlyHosts}`);
  }
  const r588EvmPayees = new Map();
  for (const host of withEvm) {
    for (const accept of host.evm) {
      const address = lower(accept.payTo);
      if (/^0x[0-9a-f]{40}$/.test(address)) r588EvmPayees.set(address, accept.payTo);
    }
  }
  if (r588EvmPayees.size !== EXPECTED.evmPayees) {
    throw new Error(`R588 advertises ${r588EvmPayees.size} distinct EVM payees, expected ${EXPECTED.evmPayees}`);
  }

  const sharedByPayee = new Map((sharedArtifact.payees ?? []).map((payee) => [lower(payee.payee), payee]));
  if (sharedByPayee.size !== EXPECTED.shared.payees) {
    throw new Error(`shared-payee attribution lists ${sharedByPayee.size} payees, expected ${EXPECTED.shared.payees}`);
  }

  const cadre = r604.payees.map((row) => {
    const payee = lower(row.payee);
    const shared = sharedByPayee.get(payee) ?? null;
    return {
      payee,
      hosts: [...new Set((row.hosts ?? []).map(String))].sort(),
      shared: Boolean(shared),
      candidate_hosts: shared ? shared.candidate_hosts.map((host) => host.host).sort() : [],
      active: Number(row.count ?? 0) > 0,
      transfers: Number(row.count ?? 0),
      usdc: round6(Number(row.totalUsdc ?? 0)),
      first_seen: row.first ?? null,
      last_seen: row.last ?? null,
    };
  });

  const payeeSet = new Set(cadre.map((row) => row.payee));
  for (const address of r588EvmPayees.keys()) {
    if (!payeeSet.has(address)) throw new Error(`R588 EVM payee ${address} is not in the R604 capture`);
  }

  const all = sumVolumes(cadre);
  const sharedRows = cadre.filter((row) => row.shared);
  const dedicatedRows = cadre.filter((row) => !row.shared);
  const shared = sumVolumes(sharedRows);
  const dedicated = sumVolumes(dedicatedRows);

  if (all.active !== EXPECTED.activePayees || all.transfers !== EXPECTED.transfers || micros(all.usdc) !== micros(EXPECTED.usdc)) {
    throw new Error(`R604 total ${JSON.stringify(all)} is not ${EXPECTED.activePayees}/${EXPECTED.transfers}/${EXPECTED.usdc}`);
  }
  if (sharedRows.length !== EXPECTED.shared.payees || shared.active !== EXPECTED.shared.active || shared.transfers !== EXPECTED.shared.transfers || micros(shared.usdc) !== micros(EXPECTED.shared.usdc)) {
    throw new Error(`shared split ${JSON.stringify({ payees: sharedRows.length, ...shared })} is not ${JSON.stringify(EXPECTED.shared)}`);
  }
  if (dedicatedRows.length !== EXPECTED.dedicated.payees || dedicated.active !== EXPECTED.dedicated.active || dedicated.transfers !== EXPECTED.dedicated.transfers || micros(dedicated.usdc) !== micros(EXPECTED.dedicated.usdc)) {
    throw new Error(`dedicated split ${JSON.stringify({ payees: dedicatedRows.length, ...dedicated })} is not ${JSON.stringify(EXPECTED.dedicated)}`);
  }
  for (const row of sharedRows) {
    if (row.candidate_hosts.length < 2) throw new Error(`shared payee ${row.payee} has fewer than two candidate hosts`);
  }
  for (const row of dedicatedRows) {
    if (row.hosts.length < 1) throw new Error(`dedicated payee ${row.payee} has no host`);
  }

  const totals = r631.totals ?? {};
  const recorded = totals.matchedRecorded ?? {};
  const allAdvertised = totals.matchedAll ?? {};
  const unmatched = totals.unmatchedAll ?? {};
  if (Number(totals.total?.n) !== EXPECTED.dedicated.transfers || micros(totals.total?.u) !== micros(EXPECTED.dedicated.usdc)) {
    throw new Error(`R631 dedicated total ${JSON.stringify(totals.total)} is not ${EXPECTED.dedicated.transfers}/${EXPECTED.dedicated.usdc}`);
  }
  if (Number(recorded.n) !== EXPECTED.recordedPath.transfers || micros(recorded.u) !== micros(EXPECTED.recordedPath.usdc)) {
    throw new Error(`R631 recorded-path split ${JSON.stringify(recorded)} is not ${JSON.stringify(EXPECTED.recordedPath)}`);
  }
  if (Number(allAdvertised.n) !== EXPECTED.anyAdvertised.transfers || micros(allAdvertised.u) !== micros(EXPECTED.anyAdvertised.usdc)) {
    throw new Error(`R631 all-advertised split ${JSON.stringify(allAdvertised)} is not ${JSON.stringify(EXPECTED.anyAdvertised)}`);
  }
  if (Number(unmatched.n) !== EXPECTED.unmatched.transfers || micros(unmatched.u) !== micros(EXPECTED.unmatched.usdc)) {
    throw new Error(`R631 unmatched split ${JSON.stringify(unmatched)} is not ${JSON.stringify(EXPECTED.unmatched)}`);
  }
  const outlierRows = outliers.map((row) => {
    const match = /^\s*([0-9]+(?:\.[0-9]+)?)/.exec(String(row.hostPrice ?? ''));
    return {
      host: row.host,
      payee: lower(row.payee),
      usdc: Number(row.usdc),
      advertised_usd: match ? Number(match[1]) : null,
      at: row.at ?? null,
      tx: row.tx ?? null,
    };
  });
  const outlierUsdc = outlierRows.reduce((sum, row) => sum + row.usdc, 0);
  if (outlierRows.length !== EXPECTED.outliers.transfers || micros(outlierUsdc) !== micros(EXPECTED.outliers.usdc)) {
    throw new Error(`R652 outliers ${outlierRows.length}/${outlierUsdc} are not ${EXPECTED.outliers.transfers}/${EXPECTED.outliers.usdc}`);
  }
  for (const row of outlierRows) {
    if (!dedicatedRows.some((payee) => payee.payee === row.payee && payee.active)) {
      throw new Error(`outlier payee ${row.payee} is not an active dedicated payee`);
    }
  }

  const byCollection = r604.summary?.byCollection ?? {};
  if (
    Number(byCollection.inCollection) !== EXPECTED.inCleanPassMap.payees ||
    Number(byCollection.inCollectionTransfers) !== EXPECTED.inCleanPassMap.transfers ||
    micros(byCollection.inCollectionUsdc) !== micros(EXPECTED.inCleanPassMap.usdc) ||
    Number(byCollection.new) !== EXPECTED.notInCleanPassMap.payees ||
    Number(byCollection.newActive) !== EXPECTED.notInCleanPassMap.active ||
    Number(byCollection.newTransfers) !== EXPECTED.notInCleanPassMap.transfers ||
    micros(byCollection.newUsdc) !== micros(EXPECTED.notInCleanPassMap.usdc)
  ) {
    throw new Error(`R604 byCollection ${JSON.stringify(byCollection)} is not the expected split`);
  }

  const additionSet = new Set(censusAdditions.map((entry) => lower(entry.address)));
  const addedByCensus = cadre.filter((row) => additionSet.has(row.payee)).length;

  const previousBlock = collection.solana_first_evm ?? null;
  const beforeSet = new Set((collection.payees ?? []).map(lower));
  const missingNow = cadre.filter((row) => !beforeSet.has(row.payee)).map((row) => row.payee);
  const collectionBefore = previousBlock?.collection?.before ?? Number(collection.payees?.length ?? 0);
  const added = previousBlock?.collection?.added ?? missingNow.length;
  const alreadyInBefore = previousBlock?.collection?.already_in_before ?? cadre.length - missingNow.length;
  const collectionAfter = previousBlock?.collection?.after ?? collectionBefore + added;
  if (collectionAfter !== collectionBefore + added) {
    throw new Error(`collection arithmetic ${collectionBefore}+${added} != ${collectionAfter}`);
  }
  if (previousBlock && missingNow.length > 0) {
    throw new Error(`collection is missing ${missingNow.length} cohort payee(s) despite an existing cohort block`);
  }

  return {
    measured_at: r604.at,
    window: {
      label: r604.summary?.window ?? '7 days ending 2026-12-18 14:22 UTC',
      from_block: r604.fromBlock,
      to_block: r604.toBlock,
      usdc: r604.usdc,
      rpc: r604.rpc,
    },
    hosts: {
      solana_first: r588.hosts.length,
      with_evm_payee: withEvm.length,
      solana_only: solanaOnly.length,
      source: SOURCES.otherChain,
      r588_source: SOURCES.r588,
    },
    payees: {
      total: cadre.length,
      active: all.active,
      transfers: all.transfers,
      usdc: round6(all.usdc),
      in_clean_pass_map: {
        payees: EXPECTED.inCleanPassMap.payees,
        active: EXPECTED.activePayees - EXPECTED.notInCleanPassMap.active,
        transfers: EXPECTED.inCleanPassMap.transfers,
        usdc: EXPECTED.inCleanPassMap.usdc,
      },
      not_in_clean_pass_map: {
        payees: EXPECTED.notInCleanPassMap.payees,
        active: EXPECTED.notInCleanPassMap.active,
        transfers: EXPECTED.notInCleanPassMap.transfers,
        usdc: EXPECTED.notInCleanPassMap.usdc,
      },
    },
    dedicated: {
      payees: dedicatedRows.length,
      active: dedicated.active,
      transfers: dedicated.transfers,
      usdc: round6(dedicated.usdc),
      price_match: {
        recorded_path: { transfers: Number(recorded.n), usdc: round6(Number(recorded.u)) },
        any_advertised: { transfers: Number(allAdvertised.n), usdc: round6(Number(allAdvertised.u)) },
        unmatched: { transfers: Number(unmatched.n), usdc: round6(Number(unmatched.u)) },
        outliers: {
          transfers: outlierRows.length,
          usdc: round6(outlierUsdc),
          transfers_list: outlierRows,
        },
        note: 'A price match is necessary, not proof the payment used x402; 57.18 USDC dedicated inflow is not published as x402 volume.',
      },
    },
    shared: {
      payees: sharedRows.length,
      active: shared.active,
      transfers: shared.transfers,
      usdc: round6(shared.usdc),
      attribution: 'shared — not attributable to a single Solana-first host',
      payees_list: sharedRows.map((row) => ({
        payee: row.payee,
        label: sharedByPayee.get(row.payee)?.label ?? null,
        candidate_hosts: row.candidate_hosts,
        active: row.active,
        transfers: row.transfers,
        usdc: row.usdc,
        last_seen: row.last_seen,
      })),
    },
    collection: {
      before: collectionBefore,
      added,
      after: collectionAfter,
      already_in_before: alreadyInBefore,
      by_census_1626: addedByCensus,
      in_clean_pass_map: EXPECTED.inCleanPassMap.payees,
    },
    payees_list: [...cadre].sort((a, b) => a.payee.localeCompare(b.payee)),
    sources: [
      { file: SOURCES.r604, sha256: inputs.r604.sha256 },
      { file: SOURCES.r588, sha256: inputs.r588.sha256 },
      { file: SOURCES.r631Match, sha256: inputs.r631Match.sha256 },
      { file: SOURCES.r652Outliers, sha256: inputs.r652Outliers.sha256 },
      { file: SOURCES.otherChain, sha256: inputs.otherChain.sha256 },
      { file: SOURCES.shared, sha256: inputs.shared.sha256 },
    ],
  };
}

export function generatedRecord(cohort) {
  return {
    schema: 'paystage-solana-first-evm-cohort/v1',
    measured_at: cohort.measured_at,
    window: cohort.window,
    hosts: cohort.hosts,
    payees: cohort.payees,
    dedicated: cohort.dedicated,
    shared: cohort.shared,
    collection: cohort.collection,
    payees_list: cohort.payees_list,
    sources: cohort.sources,
  };
}

export function collectionBlock(cohort) {
  return {
    source: SOURCES.r604,
    source_sha256: cohort.sources.find((source) => source.file === SOURCES.r604)?.sha256 ?? null,
    hosts_source: SOURCES.otherChain,
    hosts_source_sha256: cohort.sources.find((source) => source.file === SOURCES.otherChain)?.sha256 ?? null,
    r588_source: SOURCES.r588,
    r588_sha256: cohort.sources.find((source) => source.file === SOURCES.r588)?.sha256 ?? null,
    measured_at: cohort.measured_at,
    window: cohort.window,
    hosts: cohort.hosts,
    payees: cohort.payees,
    dedicated: cohort.dedicated,
    shared: cohort.shared,
    collection: cohort.collection,
    payee_list: cohort.payees_list,
  };
}

/** Apply the 55 cohort payees and its block to the collection; preserves the collection's other fields. */
export function applyToCollection(collection, cohort) {
  const payees = [...(collection.payees ?? [])];
  const present = new Set(payees.map(lower));
  const missing = cohort.payees_list.map((row) => row.payee).filter((address) => !present.has(lower(address)));
  for (const address of missing) payees.push(address);
  payees.sort();
  const evm = payees.filter((address) => /^0x[0-9a-f]{40}$/.test(address)).length;
  const next = {
    ...collection,
    definition:
      'distinct lowercase EVM payTo addresses and case-preserved non-EVM (Solana/Nano/other) payTo addresses from the target-host rows of the newest clean host sweep unioned with the census\'s own payTo snapshot (docs/state/census-payto-2026-12-18.json) and the 55 EVM payees behind the 126 Solana-first hosts (R588/R604), excluding the zero address',
    source: {
      ...(collection.source ?? {}),
      combined_distinct_payees: payees.length,
      combined_evm_payees: evm,
      combined_non_evm_payees: payees.length - evm,
      solana_first_evm_payees: cohort.payees.total,
      solana_first_evm_additions: cohort.collection.added,
      solana_first_evm_source: SOURCES.r604,
      solana_first_evm_sha256: cohort.sources.find((source) => source.file === SOURCES.r604)?.sha256 ?? null,
    },
    counts: {
      ...(collection.counts ?? {}),
      total: payees.length,
      evm,
      non_evm: payees.length - evm,
    },
    payees,
    solana_first_evm: collectionBlock(cohort),
  };
  return next;
}

export function serialise(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function build(root = ROOT) {
  const inputs = loadInputs(root);
  const cohort = deriveCohort(inputs);
  const collection = inputs.collection.data;
  const nextCollection = applyToCollection(collection, cohort);
  const generated = generatedRecord(cohort);
  return { inputs, cohort, collection, nextCollection, generated, generatedText: serialise(generated) };
}
