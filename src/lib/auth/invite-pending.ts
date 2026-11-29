// ============================================================
// Server helpers for invite-pending holding accounts.
// ============================================================

import type { SupabaseClient, User } from "@supabase/supabase-js";

import { inviteTokenFromUserMetadata } from "./invite-signup";

/**
 * Whether the caller's personal account is still an invite-path
 * holding cell (`accounts.invite_pending`). Uses the SECURITY
 * DEFINER RPC so middleware does not need a join that depends on
 * PostgREST relationship cache freshness.
 */
export async function isCurrentAccountInvitePending(
  supabase: SupabaseClient,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("current_account_invite_pending");
  if (error) {
    console.error("[invite-pending] RPC error:", error);
    // Fail closed for protected routes: if we cannot tell, treat as
    // not pending so we do not lock out healthy accounts on a
    // transient RPC failure. Middleware still prefers metadata when
    // present for the redirect target.
    return false;
  }
  return data === true;
}

/** Preferred /join/<token> path when metadata still carries the invite. */
export function joinPathForUser(user: User): string | null {
  const token = inviteTokenFromUserMetadata(
    user.user_metadata as Record<string, unknown> | undefined,
  );
  if (!token) return null;
  return `/join/${encodeURIComponent(token)}`;
}
