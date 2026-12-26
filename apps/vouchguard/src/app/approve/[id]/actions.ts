"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { approveApproval, revokeApproval, type ApprovalResult } from "@/lib/approval-server";

/**
 * The one-tap writes on `/approve/[id]` (#1179).
 *
 * A form post rather than a client-side fetch: the button works with no JavaScript, the id is read
 * from the form the page rendered, and every failure redirects back with its sentence in `?error=`
 * rather than leaving the page silently unchanged.
 */
function approvalPath(id: string, error?: string): string {
  const base = `/approve/${encodeURIComponent(id)}`;
  return error === undefined ? base : `${base}?error=${encodeURIComponent(error)}`;
}

async function complete(id: string, run: (value: string) => Promise<ApprovalResult>): Promise<never> {
  if (id === "") redirect(approvalPath("unknown", "The approval request id is missing."));
  const result = await run(id);
  revalidatePath(`/approve/${id}`);
  if (!result.ok) {
    redirect(approvalPath(id, result.error));
  }
  redirect(approvalPath(id));
}

export async function approveAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "").trim();
  await complete(id, approveApproval);
}

export async function revokeAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "").trim();
  await complete(id, revokeApproval);
}
