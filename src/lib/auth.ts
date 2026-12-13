import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { db } from "@/lib/db";
import { createAuditRepository } from "@/lib/audit";
import {
  SESSION_FRESH_AGE_SECONDS,
  authAccount,
  authAdvanced,
  authDatabaseHooks,
  authIpAddress,
  authRateLimit,
  linkFreshnessGuard,
  resolveTrustedOrigins,
  socialProviders,
} from "@/lib/auth-config";
import { reportAuthError, reportAuthLog } from "@/lib/auth-error";
import { guardFactory } from "@/lib/db-error";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import * as schema from "@/lib/schema";
import { parseTrustedProxies } from "@/lib/trusted-proxies";

const audit = createAuditRepository(db);

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: resolveTrustedOrigins(env.BETTER_AUTH_URL, env.BETTER_AUTH_TRUSTED_ORIGINS),
  rateLimit: authRateLimit,
  advanced: {
    ...authAdvanced,
    ipAddress: authIpAddress(parseTrustedProxies(env.AUTH_TRUSTED_PROXIES)),
  },
  // Both replace Better Auth's defaults, which print the error object (SQL parameters included).
  onAPIError: { onError: (error) => reportAuthError(error) },
  logger: { log: (level, message, ...args) => reportAuthLog(level, message, args) },
  // Guarded: a failing query must not reach Better Auth's router, which prints unknown errors
  // (`# SERVER_ERROR:`) whole, SQL parameters and password hash included.
  database: guardFactory(
    drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
  ),
  emailAndPassword: {
    enabled: true,
  },
  socialProviders: socialProviders({
    googleClientId: env.GOOGLE_CLIENT_ID,
    googleClientSecret: env.GOOGLE_CLIENT_SECRET,
    linkedinClientId: env.LINKEDIN_CLIENT_ID,
    linkedinClientSecret: env.LINKEDIN_CLIENT_SECRET,
  }),
  // ADR 0016: no linking by e-mail alone, no provider tokens at rest, a recent sign-in to link.
  account: authAccount,
  session: { freshAge: SESSION_FRESH_AGE_SECONDS },
  hooks: { before: linkFreshnessGuard },
  databaseHooks: authDatabaseHooks(async (event, userId, provider) => {
    try {
      await audit.record(userId, event, { provider });
    } catch {
      // The sign-in itself succeeded; a lost audit row is reported, not turned into a failure.
      log.error({ event: "audit.write_failed", code: event, userId });
    }
  }),
});

export type Session = typeof auth.$Infer.Session;
export type User = typeof auth.$Infer.Session.user;
