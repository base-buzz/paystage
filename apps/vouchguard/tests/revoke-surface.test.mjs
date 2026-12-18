import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * The reachable half of #1306, checked without a DOM: the detail page's stored-pass branch renders a
 * form wired to the revoke server action, reports the revoke time, and the SQL migration refuses an
 * un-revoke at the database. The behavioural tests live in `revoke-pass.test.ts`.
 */
const APP = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(APP, ...parts), "utf8");

const DETAIL = read("src/app/dashboard/passes/[serial]/page.tsx");
const ACTIONS = read("src/app/dashboard/actions.ts");
const SQL = read("sql/pass_revocation.sql");

test("the stored pass detail renders the revoke form and reports the revoke time", () => {
  assert.match(DETAIL, /import \{[^}]*revokePassAction[^}]*\}/);
  assert.match(DETAIL, /<form action=\{revokePassAction\}/);
  assert.match(DETAIL, /name="id" value=\{pass\.id\}/);
  assert.match(DETAIL, /Revoke pass/);
  assert.match(DETAIL, /Revoked at \{pass\.revokedAt\}/);
  assert.match(DETAIL, /terminal/);
});

test("the server action reads the session, accepts only the pass id, and redirects with the time", () => {
  assert.match(ACTIONS, /export async function revokePassAction/);
  assert.match(ACTIONS, /const session = await getSession\(\)/);
  assert.match(ACTIONS, /const result = await revokePass\(session, id\)/);
  assert.match(ACTIONS, /revoked: result\.pass\.revokedAt/);
  // The form cannot name an owner: the action passes only the id beside the session.
  assert.doesNotMatch(ACTIONS, /revokePass\([^)]*formData\.get\("owner/);
});

test("the SQL migration makes revoke terminal and owner-scoped", () => {
  assert.match(SQL, /vouchguard_passes_update_own/);
  assert.match(SQL, /using \(owner_id = \(select auth\.uid\(\)\)\)/);
  assert.match(SQL, /raise exception 'a revoke is terminal/);
  assert.match(SQL, /vouchguard_passes_revocation_terminal/);
  assert.match(SQL, /revocation_statement/);
});
