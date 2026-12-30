import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecordsealComplianceFromFiles, visibleText } from "./check-recordseal-compliance.mjs";

const PAGE = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1>${body}<a href="/">Home</a><a href="/llms.txt">llms</a></body></html>`;
const L = "apps/recordseal/landing";

function fixture() {
  return {
    [`${L}/index.html`]: PAGE("RecordSeal", '<a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/compliance">Compliance</a>'),
    [`${L}/terms/index.html`]: PAGE(
      "Terms of Service",
      "<p>Not a consumer reporting agency under the FCRA. DPPA-protected lookups are prohibited. This is not legal advice and no warranty is given; the service is provided as is.</p>",
    ),
    [`${L}/privacy/index.html`]: PAGE("Privacy Policy", "<p>We do not use the service for FCRA consumer reports or DPPA-protected lookups.</p>"),
    [`${L}/compliance/index.html`]: PAGE("Compliance", "<p>FCRA and DPPA boundaries. Not legal advice. No warranty; the service is provided as is.</p>"),
    [`${L}/llms.txt`]:
      "# RecordSeal\n> summary\n- Terms: https://recordseal.app/terms\n- Privacy: https://recordseal.app/privacy\n- Compliance: https://recordseal.app/compliance\n",
  };
}

test("visibleText strips scripts, styles and tags", () => {
  assert.equal(visibleText("<style>.x{color:red}</style><script>var safe=1</script><p>Hello &amp; welcome</p>"), "Hello & welcome");
});

test("clean fixture passes", () => {
  assert.deepEqual(checkRecordsealComplianceFromFiles(fixture()), []);
});

test("fails when a legal page is missing", () => {
  const files = fixture();
  delete files[`${L}/compliance/index.html`];
  assert.match(checkRecordsealComplianceFromFiles(files).join("\n"), /compliance\/index\.html: missing/);
});

test("fails when FCRA or DPPA is dropped", () => {
  const files = fixture();
  files[`${L}/privacy/index.html`] = PAGE("Privacy Policy", "<p>No screening.</p>");
  const problems = checkRecordsealComplianceFromFiles(files).join("\n");
  assert.match(problems, /privacy\/index\.html: does not name FCRA/);
  assert.match(problems, /privacy\/index\.html: does not name DPPA/);
});

test("fails when copy calls a record clean, clear or safe", () => {
  const files = fixture();
  files[`${L}/compliance/index.html`] = PAGE("Compliance", "<p>FCRA and DPPA. Not legal advice. No warranty. The record is clean.</p>");
  assert.match(checkRecordsealComplianceFromFiles(files).join("\n"), /calls something "clean"/);
  files[`${L}/llms.txt`] = "# RecordSeal\nhttps://recordseal.app/terms https://recordseal.app/privacy https://recordseal.app/compliance\nThis title is clear.\n";
  assert.match(checkRecordsealComplianceFromFiles(files).join("\n"), /llms\.txt: calls a record "clear"/);
});

test("fails when the not-advice or not-a-warranty stance is missing", () => {
  const files = fixture();
  files[`${L}/terms/index.html`] = PAGE("Terms", "<p>FCRA and DPPA.</p>");
  const problems = checkRecordsealComplianceFromFiles(files).join("\n");
  assert.match(problems, /terms\/index\.html: missing a not-advice statement/);
  assert.match(problems, /terms\/index\.html: missing a not-a-warranty statement/);
});

test("fails when the landing page or llms.txt does not link the legal pages", () => {
  const files = fixture();
  files[`${L}/index.html`] = PAGE("RecordSeal", "<p>No links.</p>");
  files[`${L}/llms.txt`] = "# RecordSeal\n> summary\n";
  const problems = checkRecordsealComplianceFromFiles(files).join("\n");
  assert.match(problems, /index\.html: no link to \/terms/);
  assert.match(problems, /llms\.txt: no link to https:\/\/recordseal\.app\/compliance/);
});
