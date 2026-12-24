import { apiCatalogHeadResponse, apiCatalogResponse } from "@/lib/api-catalog";

/**
 * `/.well-known/api-catalog` on mint402.xyz — RFC 9727 (#1268).
 *
 * Reached through the host-scoped `mintRewrite` in `next.config.ts`; the URL stays
 * `/.well-known/api-catalog` for the agent, not `/mint/.well-known/api-catalog`.
 */
export const dynamic = "force-static";

export function GET() {
  return apiCatalogResponse("mint");
}

export function HEAD() {
  return apiCatalogHeadResponse("mint");
}
