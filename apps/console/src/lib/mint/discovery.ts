/**
 * The discovery document agents read to compare minted endpoints in one call.
 *
 * One response carries the contract's schema id, the handshake and envelope shapes, and every minted endpoint with
 * its own uptime and last-success timestamp beside it. Endpoints are kept in registry order: there is deliberately
 * no sort by uptime, no rank, and no badge. The numbers are the sort; the document only reports them.
 */
import type { HostedEndpoint } from "../hosted-endpoints";
import {
  MINT402_CONTRACT_VERSION,
  MINT402_DISCOVERY_SCHEMA_ID,
  MINT402_ENVELOPE_SCHEMA_ID,
  buildContractDescriptor,
  hostedEndpointView,
} from "./contract";

export interface HostedEndpointHealth {
  slug: string;
  checks: number;
  successes: number;
  last_checked_at: string | null;
  last_success_at: string | null;
  last_status: number | null;
}

export interface DiscoveryRegistryState {
  available: boolean;
  source?: "supabase" | "file";
  reason?: string;
}

function healthMap(
  health: Map<string, HostedEndpointHealth> | Record<string, HostedEndpointHealth> | undefined,
): Map<string, HostedEndpointHealth> {
  if (health instanceof Map) return health;
  return new Map(Object.entries(health ?? {}));
}

export function buildMint402Discovery(input: {
  origin: string;
  endpoints: HostedEndpoint[];
  health?: Map<string, HostedEndpointHealth> | Record<string, HostedEndpointHealth>;
  healthAvailable?: boolean;
  registry: DiscoveryRegistryState;
  generatedAt?: string;
}) {
  const health = healthMap(input.health);
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  return {
    schema_id: MINT402_ENVELOPE_SCHEMA_ID,
    discovery_schema_id: MINT402_DISCOVERY_SCHEMA_ID,
    contract_version: MINT402_CONTRACT_VERSION,
    contract: buildContractDescriptor(),
    registry: input.registry,
    health: {
      available: input.healthAvailable ?? true,
      window: "all-time",
      note: "per-endpoint observations recorded by the endpoint route; null uptime means no observation yet",
    },
    endpoints: input.endpoints.map((endpoint) => hostedEndpointView(endpoint, health.get(endpoint.slug) ?? null, input.origin)),
    generated_at: generatedAt,
  };
}

export function buildMint402EndpointDiscovery(input: {
  origin: string;
  endpoint: HostedEndpoint;
  health?: HostedEndpointHealth | null;
  generatedAt?: string;
}) {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const endpoint = hostedEndpointView(input.endpoint, input.health ?? null, input.origin);
  return {
    schema_id: MINT402_ENVELOPE_SCHEMA_ID,
    discovery_schema_id: MINT402_DISCOVERY_SCHEMA_ID,
    contract_version: MINT402_CONTRACT_VERSION,
    contract: buildContractDescriptor(),
    endpoint,
    /**
     * The same remote the endpoint's own `/.well-known/mcp.json` card carries (#1260), so a crawler that reads
     * only the discovery document still gets a non-null `remotes` entry for this endpoint.
     */
    remotes: endpoint.remotes,
    generated_at: generatedAt,
  };
}
