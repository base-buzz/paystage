/**
 * The RecordSeal MCP server (stdio).
 *
 * Tools:
 *   get_trial_key           — POST /v1/keys/trial; issues a 50-credit trial key (no card),
 *                             returns it once and writes it to a local 0600 file
 *   recordseal_trial_key    — the same trial-key issuance under its published name (no local write)
 *   recordseal_query_entity — POST /v1/query/entity; 1 credit; returns the schema-matched
 *                             answer and its signed `_provenance` receipt
 *
 * What is true today: the API has no data ingestion, so a query returns
 * `answer.status: "incomplete-coverage"` with zero facts and an explicit coverage block.
 * The API is not deployed yet; RECORDSEAL_API_URL=http://127.0.0.1:8787 points this server
 * at a local `wrangler dev`. Nothing here claims the API is live.
 */

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

import { issueTrialKey, queryEntity, RecordSealApiError } from "./client.js";

const pkg = createRequire(import.meta.url)("../package.json");

export const SERVER_NAME = "recordseal";
export const SERVER_VERSION = pkg.version;

export const SERVER_INSTRUCTIONS = [
  "RecordSeal API (recordseal.app) for autonomous data synthesis and entity resolution.",
  "Call get_trial_key once to obtain a trial API key (50 credits, no card); the key is returned to you once and written to a local file with mode 0600 (default ~/.recordseal/api_key, override with RECORDSEAL_KEY_FILE), so store it and reuse it, or set RECORDSEAL_API_KEY instead. recordseal_trial_key is the same call under its published name.",
  "Then call recordseal_query_entity (1 credit per call).",
  "The API has no data ingestion yet: a query returns answer.status 'incomplete-coverage' with zero facts, the unchecked source list and a signed _provenance receipt. That is an honest empty answer, not a finding.",
  "RecordSeal reports what was found and which sources were checked; it never returns a safety, lien-free, credit, eligibility or dispatch verdict.",
  "The API is not deployed yet. Set RECORDSEAL_API_URL to a local origin (http://127.0.0.1:8787) to use a local `wrangler dev`.",
].join(" ");

function okResult(payload) {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

export const DEFAULT_KEY_FILE = join(".recordseal", "api_key");

/** Local file the trial key is written to: RECORDSEAL_KEY_FILE or ~/.recordseal/api_key. */
export function defaultKeyFile() {
  return process.env.RECORDSEAL_KEY_FILE || join(homedir(), DEFAULT_KEY_FILE);
}

/** Write the key as plain text with mode 0600 (and correct an existing file's mode). */
export function writeKeyFile(filePath, apiKey) {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  writeFileSync(filePath, `${apiKey}\n`, { encoding: "utf8", mode: 0o600 });
  chmodSync(filePath, 0o600);
  return filePath;
}

function errorResult(error) {
  const details =
    error instanceof RecordSealApiError
      ? { code: error.code, status: error.status, message: error.message, body: error.body }
      : { code: "unexpected_error", message: error instanceof Error ? error.message : String(error) };
  return { content: [{ type: "text", text: JSON.stringify({ error: details }, null, 2) }], isError: true };
}

export function createServer(options = {}) {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      // Declaring resources/prompts with no entries makes the SDK answer resources/list
      // and prompts/list with empty results instead of "method not found".
      capabilities: { resources: {}, prompts: {} },
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  const apiUrl = options.apiUrl ?? process.env.RECORDSEAL_API_URL ?? "https://api.recordseal.app";
  const apiKey = options.apiKey ?? process.env.RECORDSEAL_API_KEY;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  const trialKeyInputSchema = {
    email: z.string().email().max(254).optional().describe("Optional contact address for evaluation records."),
    use_case: z.string().max(500).optional().describe("What you intend to use the API for (e.g. commercial real estate underwriting)."),
  };

  // Keep the published tool name working for existing 0.1.x clients; it never writes a file.
  server.registerTool(
    "recordseal_trial_key",
    {
      description:
        "Issue a RecordSeal trial API key: 50 credits, no credit card. The key is shown once — store it; the API keeps only a hash. Optional email is for the operator's evaluation records and use_case describes the intended use. This creates a key and is not a read-only call. get_trial_key does the same and also saves the key locally with mode 0600.",
      annotations: {
        title: "Issue a RecordSeal trial API key (50 credits, no card)",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      inputSchema: trialKeyInputSchema,
    },
    async (input) => {
      try {
        return okResult(await issueTrialKey(input, { apiUrl, fetch: fetchImpl }));
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_trial_key",
    {
      description:
        "Issue a RecordSeal trial API key: 50 credits, no credit card. The key is returned to you once and written to a local file with mode 0600 (default ~/.recordseal/api_key, override with RECORDSEAL_KEY_FILE); the API keeps only a hash. Optional email is for the operator's evaluation records and use_case describes the intended use. This creates a key and is not a read-only call.",
      annotations: {
        title: "Issue a RecordSeal trial API key (50 credits, no card) and save it locally",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      inputSchema: trialKeyInputSchema,
    },
    async (input) => {
      try {
        const payload = await issueTrialKey(input, { apiUrl, fetch: fetchImpl });
        if (typeof payload?.api_key !== "string" || payload.api_key === "") {
          throw new RecordSealApiError("The trial endpoint returned no api_key.", { code: "missing_api_key_in_response" });
        }
        const filePath = options.keyFile ?? defaultKeyFile();
        try {
          writeKeyFile(filePath, payload.api_key);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    error: {
                      code: "key_file_write_failed",
                      message: `The trial key was issued but could not be written to ${filePath}: ${message}`,
                    },
                    api_key: payload.api_key,
                    saved_to: null,
                  },
                  null,
                  2,
                ),
              },
            ],
            isError: true,
          };
        }
        return okResult({ ...payload, saved_to: filePath });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "recordseal_query_entity",
    {
      description:
        "Query one entity (for example a US parcel) for 1 credit. Returns the locked answer/receipt contract: answer.status, answer.facts, answer.coverage, and a signed _provenance receipt naming the licence check. There is no data ingestion yet, so the answer is honestly 'incomplete-coverage' with zero facts; the receipt still proves the issuer signed that answer. This spends a credit, so it is not read-only. Reports what was found, never a safety or lien-free verdict.",
      annotations: {
        title: "Query a RecordSeal entity (1 credit, signed receipt)",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
      inputSchema: {
        entity: z
          .string()
          .min(1)
          .max(40)
          .describe("Entity type. The v1 contract names: parcel, company, entity, address."),
        id: z.string().min(1).max(200).describe("The entity identifier, e.g. a parcel number."),
        jurisdiction: z.string().max(100).optional().describe("Jurisdiction, e.g. US-CO-Larimer."),
        api_key: z
          .string()
          .optional()
          .describe("API key for this call. Defaults to RECORDSEAL_API_KEY; call get_trial_key first if you have none."),
      },
    },
    async (input) => {
      try {
        return okResult(
          await queryEntity(
            { entity: input.entity, id: input.id, jurisdiction: input.jurisdiction, api_key: input.api_key },
            { apiUrl, apiKey, fetch: fetchImpl },
          ),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return server;
}

export async function startServer() {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
