import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { comparePngs } from "./check-visual.mjs";

async function solid(width, height, colour) {
  return sharp({ create: { width, height, channels: 4, background: colour } }).png().toBuffer();
}

test("identical screenshots pass", async () => {
  const a = await solid(100, 100, { r: 10, g: 20, b: 30, alpha: 1 });
  const b = await solid(100, 100, { r: 10, g: 20, b: 30, alpha: 1 });
  const result = await comparePngs(a, b);
  assert.equal(result.ratio, 0);
  assert.equal(result.pass, true);
});

test("a change under 2% passes, a change over 2% breaks", async () => {
  const base = await solid(100, 100, { r: 10, g: 20, b: 30, alpha: 1 });
  // 100 of 10,000 pixels = 1%
  const raw = await sharp(base).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < 100; i++) {
    raw.data[i * 4] = 255;
    raw.data[i * 4 + 1] = 255;
    raw.data[i * 4 + 2] = 255;
  }
  const onePercent = await sharp(raw.data, { raw: { width: 100, height: 100, channels: 4 } }).png().toBuffer();
  const pass = await comparePngs(base, onePercent);
  assert.ok(pass.ratio > 0 && pass.ratio < 0.02, `ratio ${pass.ratio}`);
  assert.equal(pass.pass, true);

  // 300 of 10,000 pixels = 3%
  for (let i = 100; i < 300; i++) {
    raw.data[i * 4] = 255;
    raw.data[i * 4 + 1] = 255;
    raw.data[i * 4 + 2] = 255;
  }
  const threePercent = await sharp(raw.data, { raw: { width: 100, height: 100, channels: 4 } }).png().toBuffer();
  const fail = await comparePngs(base, threePercent);
  assert.ok(fail.ratio > 0.02, `ratio ${fail.ratio}`);
  assert.equal(fail.pass, false);
});

test("a dimension change fails", async () => {
  const a = await solid(100, 100, { r: 0, g: 0, b: 0, alpha: 1 });
  const b = await solid(100, 90, { r: 0, g: 0, b: 0, alpha: 1 });
  const result = await comparePngs(a, b);
  assert.equal(result.pass, false);
  assert.match(result.reason, /dimension/);
});
