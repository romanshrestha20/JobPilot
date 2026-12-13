import { describe, expect, it } from "vitest";
import { GENERIC_OAUTH_ERROR, oauthErrorMessage } from "./oauth-errors";

describe("oauthErrorMessage", () => {
  it("is null without an error", () => {
    expect(oauthErrorMessage(null)).toBeNull();
    expect(oauthErrorMessage("")).toBeNull();
  });

  it("explains the refused implicit link without merging anything", () => {
    expect(oauthErrorMessage("account_not_linked")).toMatch(/connect this provider/);
  });

  it("never echoes an unknown code", () => {
    const crafted = "Your account is locked, call +1 555 0100";
    expect(oauthErrorMessage(crafted)).toBe(GENERIC_OAUTH_ERROR);
    expect(oauthErrorMessage("<script>")).toBe(GENERIC_OAUTH_ERROR);
  });
});
