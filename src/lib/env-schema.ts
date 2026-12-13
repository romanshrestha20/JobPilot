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
    // LinkedIn OpenID Connect sign-in is optional (ADR 0016, 0019). Server-only, set both or neither.
    LINKEDIN_CLIENT_ID: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    LINKEDIN_CLIENT_SECRET: z.preprocess(blankToUndefined, z.string().min(1).optional()),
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
    // CV import storage (ADR 0017). Unset: CV import is switched off. `local` is a directory for
    // development and tests only; `s3` is any S3-compatible service with a private bucket.
    STORAGE_PROVIDER: z.preprocess(blankToUndefined, z.enum(["local", "s3"]).optional()),
    STORAGE_LOCAL_DIR: z.preprocess(blankToUndefined, z.string().min(1).default(".data/uploads")),
    S3_ENDPOINT: z.preprocess(blankToUndefined, z.url().optional()),
    S3_REGION: z.preprocess(blankToUndefined, z.string().min(1).max(64).optional()),
    S3_BUCKET: z.preprocess(
      blankToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, "S3_BUCKET must be a valid bucket name.")
        .optional(),
    ),
    S3_ACCESS_KEY_ID: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    S3_SECRET_ACCESS_KEY: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    // Malware scanning of uploaded CVs before any parser reads them. `none` only in development
    // and test; production must scan.
    CV_SCANNER: z.enum(["clamav", "none"]).default("clamav"),
    CLAMAV_HOST: z.preprocess(blankToUndefined, z.string().min(1).default("127.0.0.1")),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
    // Job import from a pasted link (ADR 0018): the approved sources that are switched on.
    // Empty by default; the owner adds a source after confirming its API terms permit this use.
    JOB_IMPORT_SOURCES: z.preprocess(
      (value) => (typeof value === "string" ? value : ""),
      z
        .string()
        .transform((value) =>
          value
            .split(",")
            .map((entry) => entry.trim().toLowerCase())
            .filter(Boolean),
        )
        .pipe(
          z.array(
            z.enum(
              ["greenhouse", "lever"],
              "JOB_IMPORT_SOURCES may list greenhouse and lever only.",
            ),
          ),
        )
        .transform((values) => [...new Set(values)]),
    ),
    // Public job discovery providers. Empty by default so an owner explicitly enables each source.
    JOB_DISCOVERY_PROVIDERS: z.preprocess(
      (value) => (typeof value === "string" ? value : ""),
      z
        .string()
        .transform((value) =>
          value
            .split(",")
            .map((entry) => entry.trim().toLowerCase())
            .filter(Boolean),
        )
        .pipe(
          z.array(
            z.enum(
              ["arbeitnow", "remotive"],
              "JOB_DISCOVERY_PROVIDERS may list arbeitnow and remotive only.",
            ),
          ),
        )
        .transform((values) => [...new Set(values)]),
    ),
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
    if (Boolean(value.LINKEDIN_CLIENT_ID) !== Boolean(value.LINKEDIN_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["LINKEDIN_CLIENT_ID"],
        message:
          "LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET must either both be set or both be unset.",
      });
    }
    const production = value.NODE_ENV === "production";
    if (value.STORAGE_PROVIDER === "local" && production) {
      ctx.addIssue({
        code: "custom",
        path: ["STORAGE_PROVIDER"],
        message: "STORAGE_PROVIDER=local is for development and tests only. Use s3 in production.",
      });
    }
    if (value.STORAGE_PROVIDER === "s3") {
      for (const name of [
        "S3_ENDPOINT",
        "S3_REGION",
        "S3_BUCKET",
        "S3_ACCESS_KEY_ID",
        "S3_SECRET_ACCESS_KEY",
      ] as const) {
        if (!value[name]) {
          ctx.addIssue({
            code: "custom",
            path: [name],
            message: `${name} is required when STORAGE_PROVIDER=s3.`,
          });
        }
      }
      if (value.S3_ENDPOINT && !isAcceptableS3Endpoint(value.S3_ENDPOINT)) {
        ctx.addIssue({
          code: "custom",
          path: ["S3_ENDPOINT"],
          message:
            "S3_ENDPOINT must be an https:// origin without credentials or a path (plain http only on loopback).",
        });
      }
    }
    if (value.CV_SCANNER === "none" && production) {
      ctx.addIssue({
        code: "custom",
        path: ["CV_SCANNER"],
        message: "CV_SCANNER=none is for development and tests only. Production must scan uploads.",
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

/**
 * The S3 endpoint is an origin only (path-style requests are built in code). Plain http is
 * accepted only for a loopback host (a local MinIO or the e2e stand-in), never across a network.
 */
export function isAcceptableS3Endpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.pathname !== "/") return false;
  if (url.protocol === "https:") return true;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return (
    url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1" || host === "::1")
  );
}

export type Env = z.output<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  return envSchema.parse(source);
}
