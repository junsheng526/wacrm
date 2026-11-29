// ============================================================
// POST /api/account/convert-invite-pending
//
// Explicit opt-in: turn an invite-path holding account into a
// normal self-serve trial. Used when the invite cannot be
// accepted (expired / used / not found) and the user chooses
// "Start my own workspace" instead of asking for a new invite.
//
// Does NOT call getCurrentAccount — that helper refuses
// invite_pending accounts by design.
// ============================================================

import { NextResponse } from "next/server";

import { INVITE_TOKEN_METADATA_KEY } from "@/lib/auth/invite-signup";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: t("common.unauthorized") },
      { status: 401 },
    );
  }

  const limit = checkRateLimit(
    `convert-invite:${user.id}`,
    RATE_LIMITS.adminAction,
  );
  if (!limit.success) return rateLimitResponse(limit);

  const { data: accountId, error } = await supabase.rpc(
    "convert_invite_pending_to_self_serve",
  );

  if (error) {
    console.error("[convert-invite-pending] RPC error:", error);
    return NextResponse.json(
      { error: t("account.convertInviteFailed") },
      { status: 400 },
    );
  }

  // Drop the invite token from metadata so middleware stops
  // redirecting to /join. Best-effort — convert already succeeded.
  // Supabase merges user_metadata; set the key to null to clear it.
  const { error: metaErr } = await supabase.auth.updateUser({
    data: { [INVITE_TOKEN_METADATA_KEY]: null },
  });
  if (metaErr) {
    console.warn(
      "[convert-invite-pending] could not clear invite_token metadata:",
      metaErr.message,
    );
  }

  return NextResponse.json({ ok: true, accountId });
}
