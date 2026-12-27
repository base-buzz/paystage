# Federal Register OFAC notice fixtures (#2127, #2136)

Read **2026-12-27** from the Federal Register API. Tests run offline from these files; only
`scripts/join-removed-addresses-fr.mjs --live` calls the API.

| File | FR URL | What it is |
|---|---|---|
| `tornado-search-0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc.json` | `https://www.federalregister.gov/api/v1/documents.json?conditions[term]=0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc` | Search response: 4 documents, 2025-05096 first, then three 2022 Tornado Cash notices. |
| `2025-05096.json` | `https://www.federalregister.gov/api/v1/documents/2025-05096.json` | FR Doc 2025-05096, *Notice of OFAC Sanctions Action*: publication_date 2025-03-26, citation 90 FR 13823, `dates`: "This action was issued on March 21, 2025. See Supplementary Information section." There is no `action_date` field. |
| `2025-05096.txt` | `https://www.federalregister.gov/documents/full_text/text/2025/03/26/2025-05096.txt` | The notice raw text, verbatim. |
| `removed-13.json` | — | The 13 removed rows as input to the offline join, from `origin/lane/2122-address-history` `packages/preflight/src/sanctioned-address-index.ts` (12 TORNADO CASH ETH + 1 FAYZIMATOV XBT). Not on main. |

`manifest.json` records the same URLs, the read date and the sha256 of each fixture. The JSON
fixtures carry a `_fixture` header with `url`, `readDate` and a note.

## What the notice actually contains

The 2025-05096 notice prints **90 TORNADO CASH `Digital Currency Address--ETH` tokens** — 89 valid
40-hex addresses plus one malformed 39-hex token — and **8 SEMENOV, Roman** addresses printed twice
(`--From--` and `--To--`), for **98 unique tokens**. `R955` said "35"; a plain regex over the raw
text finds 35 prefix/address pairs because many prefixes and addresses wrap across lines and
page breaks. Counted with line-wrapped tokens joined, the notice has 90 Tornado entries, not 35.
`parseNoticeEthAddresses` counts 98.

The malformed token is `0x03893a7c463ae47d46bc7f091665f1893656003` (39 hex). The revoked SDN
address is `0x03893a7c7463ae47d46bc7f091665f1893656003`; the notice drops the nibble `7`. The join
does not silently repair it: exact token matching is tried first, and the one-hex-nibble omission
is accepted only as a guarded near-match recorded as
`addressMatch: "one-hex-nibble-omitted-in-notice"` with `noticeAddressAsPrinted` preserved. That is
the only near-match in this notice; the other 11 removed Tornado addresses match exactly.

## Offline fetch behaviour

`createOfflineFetch(dir)` serves `documents.json` from a per-address search fixture when one
exists, otherwise it reuses the single cached Tornado search response and still requires the
notice text to contain the address. Document JSON and raw text are keyed by document number. A
candidate whose document or raw-text fixture is absent is skipped (never fabricated); a fetch or
parse failure is a real error. This is why the offline Fayzimatov run can check the 2025-05096
fixture and reject it while the 2022-24794 removal notice has no cached full text.

## Live calls used

Three, read 2026-12-27: the search above, the document JSON, and the raw text. No other live
Federal Register request was made for this lane. The older 2022 candidate documents are not
cached; live mode fetches them when it needs them.


## #2136 — the added-address (`listedFrom`) fixtures

Read **2026-12-27** from the Federal Register API. The same offline rule applies: only
`scripts/join-removed-addresses-fr.mjs --live` / `scripts/join-listed-from-fr.mjs --live` call
the API; tests read these files.

| file | FR URL | what it is |
|---|---|---|
| `2025-15668.json` | `https://www.federalregister.gov/api/v1/documents/2025-15668.json` | FR Doc 2025-15668, *Notice of OFAC Sanctions Action*: publication_date 2025-08-18, citation 90 FR 40146, `dates`: "This action was issued on August 14, 2025. See SUPPLEMENTARY INFORMATION for relevant dates." No `action_date` field. The body names GARANTEX EUROPE OU (ent 36025) and prints its updated address set. |
| `2025-15668.txt` | `https://www.federalregister.gov/documents/full_text/text/2025/08/18/2025-15668.txt` | The notice raw text, verbatim. |
| `2026-05114.json` | `https://www.federalregister.gov/api/v1/documents/2026-05114.json` | FR Doc 2026-05114, *Notice of OFAC Sanctions Action*: publication_date 2026-03-17, citation 91 FR 12904, `dates`: "This action was issued on March 12, 2026. See SUPPLEMENTARY INFORMATION for relevant dates." No `action_date` field. The body updates SIM, Hyon Sop (ent 42498) with `--From--`/`--To--`; the `--To--` block prints the 8 SDN gains. |
| `2026-05114.txt` | `https://www.federalregister.gov/documents/full_text/text/2026/03/17/2026-05114.txt` | The notice raw text, verbatim. |

The search fixtures are named `search-<term>.json` (the term verbatim, including spaces/commas);
`manifest.json` lists every term, URL, count, document numbers and sha256 under `listedFrom`. The
14 EVM gains return their notice; the entity searches (`Garantex`, `SIM, Hyon Sop`) return the
candidate notices used by the fallback.

### The 15 gains and their dates

| entity | gains | notice | published | action date |
|---|---:|---|---|---|
| GARANTEX EUROPE OU (ent 36025) | 7 (`0x57ec…`, `0x7ced…`, `0x8dce…`, `0xb338…`, `0xd850…`, `0xf437…`, Tron `TFwj…gaU`) | FR 2025-15668 | 2025-08-18 | **2025-08-14** |
| SIM, Hyon Sop (ent 42498) | 8 (`0x747a…`, `0x76ea…`, `0xd04e…`, `0xfb3e…`, `0xfda1…`, `TGXE…`, `TNTF…`, `TPDL…`) | FR 2026-05114 | 2026-03-17 | **2026-03-12** |

All 15 addresses are confirmed in the notice texts (`findAddressInNotice`); `listedFrom` is the
notice action date. Addresses on the same entity that were already listed in 2024 keep the baseline
date. A gained address with no confirming notice keeps the snapshot first-seen and gets
`listedFromEstimated: true`.

### The Tron address the search index misses — and the correction to the shorthand

The SDN prints GARANTEX's Tron address as the **26-char** `TFwjPScaJRCbSWVAywE1S1WgaU`.
The FR search for that address term returns **0** documents (`search-TFwjPScaJRCbSWVAywE1S1WgaU.json`).
The 2025-15668 body prints the **full 34-char** `TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD`, of which the
SDN string is a prefix. The join therefore searches the entity (`Garantex`), reads the notice body,
and confirms the SDN string in the text (`matchedIn: "body"`, `addressMatch: "exact"`,
`noticeAddressAsPrinted: "TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD"`).

**Correction to the R961 shorthand on 2026-12-27:** R961 said "the Tron address returns 0 in
search". That is true for the SDN-printed 26-char form the join searches. An FR search for the full
34-char notice form returned **1** (2025-15668) when checked on 2026-12-27
(`search-TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD.json`). The body read is still required because the
address the index carries is the SDN string, and the join's rule is the address must be in the
notice text — never inferred from the entity alone.

### Offline fetch fallback

`createOfflineFetch(dir)` prefers the cached `tornado-search-*.json` response when an address
search has no per-address fixture. This keeps the #2127 removal join deterministic now that #2136
adds many `search-*.json` fixtures. #2136 tests provide a per-term fixture for every search they
expect, so they do not use the fallback.

`docs/state/sanctions/listed-from-notices.json` is generated offline from these fixtures by
`node scripts/join-listed-from-fr.mjs --offline-dir scripts/fixtures/fr-ofac-notice` and applied to
the generated index by `node scripts/apply-listed-from.mjs`; the rebuild's `--join-fr` applies both
joins live.
