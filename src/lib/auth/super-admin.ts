// ============================================================
// Super-Admin Guard (Server-Only)
//
// Authorizes SaaS operators listed in the server-only env var
// `SUPER_ADMIN_EMAILS` (comma-separated, case-insensitive).
// Never expose this list via NEXT_PUBLIC_*.
// ============================================================

import { createClient } from "@/lib/supabase/server";

export class SuperAdminAuthError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SuperAdminAuthError";
    this.status = status;
  }
}

export function getSuperAdminEmails(): string[] {
  const raw = process.env.SUPER_ADMIN_EMAILS ?? "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export async function requireSuperAdmin(): Promise<{
  userId: string;
  email: string;
}> {
  const allowList = getSuperAdminEmails();
  if (allowList.length === 0) {
    throw new SuperAdminAuthError(
      "SUPER_ADMIN_EMAILS is not configured on the server",
      403,
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || !user.email) {
    throw new SuperAdminAuthError("Authentication required", 401);
  }

  if (!allowList.includes(user.email.toLowerCase())) {
    throw new SuperAdminAuthError("Forbidden: super-admin access required", 403);
  }

  return { userId: user.id, email: user.email };
}
