#!/usr/bin/env node
/**
 * Guard the demand units (#1518, R497/R499).
 *
 *   node scripts/check-demand-units.mjs
 *   node scripts/check-demand-units.mjs --surface <path>...
 *   node scripts/check-demand-units.mjs --self-test
 *
 * Fails when:
 *   - the method page or the glossary omits the definition of **registered account** (free, not a buyer),
 *     **paid call** (a settled x402 USDC payment to a listed API, not by itself demand, with its concentration
 *     fields) or **inference token** (Router Compute or prepaid balance, not a paid Call);
 *   - the vAPI example omits the 200,000 accounts / 188K paid calls / 1B inference tokens, the 1M vAPI pool, the
 *     repeated-script-call rule, the measured vAPI-routed volume and the LI.FI concentration, or says the public
 *     Call data can separate the 188K from Earn quest participation;
 *   - a seller-milestone rule does not require a unit, paid volume and distinct paying buyers;
 *   - the generated glossary is stale against `docs/glossary.md`;
 *   - a demand claim cites an account or token count without its unit, paid volume and distinct paying buyers.
 *
 * Exit 0 green · 1 a violation · 2 cannot verify (unreadable input). Exit 2 is not a pass.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GLOSSARY = "docs/glossary.md";
const GENERATED = "apps/console/src/lib/glossary.generated.ts";
const METHOD_PAGES = [
  "apps/console/src/app/board-site/method/page.tsx",
  "apps/console/src/app/board/method/page.tsx",
];

/** What every explanatory surface (both method pages and the glossary) must say. */
const REQUIRED = [
  [/registered account/i, "defines registered account"],
  [/not a buyer/i, "says a registered account is not a buyer"],
  [/free sign-?up|registered accounts? (?:are|is) free|are free/i, "says a registered account is free"],
  [/paid call/i, "defines paid call"],
  [/settled x402/i, "says a paid call is a settled x402 USDC payment"],
  [/not by itself demand/i, "says a paid call is not by itself demand"],
  [/inference token/i, "defines inference token"],
  [/router/i, "says inference tokens are Router usage"],
  [/prepaid/i, "says inference tokens can be prepaid Router balance"],
  [/not a paid call/i, "says an inference token is not a paid Call"],
  [/unique paying wallets/i, "names unique paying wallets"],
  [/top-payer share/i, "names top-payer share"],
  [/median payer spend/i, "names median payer spend"],
  [/top-listing share/i, "names top-listing share"],
  [/200,?000|200k/i, "cites vAPI's 200,000 registered accounts"],
  [/188k|188,000/i, "cites vAPI's +188K paid API calls"],
  [/1b\b|1 billion/i, "cites vAPI's 1B inference tokens"],
  [/1m vapi|1m .*reward pool/i, "cites the 1M vAPI reward pool"],
  [/repeated/i, "states the repeated-call rule"],
  [/script/i, "states that repeated script calls count"],
  [/platform\/campaign usage/i, "says the vAPI figures are platform/campaign usage"],
  [/218,?556/, "cites 218,556 vAPI-routed transactions"],
  [/\$467\.77/, "cites $467.77 vAPI-routed paid volume"],
  [/\$0\.00214|0\.00214/, "cites $0.00214 per call"],
  [/4\.7%/, "cites 4.7% of Call transactions"],
  [/0\.18%/, "cites 0.18% of volume"],
  [/li\.fi/i, "names the LI.FI worked example"],
  [/42\.2%/, "cites LI.FI's 42.2% share"],
  [/29,?517/, "cites 29,517 LI.FI calls"],
  [/69,?926/, "cites 69,926 vAPI-routed 7-day calls"],
  [/79\.8%/, "cites the 79.8% top-10 payer share"],
  [/\$0\.002\b/, "cites the $0.002 median payer spend"],
  [/cannot separate/i, "says the public Call data cannot separate the 188K from Earn quest participation"],
  [/seller.milestone/i, "states the seller-milestone rule"],
  [/paid volume/i, "requires a seller milestone to name paid volume"],
  [/distinct paying buyers/i, "requires a seller milestone to name distinct paying buyers"],
];

const ACCOUNT_COUNT =
  /\b\d[\d,]*(?:\.\d+)?\s*(?:k\b|m\b|b\b|thousand\b|million\b|billion\b)?\s*(?:(?:registered|active|free|total|monthly|new)\s+)*(?:accounts?|users?|sign-?ups?|members?|customers?)\b/i;
const TOKEN_COUNT =
  /\b\d[\d,]*(?:\.\d+)?\s*(?:k\b|m\b|b\b|thousand\b|million\b|billion\b)?\s*(?:(?:router|inference|model|llm)\s+)*(?:tokens?|inference\s+requests?)\b/i;
const DEMAND_SIGNAL = /\b(demand|buyers?|customers?|adoption|traction)\b/i;
const EXPLANATORY =
  /not a buyer|not buyers|not a customer|not customer|not by itself demand|not a paid call|not paid demand|not demand|cannot separate|cannot be|platform\/campaign usage|registration count|campaign traction|registered accounts? (?:are|is) free|free sign-?up|router usage/i;
const PAID_VOLUME = /\$\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,.]*\s*USDC\b|\bpaid volume\b/i;
const PAYING_BUYERS =
  /\b(?:distinct|unique)\s+(?:paying\s+)?(?:buyers?|payers?|wallets?)\b|\bpaying buyers\b|\bunique paying wallets\b/i;

const decodeEntities = (text) =>
  text
    .replace(/&rsquo;|&#8217;/g, "'")
    .replace(/&lsquo;|&#8216;/g, "'")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;|&#38;/g, "&")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&nbsp;|&#160;/g, " ");

/** Plain text from TSX/Markdown so a claim is read as a reader sees it. */
export function plainText(text) {
  return decodeEntities(
    String(text)
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|li|div|dd|dt|h[1-6]|section|tr|td|th|article|header)>/gi, "\n\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/\*\*/g, "")
      .replace(/`/g, "")
      .replace(/[ \t]+/g, " "),
  );
}

/**
 * A demand claim that cites an account or token count must name the unit, paid volume and the distinct paying
 * buyers in the same paragraph. A sentence explaining that the count is not demand is not a demand claim.
 */
export function demandClaimProblems(text, label = "surface") {
  const problems = [];
  const blocks = plainText(text)
    .split(/\n\s*\n/)
    .map((block) => block.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  for (const block of blocks) {
    const sentences = block.split(/(?<=[.!?])\s+(?=[A-Z0-9$("'])/).map((s) => s.trim()).filter(Boolean);
    for (const sentence of sentences) {
      const account = sentence.match(ACCOUNT_COUNT);
      const token = sentence.match(TOKEN_COUNT);
      if (!account && !token) continue;
      if (!DEMAND_SIGNAL.test(sentence)) continue;
      if (EXPLANATORY.test(sentence)) continue;
      const sniff = sentence.slice(Math.max(0, sentence.length - 260));
      if (account && !/registered\s+accounts?/i.test(account[0]) && !/registered\s+accounts?/i.test(sniff)) {
        problems.push(`${label}: "${account[0]}" is cited as demand without naming the unit "registered account"`);
      }
      if (token && !/inference\s+tokens?/i.test(token[0]) && !/inference\s+tokens?/i.test(sniff)) {
        problems.push(`${label}: "${token[0]}" is cited as demand without naming the unit "inference token"`);
      }
      if (!PAID_VOLUME.test(block)) {
        problems.push(`${label}: a demand claim cites an account or token count without paid volume`);
      }
      if (!PAYING_BUYERS.test(block)) {
        problems.push(`${label}: a demand claim cites an account or token count without distinct paying buyers`);
      }
    }
  }
  return problems;
}

function selfTest() {
  const cases = [
    {
      name: "account count as demand without volume or buyers",
      text: "vAPI's 200,000 registered accounts prove paid demand.",
      expect: [/paid volume/i],
    },
    {
      name: "unitless user count as demand",
      text: "vAPI's 200k users prove paid demand, with $467.77 paid volume and 318 unique paying wallets.",
      expect: [/registered account/i],
    },
    {
      name: "token count as demand without volume or buyers",
      text: "vAPI's 1B tokens show buyer demand.",
      expect: [/inference token|paid volume/i],
    },
    {
      name: "account count with volume but no distinct paying buyers",
      text: "vAPI's 200,000 registered accounts show paid demand, with $467.77 in paid volume.",
      expect: [/distinct paying buyers/i],
    },
  ];
  const failures = [];
  for (const item of cases) {
    const problems = demandClaimProblems(item.text, "self-test");
    for (const pattern of item.expect) {
      if (!problems.some((problem) => pattern.test(problem))) {
        failures.push(`${item.name}: expected ${pattern}, got ${problems.length ? problems.join("; ") : "no problem"}`);
      }
    }
  }
  const good = demandClaimProblems(
    "vAPI's 200,000 registered accounts, 1B inference tokens and +188K paid calls are platform/campaign usage, not buyer demand.",
    "self-test",
  );
  if (good.length > 0) failures.push(`an explanatory sentence failed: ${good.join("; ")}`);
  if (failures.length > 0) {
    for (const failure of failures) console.error(`demand-units self-test: ${failure}`);
    process.exit(1);
  }
  console.log(`demand-units self-test: ${cases.length} bad claim fixtures fail, 1 explanatory fixture passes`);
  process.exit(0);
}

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`usage: check-demand-units.mjs [--surface <path>]... [--self-test]

Exit 0 the method pages, glossary and demand claims obey the units · 1 a violation · 2 cannot verify.
Exit 2 is not a pass.`);
  process.exit(0);
}
if (argv.includes("--self-test")) selfTest();

const surfaces = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === "--surface" && argv[i + 1] && !argv[i + 1].startsWith("--")) surfaces.push(argv[++i]);
  else if (argv[i].startsWith("--surface=")) surfaces.push(argv[i].slice("--surface=".length));
}

const unreadable = (message) => {
  console.error(`check-demand-units: cannot verify — ${message}`);
  process.exit(2);
};

const read = (rel) => {
  const full = resolve(ROOT, rel);
  if (!existsSync(full)) unreadable(`missing ${rel}`);
  try {
    return readFileSync(full, "utf8");
  } catch (error) {
    unreadable(`cannot read ${rel}: ${String(error?.message ?? error)}`);
  }
};

const problems = [];
const glossaryText = read(GLOSSARY);
const generatedText = read(GENERATED);
const expectedGenerated = `/**
 * GENERATED from docs/glossary.md — do not edit.
 *
 * The console deploys without the repository, so the glossary has to be compiled in rather than read at runtime.
 * Regenerate with \`node scripts/sync-glossary.mjs --write\`; \`--check\` fails when this file is stale.
 */
export const GLOSSARY_MARKDOWN = ${JSON.stringify(glossaryText)};
`;
if (generatedText !== expectedGenerated) {
  problems.push(`${GENERATED} is stale against ${GLOSSARY} — run scripts/sync-glossary.mjs --write`);
}

const explanatory = [];
for (const rel of METHOD_PAGES) {
  const text = read(rel);
  explanatory.push({ label: rel, text });
  if (!text.includes("demand-units:start") || !text.includes("demand-units:end")) {
    problems.push(`${rel}: missing the demand-units section markers`);
  }
}
explanatory.push({ label: GLOSSARY, text: glossaryText });

for (const target of explanatory) {
  for (const [pattern, description] of REQUIRED) {
    if (!pattern.test(target.text)) problems.push(`${target.label}: ${description}`);
  }
  for (const problem of demandClaimProblems(target.text, target.label)) problems.push(problem);
}

for (const surface of surfaces) {
  const full = resolve(surface);
  if (!existsSync(full)) unreadable(`surface not found: ${full}`);
  const text = readFileSync(full, "utf8");
  for (const problem of demandClaimProblems(text, `surface ${full}`)) problems.push(problem);
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`  DEMAND ${problem}`);
  console.error(`demand-units: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(
  `demand-units: ${METHOD_PAGES.length} method pages + ${GLOSSARY} define the units, the vAPI example and the milestone rule; demand claims carry unit, paid volume and distinct paying buyers`,
);
