import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * The reachable edit half of #1307, checked without a DOM.
 *
 * An `updatePass` that no page calls is not "the owner can edit", and a policy that does not name `revoked_at is null`
 * is not "an update cannot un-revoke". These source assertions keep the form, the action and the SQL policy together.
 */
const APP = join(import.meta.dirname, "..");
const ROOT = join(APP, "..", "..");
const read = (...parts) => readFileSync(join(...parts), "utf8");

const ACTIONS = read(APP, "src/app/dashboard/actions.ts");
const DETAIL = read(APP, "src/app/dashboard/passes/[serial]/page.tsx");
const SQL = read(APP, "sql/pass_edit.sql");
const SPEC = read(ROOT, "docs/specs/vouchguard-passes.md");

test("the dashboard has an update action wired to updatePass", () => {
  assert.match(ACTIONS, /export async function updatePassAction\(formData: FormData\)/);
  assert.match(ACTIONS, /updatePass\(session, passId,/);
  assert.match(ACTIONS, /formData\.get\("max_per_call_usdc"\)/);
  assert.match(ACTIONS, /formData\.get\("expires_at"\)/);
  assert.match(ACTIONS, /revalidatePath\(`\/dashboard\/passes\//);
});

test("the pass detail page renders the edit form for an active pass only", () => {
  assert.match(DETAIL, /action=\{updatePassAction\}/);
  assert.match(DETAIL, /<input type="hidden" name="id" value=\{pass\.id\}/);
  assert.match(DETAIL, /name="max_per_call_usdc"/);
  assert.match(DETAIL, /name="max_per_day_usdc"/);
  assert.match(DETAIL, /name="expires_at"/);
  assert.match(DETAIL, /name="payees"/);
  assert.match(DETAIL, /canEdit=\{!session\.walletAddress && stored\.pass\.status === "active"\}/);
  assert.match(DETAIL, /This pass is revoked/);
  assert.match(DETAIL, /A revoke is terminal/);
  assert.match(DETAIL, /cannot be edited/);
});

test("the update policy refuses a revoked row in both USING and WITH CHECK", () => {
  assert.match(SQL, /drop policy if exists "vouchguard_passes_update_own"/);
  assert.match(SQL, /using \(owner_id = \(select auth\.uid\(\)\) and revoked_at is null\)/);
  assert.match(SQL, /with check \(owner_id = \(select auth\.uid\(\)\) and revoked_at is null\)/);
});

test("the spec no longer claims there is no update policy, and names the live one", () => {
  assert.equal(SPEC.includes("There is no update or delete policy yet"), false);
  assert.match(SPEC, /vouchguard_passes_update_own/);
  assert.match(SPEC, /revoked_at is null/);
});
