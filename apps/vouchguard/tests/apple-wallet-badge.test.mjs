import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * #2010: every Add to Wallet surface uses Apple's official badge, and no surface grows a Google
 * Wallet button.
 *
 * This is checked from the sources rather than a DOM, because the failure it guards against is a
 * copy decision: a hand-rolled pill that says the same words looks fine in review and is exactly
 * what Apple's guidelines forbid ("Do not create your own version of the Add to Apple Wallet
 * badge"). The badge file is checked by hash too, so an edited or half-downloaded SVG fails here
 * instead of shipping as a broken image.
 */
const APP = join(import.meta.dirname, "..");
const ROOT = join(APP, "../..");
const read = (...parts) => readFileSync(join(APP, ...parts), "utf8");
/** Comments explain a decision; they are not the rendered surface, so the copy checks read the code without them. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const BADGE_DIR = join(ROOT, "apps/console/public/wallet");
const BADGE = join(BADGE_DIR, "add-to-apple-wallet.svg");
const PROVENANCE = JSON.parse(readFileSync(join(BADGE_DIR, "add-to-apple-wallet.provenance.json"), "utf8"));

const COMPONENT = read("src/components/add-to-apple-wallet.tsx");
const DETAIL = read("src/app/dashboard/passes/[serial]/page.tsx");
const HOME = read("src/app/page.tsx");
const SUPPORT = read("src/lib/wallet-support.ts");

test("the official badge is committed with its provenance and is the file the hash names", () => {
  assert.ok(existsSync(BADGE), `${BADGE} exists`);
  const bytes = readFileSync(BADGE);
  assert.ok(bytes.length > 0, "the badge is not empty");
  assert.equal(createHash("sha256").update(bytes).digest("hex"), PROVENANCE.sha256);
  assert.match(PROVENANCE.source, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:Add_to_Apple_Wallet_badge\.svg$/);
  assert.match(PROVENANCE.guidelines, /add-to-apple-wallet-guidelines/);
  assert.match(PROVENANCE.fetched, /^\d{4}-\d{2}-\d{2}$/, "the asset records the date it was fetched");
  const svg = bytes.toString("utf8");
  assert.match(svg, /viewBox="0 0 110\.095 34\.016"/, "the Commons artwork's own viewBox, unmodified");
});

test("the one badge component renders Apple's artwork at its own ratio, never a restyled button", () => {
  assert.match(COMPONENT, /APPLE_WALLET_BADGE_SRC = "\/wallet\/add-to-apple-wallet\.svg"/);
  assert.match(COMPONENT, /width: 110\.095, height: 34\.016/);
  assert.match(COMPONENT, /alt="Add to Apple Wallet"/);
  // Height is the only dimension set: width follows the artwork's own ratio, so it cannot squash.
  assert.match(COMPONENT, /style=\{\{ height, width: "auto" \}\}/);
  // Clear space is at least .1X on every side (X = badge height); 44px gets 9px (.2X).
  assert.match(COMPONENT, /padding: Math\.ceil\(height \/ 5\)/);
  // No second wallet mark and no Google Wallet option, by construction or by prop.
  assert.doesNotMatch(code(COMPONENT), /Google|Samsung/i);
  assert.doesNotMatch(COMPONENT, /lucide-react/, "the badge is Apple's artwork, not an icon set");
});

test("the pass detail page uses the badge and not a hand-rolled Add to Apple Wallet button", () => {
  assert.match(DETAIL, /<AddToAppleWallet href=\{download\} download=\{`\$\{pass\.id\}\.pkpass`\}/);
  // The badge is inside the ready branch and absent from the unavailable branch, so a card that
  // cannot be built never shows a dead Add to Apple Wallet control.
  const readyAt = DETAIL.indexOf("{readiness.ready ? (");
  const elseAt = DETAIL.indexOf("\n            ) : (", readyAt);
  assert.ok(readyAt !== -1 && elseAt > readyAt, "the readiness branches are readable");
  assert.match(DETAIL.slice(readyAt, elseAt), /<AddToAppleWallet /);
  assert.doesNotMatch(DETAIL.slice(elseAt, DETAIL.indexOf("\n            )}", elseAt)), /<AddToAppleWallet /);
  // A heading may name the action; a control may not hand-roll it. The badge is the only control.
  assert.doesNotMatch(
    code(DETAIL),
    /<(?:Button|a)[^>]*>[\s\S]{0,200}?Add to Apple Wallet/,
    "no Button or anchor is labelled with the badge's words",
  );
});

test("the lander's demo CTA is the badge, and the demo archive is the thing it links to", () => {
  assert.match(HOME, /<AddToAppleWallet href="\/demo\/vouch-demo\.pkpass"/);
  assert.doesNotMatch(HOME, /Add the demo pass to Apple Wallet/);
  // The Apple credit line the guidelines ask for beside legal information.
  assert.match(HOME, /APPLE_TRADEMARK_LINE/);
});

test("the wallet boundary stays Apple-only: no Google Wallet button anywhere in the app", () => {
  for (const [name, source] of [
    ["the badge component", COMPONENT],
    ["the pass detail page", DETAIL],
    ["the lander", HOME],
  ]) {
    assert.doesNotMatch(
      code(source),
      /Google Wallet badge|save-to-google-wallet|pay\.google\.com|Google Pay|Samsung Wallet badge/i,
      name,
    );
  }
  assert.match(SUPPORT, /Apple Wallet only/);
  assert.match(SUPPORT, /Google Wallet, Samsung Wallet and other wallet apps cannot hold this pass yet/);
});
