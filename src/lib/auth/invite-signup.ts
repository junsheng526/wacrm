// ============================================================
// Invite-path signup helpers — keep invite signups from being
// treated like self-serve trial owners.
//
// The plaintext invite token is stored in auth user_metadata so
// middleware can send the user back to /join/<token> after
// confirm / login. The DB flag `accounts.invite_pending` is the
// source of truth for "this personal account is not a trial yet".
// ============================================================

/** user_metadata key written at signup when `?invite=` is present. */
export const INVITE_TOKEN_METADATA_KEY = "invite_token";

export type PostSignupDestination = "join" | "check_email" | "dashboard";

/**
 * Where to send the browser after a successful `signUp`.
 *
 * - Invite + session (confirm email off) → go straight to redeem.
 * - Invite + no session → show "check your email" (confirm on).
 * - Self-serve + session → dashboard (do not lie about an email).
 * - Self-serve + no session → check email.
 */
export function postSignupDestination(opts: {
  inviteToken: string | null | undefined;
  hasSession: boolean;
}): PostSignupDestination {
  const invite = typeof opts.inviteToken === "string" ? opts.inviteToken.trim() : "";
  if (invite) {
    return opts.hasSession ? "join" : "check_email";
  }
  return opts.hasSession ? "dashboard" : "check_email";
}

/** Read the invite token from Supabase user_metadata, if any. */
export function inviteTokenFromUserMetadata(
  metadata: Record<string, unknown> | null | undefined,
): string | null {
  if (!metadata) return null;
  const raw = metadata[INVITE_TOKEN_METADATA_KEY];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}
