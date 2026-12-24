import { GET as contractGET } from "@/app/api/mint/contract/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** The well-known spelling of mint402's discovery document, re-exported from the one handler. */
export const GET = contractGET;
