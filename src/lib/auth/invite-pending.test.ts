import { describe, expect, it } from "vitest";
import type { User } from "@supabase/supabase-js";

import { joinPathForUser } from "./invite-pending";
import { INVITE_TOKEN_METADATA_KEY } from "./invite-signup";

function fakeUser(
  metadata: Record<string, unknown> | undefined,
): User {
  return {
    id: "u1",
    app_metadata: {},
    user_metadata: metadata ?? {},
    aud: "authenticated",
    created_at: "",
  } as User;
}

describe("joinPathForUser", () => {
  it("builds /join/<token> from metadata", () => {
    expect(
      joinPathForUser(
        fakeUser({ [INVITE_TOKEN_METADATA_KEY]: "abc+def" }),
      ),
    ).toBe("/join/abc%2Bdef");
  });

  it("returns null when metadata has no invite token", () => {
    expect(joinPathForUser(fakeUser({}))).toBeNull();
    expect(joinPathForUser(fakeUser(undefined))).toBeNull();
  });
});
