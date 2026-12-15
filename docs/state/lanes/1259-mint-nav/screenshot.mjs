import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("/work/.wt/paystage-1284/node_modules/playwright-core");

const here = dirname(fileURLToPath(import.meta.url));
const url = process.argv[2] ?? "http://127.0.0.1:35502/";
const prefix = process.argv[3] ?? "mint402";
const sizes = [
  { name: "1624x1050", width: 1624, height: 1050 },
  { name: "390x844", width: 390, height: 844 },
];

const browser = await chromium.launch({
  executablePath: "/home/dsh/.cache/ms-playwright/chromium_headless_shell-1187/chrome-linux/headless_shell",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-crash-reporter"],
});
for (const size of sizes) {
  const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  const path = join(here, `${prefix}-${size.name}.png`);
  mkdirSync(here, { recursive: true });
  await page.screenshot({ path, fullPage: false });
  console.log(`${path} ${size.width}x${size.height}`);
  await page.close();
}
await browser.close();
