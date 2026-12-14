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
import {
  PolicyError,
  PolicyRefusalError,
  loadPolicyFile,
  type McpPayPolicy,
} from "./policy.js";
import {
  InspectError,
  confirmPayee,
  formatInspection,
  readChallenge,
} from "./inspect.js";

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

export const HELP = `paystage-mcp-pay <url> --policy policy.json [options]
       paystage-mcp-pay inspect <url> [options]
       paystage-mcp-pay confirm <url> --policy policy.json

Proxy a remote x402-charging MCP server to a stdio host, or read its first
challenge before anything is signed.

Commands:
  inspect <url>            Read the unpaid 402 and print payee, atomic amount,
                           scheme and network. Needs no key and writes nothing.
  confirm <url>            Print the same terms, then add that payee to
                           allowed_pay_to in the policy. This is the first-run
                           payee confirmation; nothing is written until the
                           payee has been printed.
  (no command)             Run the stdio proxy.

Proxy options:
  --policy <path>          Spend policy file (required)
  --network <caip2>        Network to register a signer for (repeatable;
                           defaults: eip155:8453, eip155:84532)

Inspect options:
  --policy <path>          Optional: use the policy's network and asset to pick
                           the offer a later confirm would add
  --network <caip2>        Prefer this offered network
  --asset <address>        Prefer this offered asset

Confirm options:
  --policy <path>          Spend policy file (required); its network and asset
                           choose the offer

Common options:
  --help                   Show this help
  --version                Show the version

Environment:
  PAYSTAGE_PRIVATE_KEY     0x-prefixed 32-byte key used to sign x402 payments.
                           Read once, never printed. Not needed by inspect.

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

const CAIP2 = /^[a-z0-9-]+:[A-Za-z0-9._:-]+$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function httpUrl(raw: string, label = "<url>"): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new CliError(`${label} is not a valid URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CliError(`${label} must be http(s), got ${parsed.protocol}`);
  }
  return parsed.toString();
}

function takeValue(argv: string[], index: number, flag: string): { value: string; next: number } {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new CliError(`${flag} requires a value`);
  }
  return { value, next: index + 1 };
}

export interface ParsedInspect {
  url: string;
  policyPath?: string;
  network?: string;
  asset?: string;
  help: boolean;
  version: boolean;
}

export function parseInspectArgs(argv: string[]): ParsedInspect {
  let url: string | undefined;
  let policyPath: string | undefined;
  let network: string | undefined;
  let asset: string | undefined;
  let help = false;
  let version = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--version" || arg === "-v") {
      version = true;
    } else if (arg === "--policy" || arg.startsWith("--policy=")) {
      const taken = arg.startsWith("--policy=")
        ? { value: arg.slice("--policy=".length), next: index }
        : takeValue(argv, index, "--policy");
      policyPath = taken.value;
      index = taken.next;
    } else if (arg === "--network" || arg.startsWith("--network=")) {
      const taken = arg.startsWith("--network=")
        ? { value: arg.slice("--network=".length), next: index }
        : takeValue(argv, index, "--network");
      network = taken.value;
      index = taken.next;
    } else if (arg === "--asset" || arg.startsWith("--asset=")) {
      const taken = arg.startsWith("--asset=")
        ? { value: arg.slice("--asset=".length), next: index }
        : takeValue(argv, index, "--asset");
      asset = taken.value;
      index = taken.next;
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
      ...(policyPath !== undefined ? { policyPath } : {}),
      ...(network !== undefined ? { network } : {}),
      ...(asset !== undefined ? { asset } : {}),
      help,
      version,
    };
  }
  if (url === undefined) throw new CliError("inspect needs a <url> of the remote MCP server");
  if (network !== undefined && !CAIP2.test(network)) {
    throw new CliError(`--network must be a CAIP-2 identifier such as eip155:8453, got ${network}`);
  }
  if (asset !== undefined && !ADDRESS.test(asset)) {
    throw new CliError(`--asset must be a 0x-prefixed 20-byte address, got ${asset}`);
  }
  return {
    url: httpUrl(url),
    ...(policyPath !== undefined ? { policyPath } : {}),
    ...(network !== undefined ? { network } : {}),
    ...(asset !== undefined ? { asset } : {}),
    help: false,
    version: false,
  };
}

export interface ParsedConfirm {
  url: string;
  policyPath: string;
  help: boolean;
  version: boolean;
}

export function parseConfirmArgs(argv: string[]): ParsedConfirm {
  let url: string | undefined;
  let policyPath: string | undefined;
  let help = false;
  let version = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--version" || arg === "-v") {
      version = true;
    } else if (arg === "--policy" || arg.startsWith("--policy=")) {
      const taken = arg.startsWith("--policy=")
        ? { value: arg.slice("--policy=".length), next: index }
        : takeValue(argv, index, "--policy");
      policyPath = taken.value;
      index = taken.next;
    } else if (arg.startsWith("-")) {
      throw new CliError(`unknown option ${arg}`);
    } else if (url === undefined) {
      url = arg;
    } else {
      throw new CliError(`unexpected argument ${arg}`);
    }
  }

  if (help || version) {
    return { url: url ?? "", policyPath: policyPath ?? "", help, version };
  }
  if (url === undefined) throw new CliError("confirm needs a <url> of the remote MCP server");
  if (policyPath === undefined) {
    throw new CliError("confirm needs --policy policy.json so it can add the payee to that file");
  }
  return { url: httpUrl(url), policyPath, help: false, version: false };
}

/** The key is validated by shape and passed straight to the signer. Nothing here echoes it. */
export function readPrivateKey(env: NodeJS.ProcessEnv): `0x${string}` {  const key = env.PAYSTAGE_PRIVATE_KEY;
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

/** One product-name prefix, never two: `PolicyRefusalError` already carries it. */
function productLine(message: string): string {
  return message.startsWith("paystage mcp-pay: ") ? message : `paystage mcp-pay: ${message}`;
}

async function runInspect(argv: string[], stdout: Writer, stderr: Writer): Promise<number> {
  try {
    const args = parseInspectArgs(argv);
    if (args.help) {
      stdout.write(HELP);
      return 0;
    }
    if (args.version) {
      stdout.write(`${VERSION}\n`);
      return 0;
    }

    let network = args.network;
    let asset = args.asset;
    if (args.policyPath !== undefined) {
      const policy = await loadPolicyFile(args.policyPath);
      network = network ?? policy.network;
      asset = asset ?? policy.asset;
    }

    // Read only: no key, no policy write, no payment header.
    const result = await readChallenge(args.url, { network, asset });
    stdout.write(formatInspection(result));
    return 0;
  } catch (error) {
    if (error instanceof PolicyError || error instanceof CliError) {
      stderr.write(`${productLine(error.message)}\n`);
      return 2;
    }
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`${productLine(message)}\n`);
    return 1;
  }
}

async function runConfirm(argv: string[], stdout: Writer, stderr: Writer): Promise<number> {
  let printed = false;
  try {
    const args = parseConfirmArgs(argv);
    if (args.help) {
      stdout.write(HELP);
      return 0;
    }
    if (args.version) {
      stdout.write(`${VERSION}\n`);
      return 0;
    }

    const result = await confirmPayee({
      url: args.url,
      policyPath: args.policyPath,
      // This runs before `addPayeeToPolicy`. If it throws, the file is untouched.
      onInspect: (inspection) => {
        stdout.write(formatInspection(inspection));
        printed = true;
      },
    });

    stdout.write(
      result.added
        ? `paystage mcp-pay: confirmed: added ${result.payee} to allowed_pay_to in ${result.policyPath}\n`
        : `paystage mcp-pay: confirmed: ${result.payee} is already in allowed_pay_to in ${result.policyPath}\n`,
    );
    return 0;
  } catch (error) {
    if (error instanceof PolicyError || error instanceof CliError) {
      stderr.write(`${productLine(error.message)}\n`);
      return 2;
    }
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(
      `${productLine(printed ? `the payee above was printed, but the policy was not changed: ${message}` : message)}\n`,
    );
    return 1;
  }
}

/**
 * Run the proxy, inspect or confirm. Returns a process exit code; it does not call `process.exit`,
 * so the caller decides.
 */
export async function runCli(options: RunCliOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const connect = options.connect ?? connectRemote;
  const key = env.PAYSTAGE_PRIVATE_KEY;
  const writeErr = (text: string) => stderr.write(`${scrubKey(text, key)}\n`);

  // Subcommands come first: `inspect` needs no key and writes nothing, so it must not fall into the
  // proxy path that reads a policy and a signer.
  const [command, ...rest] = argv;
  if (command === "inspect") return runInspect(rest, stdout, stderr);
  if (command === "confirm") return runConfirm(rest, stdout, stderr);

  let parsed: ParsedCli | undefined;
  try {
    parsed = parseCliArgs(argv);
    if (parsed.help) {
      stdout.write(HELP);
      return 0;
    }
    if (parsed.version) {
      stdout.write(`${VERSION}\n`);
      return 0;
    }

    const policy: McpPayPolicy = await loadPolicyFile(parsed.policyPath);
    const privateKey = readPrivateKey(env);
    const client = await buildX402Client(privateKey, parsed.networks);
    const payingFetch = createPayingFetch({ policy, client });
    const connected = await connect({
      url: parsed.url,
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
    if (error instanceof PolicyError || error instanceof CliError) {
      writeErr(productLine(error.message));
      return 2;
    }
    if (error instanceof PolicyRefusalError && parsed !== undefined) {
      writeErr(productLine(error.message));
      // The refusal already named the exact JSON line. This is the command that performs the
      // confirmation the line describes, with the real URL and policy path rather than placeholders.
      writeErr(
        `paystage mcp-pay: hint: check the payee above, then run "paystage-mcp-pay confirm ${parsed.url} --policy ${parsed.policyPath}"`,
      );
      return 1;
    }
    const message = error instanceof Error ? error.message : String(error);
    writeErr(productLine(message));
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
