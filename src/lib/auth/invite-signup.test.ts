import { describe, expect, it } from "vitest";
import {
  INVITE_TOKEN_METADATA_KEY,
  inviteTokenFromUserMetadata,
  postSignupDestination,
} from "./invite-signup";

describe("postSignupDestination", () => {
  it("sends invite + session straight to join (confirm email off)", () => {
    expect(
      postSignupDestination({ inviteToken: "abc", hasSession: true }),
    ).toBe("join");
  });

  it("keeps invite + no session on check-email (confirm email on)", () => {
    expect(
      postSignupDestination({ inviteToken: "abc", hasSession: false }),
    ).toBe("check_email");
  });

  it("sends self-serve + session to dashboard", () => {
    expect(
      postSignupDestination({ inviteToken: null, hasSession: true }),
    ).toBe("dashboard");
  });

  it("keeps self-serve + no session on check-email", () => {
    expect(
      postSignupDestination({ inviteToken: undefined, hasSession: false }),
    ).toBe("check_email");
  });

  it("treats blank invite as self-serve", () => {
    expect(
      postSignupDestination({ inviteToken: "  ", hasSession: true }),
    ).toBe("dashboard");
  });
});

describe("inviteTokenFromUserMetadata", () => {
  it("reads the invite_token key", () => {
    expect(
      inviteTokenFromUserMetadata({ [INVITE_TOKEN_METADATA_KEY]: "tok" }),
    ).toBe("tok");
  });

  it("returns null for missing / blank / wrong type", () => {
    expect(inviteTokenFromUserMetadata(null)).toBeNull();
    expect(inviteTokenFromUserMetadata({})).toBeNull();
    expect(
      inviteTokenFromUserMetadata({ [INVITE_TOKEN_METADATA_KEY]: "  " }),
    ).toBeNull();
    expect(
      inviteTokenFromUserMetadata({ [INVITE_TOKEN_METADATA_KEY]: 1 }),
    ).toBeNull();
  });
});
