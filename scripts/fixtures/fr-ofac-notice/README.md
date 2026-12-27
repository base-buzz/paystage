# Federal Register OFAC notice fixtures (#2127, #2142)

Read **2026-12-27** from the Federal Register API. Tests run offline from these files; only
`scripts/join-removed-addresses-fr.mjs --live` and `scripts/join-address-notices-fr.mjs --live`
call the API.

| File | FR URL | What it is |
|---|---|---|
| `tornado-search-0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc.json` | `https://www.federalregister.gov/api/v1/documents.json?conditions[term]=0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc` | Search response: 4 documents, 2025-05096 first, then three 2022 Tornado Cash notices. |
| `2025-05096.json` | `https://www.federalregister.gov/api/v1/documents/2025-05096.json` | FR Doc 2025-05096, *Notice of OFAC Sanctions Action* (singular removal/update): publication_date 2025-03-26, citation 90 FR 13823, `dates`: "This action was issued on March 21, 2025. See Supplementary Information section." There is no `action_date` field. |
| `2025-05096.txt` | `https://www.federalregister.gov/documents/full_text/text/2025/03/26/2025-05096.txt` | The notice raw text, verbatim. |
| `2022-25808.json` | `https://www.federalregister.gov/api/v1/documents/2022-25808.json` | FR Doc 2022-25808, **plural** *Notice of OFAC Sanctions Actions* (designation listing): publication_date 2022-11-28. `dates` says "See SUPPLEMENTARY INFORMATION section for effective date(s)."; the action date is the body sentence "On November 9, 2022, OFAC determined ...". |
| `2022-25808.txt` | `https://www.federalregister.gov/documents/full_text/text/2022/11/28/2022-25808.txt` | The plural notice raw text; it carries **23 of the 514** present SDN addresses (all XBT) and two `[[Page N]]` markers. |
| `2025-15668.json` | `https://www.federalregister.gov/api/v1/documents/2025-15668.json` | FR Doc 2025-15668, **singular** *Notice of OFAC Sanctions Action* (listing): publication_date 2025-08-18, `dates`: "This action was issued on August 14, 2025. ...". |
| `2025-15668.txt` | `https://www.federalregister.gov/documents/full_text/text/2025/08/18/2025-15668.txt` | The singular listing raw text; 19 of the 514 present addresses, including the Garantex TRX wrapped/truncated in the SDN as `TFwjPScaJRCbSWVAywE1S1WgaU`. |
| `scan-corpus.json` | — | Offline corpus manifest for #2142: the plural 2022-25808 and singular 2025-15668 fixtures. |
| `scan-addresses.json` | — | Three target addresses for the offline #2142 scan: one plural match, one singular match, one uncovered snapshot fallback. |
| `removed-13.json` | — | The 13 removed rows as input to the offline join, from `origin/lane/2122-address-history` `packages/preflight/src/sanctioned-address-index.ts` (12 TORNADO CASH ETH + 1 FAYZIMATOV XBT). Not on main. |

`manifest.json` records the same URLs, the read date and the sha256 of each fixture. The JSON
fixtures carry a `_fixture` header with `url`, `readDate` and a note.

## Plural notices (#2142)

`scripts/lib/fr-ofac-notice.mjs` accepts both title forms (`Notice of OFAC Sanctions Action`
and `Notice of OFAC Sanctions Actions`) plus the 7 trailing-period plural variants R969 found.
Address matching uses the text with HTML, `[[Page N]]` markers and all whitespace removed
(`compactNoticeText` / `findAddressInCompactNotice`), so an address split by a line wrap or
page marker is found. `parseActionDate` reads the singular DATES sentence
("This action was issued on ...") and the plural body sentence ("On <date>, OFAC determined ...").

The full live scan is `scripts/join-address-notices-fr.mjs --live`; its committed output is
`docs/state/sanctions/notice-address-coverage.json`. That scan reads the OFAC-agency corpus
2018–2026: 705 plural, 382 singular and 7 trailing-period documents (1,094 in total, the R969
split of the 1,456 OFAC-agency documents). The two fixtures above are the offline test cases,
not the full corpus.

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

#2127: three, read 2026-12-27 — the search above, the document JSON, and the raw text. No other
live Federal Register request was made for that lane. The older 2022 candidate documents are
not cached; live mode fetches them when it needs them.

#2142: two document JSONs and two raw texts (2022-25808 and 2025-15668), plus the OFAC-agency
corpus list and its notice raw texts. The corpus fetch is recorded under `fetch` in
`docs/state/sanctions/notice-address-coverage.json`; its status (fetched / unreadable / partial)
is whatever the run measured.
