// #2117 fixture baseline — the 2026-12-26 committed meta shape, with these fixture's counts.
export const SANCTIONED_ADDRESS_INDEX_META: SanctionedAddressIndexMeta = {
  "schemaVersion": 1,
  "generatedBy": "scripts/build-sanctioned-address-index.mjs",
  "readDate": "2026-12-26",
  "lists": {
    "ofac-sdn": {
      "label": "OFAC SDN",
      "sourceDate": "2026-12-18",
      "bytes": 841,
      "addresses": 7,
      "clauses": 9,
      "entries": 2
    },
    "eu-fsf-consolidated": {
      "label": "EU FSF consolidated list",
      "sourceDate": "2026-12-16",
      "bytes": 1255,
      "addresses": 9
    },
    "uk-sanctions-list": {
      "label": "UK Sanctions List",
      "sourceDate": "2026-12-23",
      "bytes": 661,
      "addresses": 3
    }
  },
  "un": {
    "label": "UN consolidated list",
    "sourceDate": "2026-12-26",
    "bytes": 240,
    "addresses": 0
  }
};
