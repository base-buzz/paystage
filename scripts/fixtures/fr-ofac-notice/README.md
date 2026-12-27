# Federal Register OFAC notice fixtures (#2127)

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
