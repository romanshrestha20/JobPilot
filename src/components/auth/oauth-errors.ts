/**
 * Messages for the `?error=` code Better Auth adds when an OAuth sign-in or link fails (ADR 0016).
 * Only codes from this fixed list are shown; anything else gets the generic message, so a crafted
 * link cannot put its own text on the page.
 */
const MESSAGES: Record<string, string> = {
  account_not_linked:
    "An account with this email address already exists. Sign in with your password, then connect this provider from Account settings.",
  "account not linked":
    "An account with this email address already exists. Sign in with your password, then connect this provider from Account settings.",
  email_does_not_match:
    "That account uses a different email address. You can only connect an account with the same email address as your JobPilot account.",
  account_already_linked_to_different_user:
    "That account is already connected to another JobPilot account.",
  unable_to_link_account:
    "That account could not be connected. The provider must confirm your email address.",
  email_not_verified: "The provider has not verified your email address.",
  email_not_found: "The provider did not share an email address, which JobPilot needs.",
  access_denied: "You cancelled at the provider. Nothing was changed.",
  state_mismatch: "The sign-in link expired or was used twice. Please try again.",
  please_restart_the_process: "The sign-in link expired or was used twice. Please try again.",
  invalid_code: "The sign-in link expired or was used twice. Please try again.",
  no_code: "The provider did not complete the sign-in. Please try again.",
  unable_to_get_user_info: "The provider could not be reached. Please try again later.",
  signup_disabled: "Signing up with this provider is not available.",
};

export const GENERIC_OAUTH_ERROR = "The sign-in could not be completed. Please try again.";

/** The message for an error code from the address bar, or null when there is no error. */
export function oauthErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return MESSAGES[code.toLowerCase()] ?? GENERIC_OAUTH_ERROR;
}

export const PROVIDER_LABELS = { google: "Google", linkedin: "LinkedIn" } as const;
