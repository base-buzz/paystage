import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  derivePayeesFromCensus,
  derivePayeesFromCleanPass,
  evaluateInputFreshness,
  findNewestCleanPass,
  findNewestCensusPayTo,
  findNewestDailySweep,
  isValidPayee,
  readAddressSet,
  readBuyerClassLabels,
  resolveAddressSet,
  runSweep,
  sha256Hex,
  unionPayees,
} from './payee-collect-sweep.mjs';

const SWEEP = fileURLToPath(new URL('./payee-collect-sweep.mjs', import.meta.url));
const A = '0x209693Bc6afc0C5328bA36FaF03C514EF312287C';
const B = '0x000000000000000000000000000000000000dEaD';
const SOL = '9MkM5Ra48KFcSv9HDQ8sb3C3r5HjouEwGQ6sp1cx1vde';
const ZERO = `0x${'0'.repeat(40)}`;

test('reads, canonicalises and dedupes a mixed committed address set, refusing the zero address', () => {
  const { payees } = readAddressSet(JSON.stringify({ payees: [A, A.toLowerCase(), B, SOL, SOL] }));
  assert.deepEqual(payees, [A.toLowerCase(), B.toLowerCase(), SOL]);
  assert.throws(() => readAddressSet(JSON.stringify({ payees: [A, ZERO] })), /zero address is not a payee/);
});

test('rejects a malformed address instead of dropping it', () => {
  assert.throws(() => readAddressSet(JSON.stringify({ payees: [A, 'not-an-address'] })), /invalid address/);
});

test('derives the clean-pass payee set from its target-host rows, excluding zero', () => {
  const pass = findNewestCleanPass(fileURLToPath(new URL('..', import.meta.url)));
  assert.ok(pass, 'the patch carries the newest clean pass');
  assert.equal(pass.file, 'docs/research/r455-fresh-host-sweep-2026-12-16.json');
  const derived = derivePayeesFromCleanPass(pass.data);
  assert.equal(derived.includingZero, 2571);
  assert.equal(derived.payees.length, 2570);
  assert.equal(derived.payees.includes(ZERO), false);
  assert.equal(derived.evm, 2463);
  assert.equal(derived.nonEvm, 107);
});

test('findNewestCleanPass selects the newest complete clean pass by at date', () => {
  const dir = mkdtempSync(join(tmpdir(), 'clean-pass-'));
  mkdirSync(join(dir, 'docs/research'), { recursive: true });
  const make = (name, at) => writeFileSync(
    join(dir, 'docs/research', name),
    JSON.stringify({ schema: 'snapshot/1', at, sourceTotal: 1, fetched: 1, complete: true, rows: [{ host: 'a', status: 402, payTo: A }] }),
  );
  make('r1-fresh-host-sweep-2026-12-15.json', '2026-12-15T10:00:00.000Z');
  make('r2-fresh-host-sweep-2026-12-16.json', '2026-12-16T10:00:00.000Z');
  const pass = findNewestCleanPass(dir, 'docs/research');
  assert.equal(pass.file, 'docs/research/r2-fresh-host-sweep-2026-12-16.json');
});

test('the sweep re-derives from the newest clean pass and labels non-EVM payees skipped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-derive-'));
  mkdirSync(join(dir, 'docs/research'), { recursive: true });
  writeFileSync(join(dir, 'docs/research/r1-fresh-host-sweep-2026-12-16.json'), JSON.stringify({
    schema: 'snapshot/1',
    at: '2026-12-16T10:00:00.000Z',
    sourceTotal: 3,
    fetched: 3,
    complete: true,
    rows: [
      { host: 'a.example', status: 402, payTo: A },
      { host: 'sol.example', status: 402, payTo: SOL },
      { host: 'zero.example', status: 402, payTo: ZERO },
    ],
  }));
  const addresses = join(dir, 'state.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A] }));
  const log = join(dir, 'collector.log');
  const fake = join(dir, 'collector.mjs');
  writeFileSync(fake, `import { appendFileSync } from 'node:fs';\nconst a = process.argv[process.argv.indexOf('--address') + 1];\nappendFileSync(${JSON.stringify(log)}, a + '\\n');\nconsole.log('ok');\n`);
  const out = join(dir, 'report.json');
  const report = await runSweep({
    addresses,
    cleanPassDir: 'docs/research',
    requireCleanPass: true,
    collector: fake,
    concurrency: 1,
    offset: 0,
    limit: null,
    timeoutMs: 5_000,
    ingest: false,
    nonEvmCollector: fake,
    nonEvmIntervalMs: 0,
    out,
  }, { repoRoot: dir, log: () => {} });
  assert.equal(report.address_set.derived_from, 'docs/research/r1-fresh-host-sweep-2026-12-16.json');
  assert.equal(report.address_set.total, 2);
  assert.equal(report.address_set.selected_evm, 1);
  assert.equal(report.address_set.selected_non_evm, 1);
  assert.equal(report.address_set.selected_non_evm_skipped, 0);
  assert.equal(report.address_set.state_agrees_with_clean_pass, false);
  assert.equal(report.attempted, 1);
  assert.equal(report.failed, 0);
  // #1734: the Solana payee is no longer skipped; the paced non-EVM collector ran over it too.
  assert.deepEqual(report.skipped_non_evm, []);
  assert.equal(report.non_evm_collection.ran, true);
  assert.equal(report.non_evm_collection.addresses, 1);
  assert.equal(report.scope, 'full-universe');
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [A.toLowerCase(), SOL]);
  const written = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(written.universe.zero_address_excluded, true);
});

test('runs a collector per address, respects offset/limit, and writes the report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-'));
  const addresses = join(dir, 'set.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A, B, '0x1111111111111111111111111111111111111111'] }));
  const fake = join(dir, 'collector.mjs');
  writeFileSync(
    fake,
    "const a = process.argv[process.argv.indexOf('--address') + 1];\n" +
      "if (process.argv.includes('--ingest')) console.log(`payee-collect: ${a} ingested 7 observation row(s)`);\n" +
      "else console.log(`payee-collect: ${a} ok`);\n",
  );
  const out = join(dir, 'report.json');
  const r = spawnSync(
    process.execPath,
    [SWEEP, '--addresses', addresses, '--collector', fake, '--ingest', '--offset', '1', '--limit', '1', '--out', out],
    { env: { ...process.env, SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-key' }, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1\/1 EVM address\(es\) collected/);
  const report = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(report.attempted, 1);
  assert.equal(report.succeeded, 1);
  assert.equal(report.failed, 0);
  assert.equal(report.ingested_rows, 7);
  assert.equal(report.address_set.derived_from, null);
});

test('exits 1 and names failures when a collector fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-'));
  const addresses = join(dir, 'set.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A] }));
  const fake = join(dir, 'collector.mjs');
  writeFileSync(fake, "console.error('network down'); process.exit(1);\n");
  const r = spawnSync(process.execPath, [SWEEP, '--addresses', addresses, '--collector', fake], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAILED/);
  assert.match(r.stdout, new RegExp(A.toLowerCase()));
});

test('refuses --ingest without store credentials before spawning anything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-'));
  const addresses = join(dir, 'set.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A] }));
  const r = spawnSync(process.execPath, [SWEEP, '--addresses', addresses, '--ingest'], {
    env: { ...process.env, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /storage_not_configured/);
});

test('refuses a missing clean pass when --require-clean-pass is set', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-noclean-'));
  const addresses = join(dir, 'state.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A] }));
  await assert.rejects(
    runSweep({ addresses, cleanPassDir: 'docs/research', requireCleanPass: true, collector: 'bin/payee-collect.mjs', concurrency: 1, offset: 0, limit: null, timeoutMs: 1_000, ingest: false }, { repoRoot: dir, log: () => {} }),
    /no clean pass found/,
  );
});

const C = '0x3333333333333333333333333333333333333333';

function sweepFixture(at, rows) {
  return {
    schema: 'snapshot/1',
    at,
    sourceTotal: rows.length,
    fetched: rows.length,
    complete: true,
    rows,
  };
}

test('findNewestDailySweep finds dated daily sweeps and ignores non-dated probe files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-sweep-'));
  mkdirSync(join(dir, 'docs/state'), { recursive: true });
  writeFileSync(join(dir, 'docs/state/host-sweep-404-2026-12-06.json'), JSON.stringify({ at: '2026-12-18T00:00:00Z' }));
  writeFileSync(join(dir, 'docs/state/host-sweep-2026-12-16.json'), JSON.stringify(sweepFixture('2026-12-16T00:40:00.000Z', [{ host: 'a', status: 402, payTo: A }])));
  writeFileSync(join(dir, 'docs/state/host-sweep-2026-12-17.json'), JSON.stringify(sweepFixture('2026-12-17T00:40:00.000Z', [{ host: 'b', status: 402, payTo: B }])));
  const newest = findNewestDailySweep(dir, 'docs/state');
  assert.equal(newest.file, 'docs/state/host-sweep-2026-12-17.json');
  assert.equal(newest.date, '2026-12-17');
  assert.equal(newest.sha256, sha256Hex(readFileSync(join(dir, 'docs/state/host-sweep-2026-12-17.json'), 'utf8')));
});

test('evaluateInputFreshness fails when no clean pass is newer than the latest daily sweep', () => {
  const cleanPass = { file: 'docs/research/r1-fresh-host-sweep-2026-12-16.json', at: '2026-12-16T10:00:00.000Z', date: '2026-12-16', sha256: 'a' };
  const dailySweep = { file: 'docs/state/host-sweep-2026-12-17.json', at: '2026-12-17T00:40:00.000Z', date: '2026-12-17', sha256: 'b' };
  const behind = evaluateInputFreshness({ cleanPass, dailySweep });
  assert.equal(behind.ok, false);
  assert.ok(behind.problems.some((x) => x.includes('not newer than the newest daily sweep')));
  const same = evaluateInputFreshness({ cleanPass: { ...cleanPass, at: dailySweep.at }, dailySweep });
  assert.equal(same.ok, false);
  const newer = evaluateInputFreshness({ cleanPass: { ...cleanPass, at: '2026-12-17T01:00:00.000Z' }, dailySweep });
  assert.equal(newer.ok, true);
  const missing = evaluateInputFreshness({ cleanPass: null, dailySweep });
  assert.equal(missing.ok, false);
  assert.ok(missing.problems.some((x) => x.includes('no clean pass found')));
});

test('the sweep fails closed when its clean pass is behind the newest daily sweep', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-behind-'));
  mkdirSync(join(dir, 'docs/research'), { recursive: true });
  mkdirSync(join(dir, 'docs/state'), { recursive: true });
  const rows = [{ host: 'a.example', status: 402, payTo: A }];
  writeFileSync(join(dir, 'docs/research/r1-fresh-host-sweep-2026-12-16.json'), JSON.stringify(sweepFixture('2026-12-16T10:00:00.000Z', rows)));
  writeFileSync(join(dir, 'docs/state/host-sweep-2026-12-17.json'), JSON.stringify(sweepFixture('2026-12-17T00:40:00.000Z', rows)));
  const addresses = join(dir, 'state.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A] }));
  await assert.rejects(
    runSweep({
      addresses,
      cleanPassDir: 'docs/research',
      dailySweepDir: 'docs/state',
      requireCleanPass: true,
      collector: 'bin/payee-collect.mjs',
      concurrency: 1,
      offset: 0,
      limit: null,
      timeoutMs: 1_000,
      ingest: false,
    }, { repoRoot: dir, log: () => {} }),
    /behind the newest daily sweep/,
  );
});

test('the sweep consumes the newest daily sweep target rows with the same derivation when it is current', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-daily-'));
  mkdirSync(join(dir, 'docs/research'), { recursive: true });
  mkdirSync(join(dir, 'docs/state'), { recursive: true });
  writeFileSync(join(dir, 'docs/research/r1-fresh-host-sweep-2026-12-16.json'), JSON.stringify(sweepFixture('2026-12-16T10:00:00.000Z', [
    { host: 'a.example', status: 402, payTo: A },
  ])));
  const dailyPath = join(dir, 'docs/state/host-sweep-2026-12-17.json');
  const dailyText = JSON.stringify(sweepFixture('2026-12-17T00:40:00.000Z', [
    { host: 'a.example', status: 402, payTo: A },
    { host: 'c.example', status: 402, payTo: C },
    { host: 'sol.example', status: 402, payTo: SOL },
    { host: 'zero.example', status: 402, payTo: ZERO },
  ]));
  writeFileSync(dailyPath, dailyText);
  const addresses = join(dir, 'state.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A] }));
  const logPath = join(dir, 'collector.log');
  const fake = join(dir, 'collector.mjs');
  writeFileSync(fake, `import { appendFileSync } from 'node:fs';\nconst a = process.argv[process.argv.indexOf('--address') + 1];\nappendFileSync(${JSON.stringify(logPath)}, a + '\\n');\nconsole.log('ok');\n`);
  const out = join(dir, 'report.json');
  const lines = [];
  const report = await runSweep({
    addresses,
    cleanPassDir: 'docs/research',
    dailySweepDir: 'docs/state',
    requireCleanPass: false,
    useCleanPass: true,
    collector: fake,
    concurrency: 1,
    offset: 0,
    limit: null,
    timeoutMs: 5_000,
    ingest: false,
    nonEvmCollector: fake,
    nonEvmIntervalMs: 0,
    out,
  }, { repoRoot: dir, log: (line) => lines.push(String(line)) });
  assert.equal(report.input.kind, 'daily-sweep');
  assert.equal(report.input.file, 'docs/state/host-sweep-2026-12-17.json');
  assert.equal(report.input.date, '2026-12-17');
  assert.equal(report.input.sha256, sha256Hex(dailyText));
  assert.equal(report.address_set.derived_from, 'docs/state/host-sweep-2026-12-17.json');
  assert.equal(report.address_set.input_date, '2026-12-17');
  assert.equal(report.address_set.input_sha256, sha256Hex(dailyText));
  assert.equal(report.address_set.newest_daily_sweep.file, 'docs/state/host-sweep-2026-12-17.json');
  assert.equal(report.address_set.input_behind_daily_sweep, false);
  assert.equal(report.address_set.total, 3);
  assert.equal(report.address_set.selected_evm, 2);
  assert.equal(report.address_set.selected_non_evm, 1);
  assert.equal(report.address_set.selected_non_evm_skipped, 0);
  assert.equal(report.universe.evm_collected, 2);
  assert.equal(report.universe.non_evm_skipped, 0);
  assert.deepEqual(report.skipped_non_evm, []);
  assert.equal(report.non_evm_collection.ran, true);
  assert.deepEqual(
    readFileSync(logPath, 'utf8').trim().split('\n').sort(),
    [A.toLowerCase(), C.toLowerCase(), SOL].sort(),
  );
  const written = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(written.input.kind, 'daily-sweep');
  assert.equal(written.input.evm_collected, 2);
  assert.equal(written.input.non_evm_skipped, 1);
  assert.ok(lines.some((line) => line.includes('2026-12-17') && line.includes(sha256Hex(dailyText))));
  assert.ok(lines.some((line) => line.includes('2 EVM to collect / 1 non-EVM collected by the paced non-EVM collector')));
});

test('the committed sources derive the 3,046-payee set: clean pass 2,570 + census payTo 427 + Solana-first EVM 49', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const resolved = resolveAddressSet({
    repoRoot,
    addressesPath: join(repoRoot, 'docs/state/payee-collection.json'),
    cleanPassDir: 'docs/research',
    dailySweepDir: 'docs/state',
    requireCleanPass: true,
    useCleanPass: true,
  });
  assert.equal(resolved.input.kind, 'clean-pass');
  assert.equal(resolved.input.file, 'docs/research/r455-fresh-host-sweep-2026-12-16.json');
  assert.equal(resolved.input.date, '2026-12-16');
  assert.equal(resolved.input.sha256, 'b9f41b9c463d06d397fe4ccf6559a61da36e9bc6e01876bfaf009bf221fea7d7');
  assert.equal(resolved.input.evm_payees, 2463);
  assert.equal(resolved.input.non_evm_payees, 107);
  assert.equal(resolved.input.rows, 5680);
  assert.equal(resolved.census.file, 'docs/state/census-payto-2026-12-18.json');
  assert.equal(resolved.census.hosts_with_payTo, 1118);
  assert.equal(resolved.census.distinct_payees, 733);
  assert.equal(resolved.census.additions_beyond_clean_pass, 427);
  assert.equal(resolved.census.evm_additions_beyond_clean_pass, 381);
  assert.equal(resolved.census.non_evm_additions_beyond_clean_pass, 46);
  assert.equal(resolved.solanaFirst.file, 'docs/research/r604-base-usdc-incoming-2026-12-18.json');
  assert.equal(resolved.solanaFirst.distinct_payees, 55);
  assert.equal(resolved.solanaFirst.additions_beyond_clean_census, 49);
  assert.equal(resolved.payees.length, 3046);
  assert.equal(resolved.derived.evm, 2893);
  assert.equal(resolved.derived.nonEvm, 153);
  assert.equal(resolved.stateAgrees, true);
  assert.equal(resolved.freshness.ok, true);
});

test('census payTo derivation validates and unions rows, accepting Nano non-EVM payees', () => {
  const nano = 'nano_19zs7s5cwnccx7nqyhukxhuxnjqk14xzicbhue1o9kn6n3bescfc8rbpwmdg';
  assert.equal(isValidPayee(nano), true);
  assert.equal(isValidPayee(A), true);
  assert.equal(isValidPayee('not-an-address'), false);
  const derived = derivePayeesFromCensus({
    rows: [
      { host: 'a.example', payTo: A },
      { host: 'a2.example', payTo: A.toLowerCase() },
      { host: 'sol.example', payTo: SOL },
      { host: 'nano.example', payTo: nano },
      { host: 'none.example' },
    ],
  });
  assert.equal(derived.rows, 4);
  assert.equal(derived.hosts, 4);
  assert.equal(derived.evm, 1);
  assert.equal(derived.nonEvm, 2);
  assert.deepEqual(derived.payees, [A.toLowerCase(), SOL, nano].sort());
  assert.deepEqual(unionPayees([A], [B, A]), [A.toLowerCase(), B.toLowerCase()].sort());
  assert.throws(() => derivePayeesFromCensus({ rows: [{ host: 'bad.example', payTo: 'not-an-address' }] }), /invalid payTo/);
});

test('resolveAddressSet unions the census snapshot with the clean pass and reports state disagreement', () => {
  const dir = mkdtempSync(join(tmpdir(), 'census-payto-union-'));
  mkdirSync(join(dir, 'docs/research'), { recursive: true });
  mkdirSync(join(dir, 'docs/state'), { recursive: true });
  writeFileSync(join(dir, 'docs/research/r1-fresh-host-sweep-2026-12-16.json'), JSON.stringify(sweepFixture('2026-12-16T10:00:00.000Z', [
    { host: 'a.example', status: 402, payTo: A },
  ])));
  const censusText = JSON.stringify({
    schema: 'paystage-census-payto/v1',
    at: '2026-12-18T00:00:00.000Z',
    computed_at: '2026-12-18T00:00:00.000Z',
    rows: [
      { host: 'a.example', payTo: A },
      { host: 'b.example', payTo: B },
      { host: 'sol.example', payTo: SOL },
    ],
  });
  writeFileSync(join(dir, 'docs/state/census-payto-2026-12-18.json'), censusText);
  const addresses = join(dir, 'docs/state/payee-collection.json');
  writeFileSync(addresses, JSON.stringify({ payees: [A.toLowerCase(), B.toLowerCase(), SOL].sort() }));
  const resolved = resolveAddressSet({
    repoRoot: dir,
    addressesPath: addresses,
    cleanPassDir: 'docs/research',
    dailySweepDir: 'docs/state',
    requireCleanPass: true,
    useCleanPass: true,
  });
  assert.equal(resolved.payees.length, 3);
  assert.equal(resolved.census.file, 'docs/state/census-payto-2026-12-18.json');
  assert.equal(resolved.census.sha256, sha256Hex(censusText));
  assert.equal(resolved.census.additions_beyond_clean_pass, 2);
  assert.equal(resolved.census.evm_additions_beyond_clean_pass, 1);
  assert.equal(resolved.census.non_evm_additions_beyond_clean_pass, 1);
  assert.equal(resolved.stateAgrees, true);
  writeFileSync(addresses, JSON.stringify({ payees: [A.toLowerCase()] }));
  const stale = resolveAddressSet({
    repoRoot: dir,
    addressesPath: addresses,
    cleanPassDir: 'docs/research',
    dailySweepDir: 'docs/state',
    requireCleanPass: true,
    useCleanPass: true,
  });
  assert.equal(stale.stateAgrees, false);
});

test('--check-input exits 0 on the committed clean pass and reports its date/sha', () => {
  const r = spawnSync(process.execPath, [SWEEP, '--check-input', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.ok, true);
  assert.equal(result.clean_pass.file, 'docs/research/r455-fresh-host-sweep-2026-12-16.json');
  assert.equal(result.clean_pass.sha256, 'b9f41b9c463d06d397fe4ccf6559a61da36e9bc6e01876bfaf009bf221fea7d7');
  assert.equal(result.clean_pass.date, '2026-12-16');
});

test('--check-input exits 1 when the newest daily sweep is newer than the clean pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-check-input-'));
  const research = join(dir, 'research');
  const state = join(dir, 'state');
  mkdirSync(research, { recursive: true });
  mkdirSync(state, { recursive: true });
  const rows = [{ host: 'a.example', status: 402, payTo: A }];
  writeFileSync(join(research, 'r1-fresh-host-sweep-2026-12-16.json'), JSON.stringify(sweepFixture('2026-12-16T10:00:00.000Z', rows)));
  writeFileSync(join(state, 'host-sweep-2026-12-17.json'), JSON.stringify(sweepFixture('2026-12-17T00:40:00.000Z', rows)));
  const r = spawnSync(
    process.execPath,
    [SWEEP, '--check-input', '--json', '--clean-pass-dir', research, '--daily-sweep-dir', state],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 1, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((x) => x.includes('not newer than the newest daily sweep')));
  assert.equal(result.clean_pass.date, '2026-12-16');
  assert.equal(result.newest_daily_sweep.date, '2026-12-17');
});

test('#1629 labels a monitor wallet and an unlabelled wallet as two buyer classes in the sweep report', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'payee-sweep-buyer-class-'));
  mkdirSync(join(dir, 'docs/state'), { recursive: true });
  const MONITOR = '0xc9c7b38c0942914fc8ea12063bc92dcd3b581670';
  const UNLABELLED = A.toLowerCase();
  writeFileSync(
    join(dir, 'docs/state/monitor-wallets.json'),
    JSON.stringify({
      schema: 'paystage-monitor-wallets/v1',
      measured_at: '2026-12-18',
      wallets: [
        {
          address: MONITOR,
          chain: 'base',
          buyer_class: 'monitor',
          label: 'vet402 observatory (Base)',
          source: 'AgentPay tools/agentpay_usage.py MONITOR_ADDRESSES',
          date: '2026-12-18',
        },
      ],
    }),
  );
  const addresses = join(dir, 'set.json');
  writeFileSync(addresses, JSON.stringify({ payees: [MONITOR, UNLABELLED] }));
  const fake = join(dir, 'collector.mjs');
  writeFileSync(fake, "console.log('ok');\n");
  const report = await runSweep(
    {
      addresses,
      useCleanPass: false,
      collector: fake,
      concurrency: 1,
      offset: 0,
      limit: null,
      timeoutMs: 5_000,
      ingest: false,
    },
    { repoRoot: dir, log: () => {} },
  );
  assert.equal(report.buyer_class_labels.present, true);
  assert.equal(report.buyer_class_labels.measured_at, '2026-12-18');
  assert.equal(report.buyer_class_labels.selected, 2);
  assert.equal(report.buyer_class_labels.labelled.length, 1);
  assert.equal(report.buyer_class_labels.labelled[0].address, MONITOR);
  assert.equal(report.buyer_class_labels.labelled[0].buyer_class, 'monitor');
  assert.equal(report.buyer_class_labels.labelled[0].date, '2026-12-18');
  assert.equal(report.buyer_class_labels.unlabelled_count, 1);
  assert.match(report.buyer_class_labels.note, /never summed/);
  // The label reader refuses a class outside monitor|test|integration-test.
  assert.throws(
    () => readBuyerClassLabels(JSON.stringify({ wallets: [{ address: MONITOR, buyer_class: 'demand', source: 'x', date: '2026-12-18' }] })),
    /invalid buyer_class/,
  );
});
