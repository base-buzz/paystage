import raw from "@/lib/foundation-members.json";

/**
 * The x402 Foundation member-discovery scan (#1282, R389/R384, read 2026-12-15).
 *
 * One committed snapshot: 64 hostnames linked from x402.org/members (60 member cards and four
 * Foundation page links), 56 reachable, eight paths probed per reachable hostname, 84 paths
 * answering HTTP 200. Six members publish a machine-readable discovery file between them
 * (six OpenAPI specs and one MCP file); none publishes a payment address (`payTo`).
 *
 * Everything the page prints is derived from this JSON rather than retyped in TSX — the
 * numbers live beside the rows that produce them (check-board-numbers).
 */
export interface FoundationDiscoveryFile {
  path: string;
  type: "openapi" | "mcp";
  title: string;
  bytes: number;
  paths: number | null;
  recheckPaths?: number;
  recheckBytes?: number;
  /** The date of the latest re-read, so a stale first read is never printed as current. */
  recheckOn?: string;
  protocols?: string[];
  payableLead?: boolean;
}

export interface FoundationMember {
  name: string;
  tier: string;
  host: string;
  kind: "member" | "page-link";
  reachable: boolean;
  paths200: number;
  discovery: FoundationDiscoveryFile[];
  unreachableStatus?: string;
  note?: string;
}

export interface FoundationMemberScan {
  source: string;
  listPublished: string;
  listModified: string;
  probedOn: string;
  probedAt: string;
  paths: string[];
  pathsPerHost: number;
  payToHits: number;
  payToNote: string;
  correctionNote: string;
  members: FoundationMember[];
}

const scan = raw as FoundationMemberScan;

export const FOUNDATION_MEMBER_SCAN = scan;
export const FOUNDATION_MEMBERS = scan.members;
export const FOUNDATION_REACHABLE_MEMBERS = scan.members.filter((member) => member.reachable);
export const FOUNDATION_UNREACHABLE_MEMBERS = scan.members.filter((member) => !member.reachable);
export const FOUNDATION_DISCOVERY_MEMBERS = FOUNDATION_REACHABLE_MEMBERS.filter(
  (member) => member.discovery.length > 0,
);
export const FOUNDATION_DISCOVERY_FILES = FOUNDATION_DISCOVERY_MEMBERS.flatMap((member) =>
  member.discovery.map((file) => ({ ...file, host: member.host, memberName: member.name })),
);

export interface FoundationCounts {
  listed: number;
  memberCards: number;
  pageLinks: number;
  reachable: number;
  unreachable: number;
  probes: number;
  paths200: number;
  discoveryMembers: number;
  discoveryFiles: number;
  openApiSpecs: number;
  mcpFiles: number;
  payToHits: number;
}

export const FOUNDATION_COUNTS: FoundationCounts = {
  listed: scan.members.length,
  memberCards: scan.members.filter((member) => member.kind === "member").length,
  pageLinks: scan.members.filter((member) => member.kind === "page-link").length,
  reachable: FOUNDATION_REACHABLE_MEMBERS.length,
  unreachable: FOUNDATION_UNREACHABLE_MEMBERS.length,
  probes: FOUNDATION_REACHABLE_MEMBERS.length * scan.pathsPerHost,
  paths200: FOUNDATION_REACHABLE_MEMBERS.reduce((sum, member) => sum + member.paths200, 0),
  discoveryMembers: FOUNDATION_DISCOVERY_MEMBERS.length,
  discoveryFiles: FOUNDATION_DISCOVERY_FILES.length,
  openApiSpecs: FOUNDATION_DISCOVERY_FILES.filter((file) => file.type === "openapi").length,
  mcpFiles: FOUNDATION_DISCOVERY_FILES.filter((file) => file.type === "mcp").length,
  payToHits: scan.payToHits,
};

export const FOUNDATION_PAYABLE_LEAD =
  FOUNDATION_DISCOVERY_FILES.find((file) => file.payableLead) ?? null;

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

export function numberWord(value: number): string {
  return WORDS[value] ?? value.toLocaleString("en-US");
}

function capitalise(value: string): string {
  return value.length === 0 ? value : `${value[0].toUpperCase()}${value.slice(1)}`;
}

/** The row's published sentence, with the count derived from the artefact. */
export function foundationDiscoveryHeadline(): string {
  const counts = FOUNDATION_COUNTS;
  const lead = FOUNDATION_PAYABLE_LEAD;
  const leadPaths = (lead?.recheckPaths ?? lead?.paths)?.toLocaleString("en-US") ?? "an uncounted number of";
  const leadOn = lead?.recheckOn ? ` (read ${lead.recheckOn})` : "";
  return (
    `${capitalise(numberWord(counts.discoveryMembers))} of the Foundation's ${counts.reachable} reachable members ` +
    `publish a machine-readable description: ${numberWord(counts.openApiSpecs)} OpenAPI specs and ` +
    `${numberWord(counts.mcpFiles)} MCP file between them. No discovery file publishes a payTo. ` +
    `One spec — Orthogonal's, ${leadPaths} paths${leadOn} — offers x402, and its live 402s name gateway payees.`
  );
}

export const FOUNDATION_DISCOVERY_HEADLINE = foundationDiscoveryHeadline();

/** True when any member row carries a discovery file that names itself a payment address. */
export function memberDiscoveryPublishesPayTo(member: FoundationMember): boolean {
  return member.discovery.some((file) => /pay_?to/i.test(file.path) || /pay_?to/i.test(file.title));
}
