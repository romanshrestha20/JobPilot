# ADR 0016: External identity providers (Google, LinkedIn) and account linking

- **Status:** Accepted 2026-12-03 by the owner (expanded P0: "Google sign-in with secure OIDC account
  linking", "LinkedIn OIDC sign-in"). Implemented the same day.
- **Related:** ADR 0019 (LinkedIn boundaries), `src/lib/auth.ts`, `src/lib/auth-config.ts`,
  `src/lib/audit.ts`, `src/app/(app)/account/`, `src/components/auth/`, `docs/security.md`.

## Context

Google sign-in existed since 2026-10-30 through Better Auth's built-in provider (`openid email profile`,
authorization code with PKCE, ID token checked for issuer, audience, signature and age by Better Auth).
The audit on 2026-12-03 found three gaps:

1. **Implicit linking by email.** Better Auth links an OAuth identity to an existing user with the same
   e-mail address when both sides count as verified (`oauth2/link-account.mjs`, `handleOAuthUserInfo`).
   JobPilot never verifies e-mail for password accounts, so today this was refused only by accident,
   and the user then saw a dead end.
2. **Tokens at rest.** Better Auth stores the provider's access, refresh and ID tokens in the `account`
   table in plain text. JobPilot calls no Google or LinkedIn API, so it has no need for them.
3. **No way to connect or disconnect** an identity from a signed-in account.

## Decision

1. **Providers.** Email and password, Google OIDC (`openid email profile`) and LinkedIn OIDC
   (`openid profile email`), each enabled only when its complete server-only credential pair is configured. No
   other scope is requested from either provider: no Drive, Gmail, Contacts, or LinkedIn member data.
2. **Durable key.** An external identity is the pair `(provider_id, account_id)` in Better Auth's
   `account` table, where `account_id` is the provider's subject (`sub`). E-mail is never the key.
3. **No implicit linking.** `account.accountLinking.disableImplicitLinking = true`. Signing in with a
   provider whose e-mail matches an existing user creates no link and no new user; the sign-in page
   explains that the user should sign in the usual way and connect the provider from Account settings.
4. **Explicit linking, recent sign-in.** Linking runs from `/account` through Better Auth's
   `linkSocial`, which needs a session. A `hooks.before` guard refuses `/link-social` unless the session
   was created in the last 10 minutes (`session.freshAge = 600`), which is also what Better Auth's own
   `unlinkAccount` and other sensitive endpoints then require. The provider's e-mail must match the
   account's e-mail (`allowDifferentEmails` stays off) and be verified by the provider.
5. **Unlinking.** Through Better Auth's `unlinkAccount` (fresh session). The last way to sign in can
   never be removed (Better Auth refuses; `allowUnlinkingAll` stays off).
6. **No tokens at rest.** `databaseHooks.account.create.before` and `update.before` drop
   `accessToken`, `refreshToken`, `idToken` and their expiry times for every OAuth provider, so the
   `account` row keeps only the identity. `encryptOAuthTokens` is also on, as a second layer should a
   future code path keep a token.
7. **User fields.** `updateUserInfoOnLink` stays off: linking never changes the user's name or e-mail.
   The provider's picture is not stored: `databaseHooks.user.create.before` and `update.before` set
   `image` to null (a provider's `mapProfileToUser` is skipped when user info comes from an override,
   so the hook is the one place that always runs).
8. **Audit.** Linking and unlinking write `audit_event` rows (`auth.account_linked`,
   `auth.account_unlinked`, provider id only). The rows carry no token, e-mail or profile data.

## Consequences

- An existing password user who signs in with Google for the first time is refused with a clear
  message, and must connect Google from Account settings after signing in. This is the price of never
  merging by e-mail.
- A Google user who later wants a password has no "set password" flow yet (not in P0 scope).
- Account recovery: a user who lost access to their provider and has no password cannot recover
  without an operator. Recorded in `docs/progress.md` as a known limit.
- Linking or unlinking with a session older than 10 minutes asks the user to sign in again.
- The callback URLs to register are `${BETTER_AUTH_URL}/api/auth/callback/google` and
  `${BETTER_AUTH_URL}/api/auth/callback/linkedin`. A real round trip with each provider needs the
  owner's OAuth clients and is not run in CI. `src/lib/auth-linking.test.ts` runs Better Auth's real
  endpoints in memory: the full LinkedIn redirect and callback (only its token endpoint stubbed), a
  denied consent, a forged, missing or cookie-less state and a replayed callback for both providers
  (`state_mismatch`, `state_not_found`), the e-mail conflict (`account_not_linked`), and the scopes,
  PKCE and redirect URI in each authorization URL. ID-token signature, issuer, audience and nonce checks
  are Better Auth's own and are not re-tested here.
