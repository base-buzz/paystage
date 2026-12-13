"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth";
import { issuePass, pkpassReadiness, revokePass, setPassCap } from "@/lib/passes";
import { runtimeEnv } from "@/lib/runtime-env";

/**
 * The dashboard's writes (#607, #1079).
 *
 * Each reads the session itself rather than accepting an owner from the form, so a row's `owner_id` cannot be
 * chosen by the caller. A failure redirects with its **code**, and the page turns that code into a sentence — a
 * server action that silently does nothing is exactly the no-op this lane bans.
 */
export async function issuePassAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/signin?error=sign-in-required");

  const result = await issuePass(session, {
    maxPerCallUsdc: formData.get("max_per_call_usdc"),
    maxPerDayUsdc: formData.get("max_per_day_usdc"),
    maxTotalUsdc: formData.get("max_total_usdc"),
    expiresAt: formData.get("expires_at"),
    payees: formData.get("payees"),
    allowedNetworks: formData.get("allowed_networks"),
  });

  if (!result.ok) {
    // Carry the machine detail beside the fixed sentence, so the next failure names its own status and code.
    const params = new URLSearchParams({ error: result.reason });
    if (result.detail) params.set("detail", result.detail);
    redirect(`/dashboard?${params.toString()}`);
  }

  // Do not build the card just to decide whether one can be built: the four secrets answer that, and the
  // download route builds on demand. The page shows the named reason when they are not all set.
  const card = pkpassReadiness(await runtimeEnv());
  revalidatePath("/dashboard");
  redirect(
    `/dashboard?issued=${encodeURIComponent(result.pass.id)}&card=${card.ready ? "ready" : "unavailable"}`,
  );
}

/** Lower the lifetime cap on one of this session's passes (#1079). */
export async function lowerPassCapAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/signin?error=sign-in-required");
  const id = typeof formData.get("id") === "string" ? String(formData.get("id")) : "";
  const result = await setPassCap(session, id, formData.get("max_total_usdc"));
  const target = `/dashboard/passes/${encodeURIComponent(id)}`;
  if (!result.ok) {
    const params = new URLSearchParams({ error: result.reason });
    if (result.detail) params.set("detail", result.detail);
    redirect(`${target}?${params.toString()}`);
  }
  revalidatePath("/dashboard");
  revalidatePath(target);
  redirect(`${target}?updated=cap`);
}

/** Revoke one of this session's passes (#1079). The next payment attempt names the revocation. */
export async function revokePassAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/signin?error=sign-in-required");
  const id = typeof formData.get("id") === "string" ? String(formData.get("id")) : "";
  const result = await revokePass(session, id);
  const target = `/dashboard/passes/${encodeURIComponent(id)}`;
  if (!result.ok) {
    const params = new URLSearchParams({ error: result.reason });
    if (result.detail) params.set("detail", result.detail);
    redirect(`${target}?${params.toString()}`);
  }
  revalidatePath("/dashboard");
  revalidatePath(target);
  redirect(`${target}?updated=revoked`);
}
