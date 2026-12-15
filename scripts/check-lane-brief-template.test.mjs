import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBriefText, checkTemplate } from "./check-lane-brief-template.mjs";

test("the committed lane brief template carries every UI checklist item", () => {
  assert.deepEqual(checkTemplate(), []);
});

test("a brief without the screenshot sizes, models or checks is refused", () => {
  const problems = checkBriefText("# Lane brief\n\n## Rules\n- no push\n", "fixture");
  assert.ok(problems.some((p) => p.includes("UI checklist")));
  assert.ok(problems.some((p) => p.includes("1624x1050")));
  assert.ok(problems.some((p) => p.includes("google/gemini-3-flash-preview")));
  assert.ok(problems.some((p) => p.includes("scripts/check-visual.mjs")));
});
