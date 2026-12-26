import {
  BOARD_JSON_METRIC,
  BOARD_JSON_SCHEMA_ID,
  BOARD_JSON_SCHEMA_URL,
  BOARD_JSON_SOURCE_NAME,
  BOARD_JSON_UNIT,
} from "@/lib/board-json";

/**
 * `/board.schema.json` — the JSON Schema for `/board.json` (#1096).
 *
 * Written beside the data and pointed at by the payload's `$schema`, like `/directory.schema.json`. Every row
 * requires `capturedAt` and `source`, so a figure without provenance does not validate against the contract.
 */
export const dynamic = "force-static";

const SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: BOARD_JSON_SCHEMA_URL,
  title: "402board ranking",
  description:
    "The 402board host-listing ranking by 7-day USDC transfers from the x402 Observatory provider capture. " +
    "A row is a host listing, not a seller; the source-reported transfer count is chain-undocumented. " +
    "Every row carries the source and capture date of its figure.",
  type: "object",
  required: ["schema", "capturedAt", "metric", "source", "rows"],
  properties: {
    $schema: { const: BOARD_JSON_SCHEMA_URL },
    schema: { const: BOARD_JSON_SCHEMA_ID },
    capturedAt: { type: "string", format: "date", description: "The capture date of every figure in the document." },
    metric: {
      const: BOARD_JSON_METRIC,
      description: "The ranked metric: USDC transfers to payout addresses in the observatory's 7-day window.",
    },
    source: {
      type: "object",
      required: ["name", "url", "capturedOn", "definition"],
      properties: {
        name: { const: BOARD_JSON_SOURCE_NAME },
        url: { type: "string", format: "uri" },
        capturedOn: { type: "string", format: "date" },
        definition: { type: "string", minLength: 1 },
      },
    },
    rows: {
      type: "array",
      items: {
        type: "object",
        required: ["host", "payee", "value", "unit", "source", "capturedAt"],
        properties: {
          host: { type: "string", minLength: 1, description: "The host listing, as captured." },
          payee: {
            type: ["string", "null"],
            description: "The host's primary payee from the payee sweep, or null when the sweep recorded none.",
          },
          value: { type: "number", minimum: 0, description: "USDC transfers to the payout address in the 7-day window." },
          unit: {
            const: BOARD_JSON_UNIT,
            description: "The unit of value: USDC transfers over the capture's 7-day window.",
          },
          source: {
            type: "string",
            minLength: 1,
            description: "Where the figure came from — required on every row; a figure without provenance is not valid.",
          },
          capturedAt: {
            type: "string",
            format: "date",
            minLength: 1,
            description:
              "When the figure was captured — required on every row; a figure without provenance is not valid.",
          },
        },
      },
    },
  },
} as const;

export function GET() {
  return new Response(JSON.stringify(SCHEMA, null, 2), {
    headers: {
      "content-type": "application/schema+json; charset=utf-8",
      "cache-control": "public, max-age=86_400",
      "access-control-allow-origin": "*",
    },
  });
}
