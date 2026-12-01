import { z } from "zod";
import { invalidTrustedProxyEntries } from "./trusted-proxies";
import { DEMO_PROVIDER_REFUSAL, isDemoProviderAllowed } from "./ai/demo-policy";

// An unset and a blank variable mean the same thing for optional settings.
const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/**
 * Environment contract. Kept apart from `env.ts` (which is `server-only` and parses at import)
 * so the rules can be unit-tested with plain objects and reused by scripts.
 */
export const envSchema = z
  .object({
    // Deliberately no default: whether NODE_ENV was set at all matters to the demo-provider rule.
    NODE_ENV: z.enum(["development", "test", "production"]).optional(),
    DATABASE_URL: z.url(),
    BETTER_AUTH_URL: z.url(),
    BETTER_AUTH_SECRET: z.string().min(32),
    // Google OAuth is optional. Credentials are server-only: never prefix these with NEXT_PUBLIC_.
    GOOGLE_CLIENT_ID: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    GOOGLE_CLIENT_SECRET: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    // Optional comma-separated extra origins (e.g. a preview domain). BETTER_AUTH_URL is always trusted.
    BETTER_AUTH_TRUSTED_ORIGINS: z.string().optional(),
    // Reverse proxies whose X-Forwarded-For is believed (IPs or CIDRs, comma-separated). Unset
    // means no forwarding header is trusted and authentication rate limits share one bucket.
    AUTH_TRUSTED_PROXIES: z.preprocess(blankToUndefined, z.string().optional()),
    OLLAMA_URL: z.url().default("http://localhost:11434"),
    // The extraction provider. Gemini is the primary provider (ADR 0015), so it is the default and
    // then needs GEMINI_API_KEY and GEMINI_MODEL: an unset key stops the app instead of falling
    // back to another provider. Drafts ignore it: they always use the local Ollama (ADR 0004).
    LLM_PROVIDER: z.enum(["ollama", "gemini", "demo"]).default("gemini"),
    // The Ollama model. Required for `ollama` (checked below); drafts also use it.
    LLM_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    // Optional Ollama model for job drafts only (CV text, cover letters). Unset: drafts use
    // LLM_MODEL. Drafts always run on the local Ollama (ADR 0004; ADR 0012 is not accepted).
    LLM_DRAFT_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    // Upper bound for one model call, in milliseconds.
    LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(60_000),
    EMBED_MODEL: z.string().default("bge-m3"),
    // Gemini (ADR 0013), required when LLM_PROVIDER=gemini. Server-only: never NEXT_PUBLIC_.
    // The model has no default; it is chosen by the synthetic evaluation in ADR 0009.
    GEMINI_API_KEY: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    GEMINI_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
  })
  .superRefine((value, ctx) => {
    if (Boolean(value.GOOGLE_CLIENT_ID) !== Boolean(value.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_CLIENT_ID"],
        message:
          "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must either both be set or both be unset.",
      });
    }
    if (invalidTrustedProxyEntries(value.AUTH_TRUSTED_PROXIES).length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_TRUSTED_PROXIES"],
        message:
          "AUTH_TRUSTED_PROXIES must be a comma-separated list of IP addresses or CIDR ranges.",
      });
    }
    if (value.LLM_PROVIDER === "ollama" && !value.LLM_MODEL) {
      ctx.addIssue({
        code: "custom",
        path: ["LLM_MODEL"],
        message: "LLM_MODEL is required when LLM_PROVIDER=ollama.",
      });
    }
    if (value.LLM_PROVIDER === "gemini") {
      for (const name of ["GEMINI_API_KEY", "GEMINI_MODEL"] as const) {
        if (!value[name]) {
          ctx.addIssue({
            code: "custom",
            path: [name],
            message: `${name} is required when LLM_PROVIDER=gemini.`,
          });
        }
      }
    }
    // Demo output is not model output. Allowed only for an explicit development or test
    // environment, with no override: unset, `production` and anything else are refused.
    if (value.LLM_PROVIDER === "demo" && !isDemoProviderAllowed(value.NODE_ENV)) {
      ctx.addIssue({
        code: "custom",
        path: ["LLM_PROVIDER"],
        message: DEMO_PROVIDER_REFUSAL,
      });
    }
  });

export type Env = z.output<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  return envSchema.parse(source);
}
