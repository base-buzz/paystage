import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * The wallet-owner migration (#1091) is SQL, so `node --test` cannot run it. What it *can* do is refuse the one shape
 * that already shipped wrong once: a SQL function whose parameter has the same name as the column it filters.
 *
 * `where p.owner_wallet = lower(owner_wallet)` makes `owner_wallet` resolve to the column, not the argument — the
 * predicate is `p.owner_wallet = lower(p.owner_wallet)`, which is true for every row. With that line, the boolean gate
 * said "some live pass exists" and the row reader returned every pass; the app's second filter hid it from the
 * dashboard, which is exactly why a fake-store test stayed green. The live check (a rolled-back transaction against
 * project `dtfvyvhziduhkkazpblb` on 2026-12-14) caught it: the owning wallet returned 1 row and a second wallet
 * returned 0 after the fix, where before it returned 1. This file is the cheap guard that keeps `$1` in place.
 */

const SQL = readFileSync(new URL("../sql/wallet-owner.sql", import.meta.url), "utf8");

const FUNCTIONS = ["vouchguard_wallet_owns_pass", "vouchguard_passes_for_owner_wallet"];

/** The declaration and body of one function, from its `create or replace` to the closing `$$;`. */
function functionSource(name) {
  const start = SQL.indexOf(`function public.${name}`);
  assert.ok(start >= 0, `${name} must be in the migration`);
  const end = SQL.indexOf("$$;", start);
  assert.ok(end > start, `${name} must close its dollar-quoted body`);
  return SQL.slice(start, end + 3);
}

function functionBody(name) {
  const source = functionSource(name);
  const start = source.indexOf("as $$");
  assert.ok(start >= 0, `${name} must have an as $$ body`);
  return source.slice(start + "as $$".length);
}

test("the wallet functions bind the argument with $1, never a column of the same name", () => {
  for (const name of FUNCTIONS) {
    const body = functionBody(name);
    assert.match(body, /lower\(\$1\)/, `${name} must compare the argument, not the column`);
    assert.doesNotMatch(
      body,
      /lower\(owner_wallet\)/,
      `${name} uses lower(owner_wallet); inside a SQL function that is the column and the filter matches every row`,
    );
  }
});

test("the ownership gate counts only a live pass", () => {
  const body = functionBody("vouchguard_wallet_owns_pass");
  assert.match(body, /p\.owner_wallet = lower\(\$1\)/, "the filter must be the argument");
  assert.match(body, /p\.revoked_at is null/, "a revoked pass is not a way in");
  assert.match(body, /p\.expires_at > now\(\)/, "an expired pass is not a way in");
  assert.match(body, /select exists/, "the gate returns one boolean, not a row");
});

test("the wallet row reader is scoped to the argument and ordered newest first", () => {
  const body = functionBody("vouchguard_passes_for_owner_wallet");
  assert.match(body, /where p\.owner_wallet = lower\(\$1\)/, "the read must be scoped to the signed address");
  assert.match(body, /order by p\.created_at desc/, "the dashboard expects newest first");
});

test("both functions are security definer with a pinned search_path", () => {
  for (const name of FUNCTIONS) {
    const source = functionSource(name);
    assert.match(source, /security definer/, `${name} must run as definer: the caller is anon`);
    assert.match(source, /set search_path = public, pg_temp/, `${name} must pin its search path`);
  }
  // The public role is revoked before the narrow grant; a function left executable by PUBLIC defeats the grant.
  for (const name of FUNCTIONS) {
    assert.match(
      SQL,
      new RegExp(`revoke all on function public\\.${name}\\(text\\) from public;`),
      `${name} must revoke PUBLIC before granting`,
    );
    assert.match(
      SQL,
      new RegExp(`grant execute on function public\\.${name}\\(text\\) to anon, authenticated;`),
      `${name} must grant only the two roles the app uses`,
    );
  }
});

test("the migration is additive and the CAIP-10 owner is constrained", () => {
  assert.match(SQL, /add column if not exists owner_wallet text/, "the column is additive, never a rewrite");
  assert.match(
    SQL,
    /owner_wallet ~ '\^eip155:8453:0x\[0-9a-f\]\{40\}\$'/,
    "an owner wallet is Base CAIP-10, lower-case",
  );
  assert.doesNotMatch(SQL, /drop column|delete from|truncate/i, "the migration must not destroy a row");
});
