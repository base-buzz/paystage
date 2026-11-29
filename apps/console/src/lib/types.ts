import type { ProvenanceLabel } from "./provenance";

/** The four provenance labels an aggregate may count (AGENTS.md rule 3, `lib/provenance.ts`). */
export type EventSource = ProvenanceLabel;

export interface TelemetryEvent { id: string; created_at: string; source: EventSource; kind: string; status: string; latency_ms: number | null; route: string | null; message: string | null; tx_hash: string | null; payer: string | null; /* ours only — see docs/first-payer.md */ external?: boolean | null; }
export interface Incident { id: string; created_at: string; title: string; severity: "info" | "minor" | "major" | "critical"; status: "open" | "resolved" | "monitoring"; summary: string | null; }
export interface StatusFlag { id: string; label: string; severity: "info" | "minor" | "major" | "critical"; active: boolean; detail?: string | null; }
export interface PublicStatus { ok: boolean; uptime_pct: number | null; flags: StatusFlag[]; updated_at: string | null; }
/** One hourly bucket, with all four labels present so a zero is printed instead of omitted. */
export type VolumePoint = { bucket: string } & Record<ProvenanceLabel, number>;
export interface MetricsSummary { configured: boolean; funnel?: { challenges: number; evaluations: number; settles: number }; provenanceCounts24h: Record<ProvenanceLabel, number>; uniquePayers24h: number; issuesOpen: number; uptimePct: number | null; flags: StatusFlag[]; volume: VolumePoint[]; events: TelemetryEvent[]; incidents: Incident[]; generatedAt: string; note?: string; }
