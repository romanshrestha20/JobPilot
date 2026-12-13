# ADR 0019: LinkedIn is sign-in only; professional-profile import stays disabled

- **Status:** Accepted 2026-12-03 by the owner ("LinkedIn professional-history import stays disabled
  unless documented LinkedIn approval is obtained"). Implemented the same day.
- **Related:** ADR 0016, `src/lib/auth.ts`, `src/lib/auth-config.ts`, `src/app/(app)/account/`.

## Context

LinkedIn's self-service "Sign In with LinkedIn using OpenID Connect" product grants `openid`, `profile`
and `email`. Its userinfo answer holds the member's subject, name, given and family name, picture,
locale, and e-mail with a verified flag. It does **not** hold a headline, experience, education or
skills; those need LinkedIn partner products that JobPilot does not have. Scraping LinkedIn or using
undocumented endpoints is forbidden (`AGENTS.md`).

## Decision

1. LinkedIn is a sign-in and account-linking provider under ADR 0016, nothing more.
   Scopes: `openid profile email`.
2. **What is imported:** the subject (as the account key), the name (only when a new JobPilot account
   is created) and the e-mail with LinkedIn's verified flag. The picture is not stored. Nothing is
   written to the candidate profile; the profile has no name or photo field.
3. Before connecting, the Account page states exactly that: "LinkedIn shares your name and e-mail
   address. JobPilot does not import your experience, education or skills from LinkedIn."
4. **Professional-profile import is disabled.** No code path, flag or UI offers it. If LinkedIn grants
   a partner product, a new ADR names the permitted fields, the review flow (suggestions only, as for
   CV import) and the evidence of approval, before any code.
5. The LinkedIn provider in Better Auth authenticates with the authorization code and reads userinfo
   with the access token; it does not use PKCE or validate an ID token. State is still checked by
   Better Auth, the token is used once and then dropped (ADR 0016, decision 6).

## Consequences

- "Import from LinkedIn" in the roadmap means sign-in only in P0. To bring LinkedIn experience into a
  profile, a user can export their LinkedIn profile as a PDF and upload it through CV import.
