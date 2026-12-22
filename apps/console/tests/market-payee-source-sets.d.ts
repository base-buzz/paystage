declare module "*/market-payee-source-sets.mjs" {
  export interface NormalizedEntry {
    address: string;
    network: string;
    raw: { address: string; network: string };
    accepts: number;
  }
  export interface DiffEntry extends NormalizedEntry {
    class: "shared" | "per-route" | "unconfirmed";
    basis: string | null;
  }
  export interface HostRow {
    host: string;
    challengeStatus: number | null;
    challengeRead: boolean;
    challengeUnreadReason: string | null;
    challengeBasis: string | null;
    reportBasis: string | null;
    challenge: NormalizedEntry[];
    report: NormalizedEntry[];
    challengeCount: number;
    reportCount: number;
    reportOnly: DiffEntry[];
    challengeOnly: NormalizedEntry[];
    reportOnlyCount: number;
    challengeOnlyCount: number;
    byClass: Record<"shared" | "per-route" | "unconfirmed", { entries: number; addresses: number; rows: DiffEntry[] }>;
    agrees: boolean;
    wider: boolean;
    notes: string | null;
  }
  export interface SourceSetRecord {
    schema: string;
    at: string | null;
    sources: Record<string, unknown>;
    networkAliases: Record<string, string>;
    sharedSet: { label: string | null; addresses: string[]; basis: string | null };
    caveats: Record<string, unknown>;
    hosts: HostRow[];
    totals: {
      hosts: number;
      hostsAgree: number;
      hostsReportWider: number;
      hostsChallengeUnread: number;
      reportOnlyEntries: number;
      challengeOnlyEntries: number;
    };
  }
  export const SCHEMA: string;
  export const RESEARCH_FILE: string;
  export const CLASSES: string[];
  export function normalizeAddress(address: unknown): string;
  export function normalizeNetwork(network: unknown, aliases?: Record<string, string>): string;
  export function entryKey(entry: { address?: unknown; network?: unknown }, aliases?: Record<string, string>): string;
  export function derivePayeeSourceSets(research: unknown): SourceSetRecord;
  export function sha256(bytes: Uint8Array): string;
  export function sourceSetProblems(record: unknown): string[];
  export function publishedPayeeSetProblems(record: unknown): string[];
  export function sourceSetSurfaceProblems(text: string, label?: string): string[];
}
