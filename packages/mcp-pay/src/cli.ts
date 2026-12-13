#!/usr/bin/env node
/**
 * `mcp-pay <url> --policy policy.json`
 *
 * The process speaks MCP over stdio to its host and Streamable HTTP to the remote paid server. The
 * private key is read once from `PAYSTAGE_PRIVATE_KEY`, handed to the signer, and never printed:
 * every error is scrubbed against the exact key string before it reaches stderr.
 */

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import type { x402Client } from "@x402/fetch";
import {
  connectRemote,
  createPayingFetch,
  createProxyServer,
  type ConnectedRemote,
} from "./proxy.js";
import { PolicyError, loadPolicyFile, type McpPayPolicy } from "./policy.js";

const VERSION = "0.1.0";
const DEFAULT_NETWORKS = ["eip155:8453", "eip155:84532"];

export interface Writer {
  write(text: string): unknown;
}

export interface RunCliOptions {
  argv?: string[];
  env?: NodeJS.ProcessEnv;
  stdout?: Writer;
  stderr?: Writer;
  /** Test seam: the remote connection is the only part that touches the network. */
  connect?: (options: {
    url: string;
    fetch: typeof globalThis.fetch;
    name: string;
    version: string;
  }) => Promise<ConnectedRemote>;
}

export interface ParsedCli {
  url: string;
  policyPath: string;
  networks: string[];
  help: boolean;
  version: boolean;
}

export class CliError extends Error {
  readonly code = "cli_error";
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

export const HELP = `mcp-pay <url> --policy policy.json [options]

Proxy a remote x402-charging MCP server to a stdio host.

Arguments:
  <url>                    Streamable HTTP endpoint of the remote MCP server

Options:
  --policy <path>          Spend policy file (required)
  --network <caip2>        Network to register a signer for (repeatable;
                           defaults: eip155:8453, eip155:84532)
  --help                   Show this help
  --version                Show the version

Environment:
  PAYSTAGE_PRIVATE_KEY     0x-prefixed 32-byte key used to sign x402 payments.
                           Read once, never printed.

Scope: tools only. Resources, prompts and tools/list_changed are not proxied.
Whether a paid initialize buys the session is unverified; the proxy pays the
challenge the remote asks for on initialize and does not assume more.
`;

export function parseCliArgs(argv: string[]): ParsedCli {
  let url: string | undefined;
  let policyPath: string | undefined;
  const networks: string[] = [];
  let help = false;
  let version = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--version" || arg === "-v") {
      version = true;
    } else if (arg === "--policy") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new CliError("--policy requires a path to policy.json");
      }
      policyPath = value;
      index += 1;
    } else if (arg.startsWith("--policy=")) {
      policyPath = arg.slice("--policy=".length);
    } else if (arg === "--network") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new CliError("--network requires a CAIP-2 network identifier such as eip155:8453");
      }
      networks.push(value);
      index += 1;
    } else if (arg.startsWith("--network=")) {
      networks.push(arg.slice("--network=".length));
    } else if (arg.startsWith("-")) {
      throw new CliError(`unknown option ${arg}`);
    } else if (url === undefined) {
      url = arg;
    } else {
      throw new CliError(`unexpected argument ${arg}`);
    }
  }

  if (help || version) {
    return {
      url: url ?? "",
      policyPath: policyPath ?? "",
      networks: networks.length > 0 ? networks : DEFAULT_NETWORKS,
      help,
      version,
    };
  }

  if (url === undefined) {
    throw new CliError("missing <url> of the remote MCP server");
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new CliError(`<url> is not a valid URL: ${url}`);
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new CliError(`<url> must be http(s), got ${parsedUrl.protocol}`);
  }
  if (policyPath === undefined) {
    throw new CliError("--policy policy.json is required");
  }

  return {
    url: parsedUrl.toString(),
    policyPath,
    networks: networks.length > 0 ? networks : DEFAULT_NETWORKS,
    help: false,
    version: false,
  };
}

/** The key is validated by shape and passed straight to the signer. Nothing here echoes it. */
export function readPrivateKey(env: NodeJS.ProcessEnv): `0x${string}` {
  const key = env.PAYSTAGE_PRIVATE_KEY;
  if (key === undefined || key.length === 0) {
    throw new CliError(
      "PAYSTAGE_PRIVATE_KEY is required: set it to the 0x-prefixed 32-byte key that signs x402 payments",
    );
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new CliError("PAYSTAGE_PRIVATE_KEY is malformed: expected a 0x-prefixed 32-byte hex string");
  }
  return key as `0x${string}`;
}

/** Build the x402 client from the key. viem and the EVM scheme load lazily so non-paying tests stay light. */
export async function buildX402Client(
  privateKey: `0x${string}`,
  networks: string[],
): Promise<x402Client> {
  const [{ privateKeyToAccount }, { ExactEvmScheme, toClientEvmSigner }, { x402Client }] =
    await Promise.all([
      import("viem/accounts"),
      import("@x402/evm"),
      import("@x402/fetch"),
    ]);
  const account = privateKeyToAccount(privateKey);
  const signer = toClientEvmSigner(account);
  const client = new x402Client();
  // PayStage's policy is the per-payment cap; x402's default asset allowlist and spend cap would
  // otherwise answer before the policy hook is reached.
  client.setSpendControls(false);
  for (const network of networks) {
    client.register(network as never, new ExactEvmScheme(signer) as never);
  }
  return client;
}

/** Remove the key from any text before it is written. Case-insensitive: a signer may echo it lowercased. */
export function scrubKey(text: string, key: string | undefined): string {
  if (key === undefined || key.length === 0) return text;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(escaped, "gi"), "[redacted]");
}

/**
 * Run the proxy. Returns a process exit code; it does not call `process.exit`, so the caller decides.
 */
export async function runCli(options: RunCliOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const connect = options.connect ?? connectRemote;
  const key = env.PAYSTAGE_PRIVATE_KEY;
  const writeErr = (text: string) => stderr.write(`${scrubKey(text, key)}\n`);

  try {
    const args = parseCliArgs(argv);
    if (args.help) {
      stdout.write(HELP);
      return 0;
    }
    if (args.version) {
      stdout.write(`${VERSION}\n`);
      return 0;
    }

    const policy: McpPayPolicy = await loadPolicyFile(args.policyPath);
    const privateKey = readPrivateKey(env);
    const client = await buildX402Client(privateKey, args.networks);
    const payingFetch = createPayingFetch({ policy, client });
    const connected = await connect({
      url: args.url,
      fetch: payingFetch,
      name: "paystage-mcp-pay",
      version: VERSION,
    });
    const server = createProxyServer({
      remote: connected.client,
      tools: connected.tools,
      name: "paystage-mcp-pay",
      version: VERSION,
    });
    await server.connect(new StdioServerTransport());
    return 0;
  } catch (error) {
    if (error instanceof PolicyError) {
      writeErr(`paystage mcp-pay: ${error.message}`);
      return 2;
    }
    if (error instanceof CliError) {
      writeErr(`paystage mcp-pay: ${error.message}`);
      return 2;
    }
    const message = error instanceof Error ? error.message : String(error);
    writeErr(`paystage mcp-pay: ${message}`);
    return 1;
  }
}

function isDirectRun(): boolean {
  if (typeof process === "undefined" || !Array.isArray(process.argv) || process.argv[1] === undefined) {
    return false;
  }
  try {
    // `npx` and `.bin` shims hand node a symlink; import.meta.url is the real path.
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const code = await runCli();
  if (code !== 0) process.exitCode = code;
}
