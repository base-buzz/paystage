import { NextResponse } from "next/server";
import { BUILD_INFO } from "@/lib/build-info.generated";

export const dynamic = "force-static";

/**
 * What commit is serving VouchGuard (#629).
 *
 * The console and the board have answered this since the 2026-11-19 incident, where a deploy went green on a commit that never left the machine; VouchGuard did
 * not, so the question "is this property current?" had to be answered by comparing a page by hand. A deployment that cannot name its own commit is a deployment
 * nobody can audit.
 */
export async function GET() {
  return NextResponse.json(BUILD_INFO);
}
