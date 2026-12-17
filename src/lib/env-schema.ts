import { z } from "zod";
import { invalidTrustedProxyEntries } from "./trusted-proxies";
import { DEMO_PROVIDER_REFUSAL, isDemoProviderAllowed } from "./ai/demo-policy";
import { supportsGroqStrictStructuredOutput } from "./ai/groq-provider";

// An unset and a blank variable mean the same thing for optional settings.
const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const falseByDefault = z.preprocess(
  (value) =>
    value === undefined || value === ""
      ? false
      : value === "true"
        ? true
        : value === "false"
          ? false
          : value,
  z.boolean(),
);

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
    // Phase B task routing. Job analysis falls back to LLM_PROVIDER for compatibility. Candidate
    // tasks are disabled by default and remain unavailable until privacy/consent approval.
    JOB_ANALYSIS_PROVIDER: z.preprocess(
      blankToUndefined,
      z.enum(["ollama", "gemini", "groq", "demo"]).optional(),
    ),
    JOB_ANALYSIS_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    CV_EXTRACTION_PROVIDER: z.enum(["disabled", "ollama", "gemini", "groq"]).default("disabled"),
    CV_EXTRACTION_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    CV_TAILORING_PROVIDER: z.enum(["disabled", "ollama", "gemini", "groq"]).default("disabled"),
    CV_TAILORING_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    COVER_LETTER_PROVIDER: z.enum(["disabled", "ollama", "gemini", "groq"]).default("disabled"),
    COVER_LETTER_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    ONBOARDING_PROVIDER: z.enum(["disabled", "ollama", "gemini", "groq"]).default("disabled"),
    ONBOARDING_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    GROQ_API_KEY: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    GROQ_MODEL: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    // Candidate-data cloud processing is an explicit deployment decision, never implied by a
    // provider key. Keep it false until the provider account, legal and retention review is done.
    CANDIDATE_CLOUD_AI_APPROVED: falseByDefault,
    // Temporary local compatibility is test/development-only and is not a production fallback.
    LOCAL_CANDIDATE_AI_ENABLED: falseByDefault,
    // Synthetic fixtures may use the test provider path without a user consent row. Production
    // rejects this so it can never become a privacy bypass.
    CANDIDATE_AI_SYNTHETIC_MODE: falseByDefault,
    // CV import storage (ADR 0017). Unset: CV import is switched off. `local` is a directory for
    // development and tests only; `s3` and `cloudinary` are private production backends.
    STORAGE_PROVIDER: z.preprocess(
      blankToUndefined,
      z.enum(["local", "s3", "cloudinary"]).optional(),
    ),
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
    CLOUDINARY_CLOUD_NAME: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    CLOUDINARY_API_KEY: z.preprocess(blankToUndefined, z.string().min(1).optional()),
    CLOUDINARY_API_SECRET: z.preprocess(blankToUndefined, z.string().min(1).optional()),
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
    if (value.STORAGE_PROVIDER === "cloudinary") {
      for (const name of [
        "CLOUDINARY_CLOUD_NAME",
        "CLOUDINARY_API_KEY",
        "CLOUDINARY_API_SECRET",
      ] as const) {
        if (!value[name]) {
          ctx.addIssue({
            code: "custom",
            path: [name],
            message: `${name} is required when STORAGE_PROVIDER=cloudinary.`,
          });
        }
      }
    }
    if (value.CV_SCANNER === "none" && production) {
      ctx.addIssue({
        code: "custom",
        path: ["CV_SCANNER"],
        message: "CV_SCANNER=none is for development and tests only. Production must scan uploads.",
      });
    }
    if (value.LOCAL_CANDIDATE_AI_ENABLED && production) {
      ctx.addIssue({
        code: "custom",
        path: ["LOCAL_CANDIDATE_AI_ENABLED"],
        message: "LOCAL_CANDIDATE_AI_ENABLED is for development and tests only.",
      });
    }
    if (value.CANDIDATE_AI_SYNTHETIC_MODE && value.NODE_ENV !== "test") {
      ctx.addIssue({
        code: "custom",
        path: ["CANDIDATE_AI_SYNTHETIC_MODE"],
        message: "CANDIDATE_AI_SYNTHETIC_MODE is for isolated tests only.",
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
    if (!value.JOB_ANALYSIS_PROVIDER && value.LLM_PROVIDER === "ollama" && !value.LLM_MODEL) {
      ctx.addIssue({
        code: "custom",
        path: ["LLM_MODEL"],
        message: "LLM_MODEL is required when LLM_PROVIDER=ollama.",
      });
    }
    if (!value.JOB_ANALYSIS_PROVIDER && value.LLM_PROVIDER === "gemini") {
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
    const jobProvider = value.JOB_ANALYSIS_PROVIDER ?? value.LLM_PROVIDER;
    const jobModel = value.JOB_ANALYSIS_MODEL;
    if (jobProvider === "gemini") {
      if (!value.GEMINI_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["GEMINI_API_KEY"],
          message: "GEMINI_API_KEY is required when the job-analysis provider is gemini.",
        });
      }
      if (!jobModel && !value.GEMINI_MODEL) {
        ctx.addIssue({
          code: "custom",
          path: ["GEMINI_MODEL"],
          message:
            "GEMINI_MODEL or JOB_ANALYSIS_MODEL is required when the job-analysis provider is gemini.",
        });
      }
    }
    if (jobProvider === "groq") {
      if (!value.GROQ_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["GROQ_API_KEY"],
          message: "GROQ_API_KEY is required when the job-analysis provider is groq.",
        });
      }
      if (!jobModel && !value.GROQ_MODEL) {
        ctx.addIssue({
          code: "custom",
          path: ["GROQ_MODEL"],
          message:
            "GROQ_MODEL or JOB_ANALYSIS_MODEL is required when the job-analysis provider is groq.",
        });
      }
      const selectedGroqModel = jobModel ?? value.GROQ_MODEL;
      if (selectedGroqModel && !supportsGroqStrictStructuredOutput(selectedGroqModel)) {
        ctx.addIssue({
          code: "custom",
          path: [jobModel ? "JOB_ANALYSIS_MODEL" : "GROQ_MODEL"],
          message: "The configured Groq model must support strict structured outputs.",
        });
      }
    }
    const candidateRoutes = [
      ["CV_EXTRACTION_PROVIDER", value.CV_EXTRACTION_PROVIDER, value.CV_EXTRACTION_MODEL],
      ["CV_TAILORING_PROVIDER", value.CV_TAILORING_PROVIDER, value.CV_TAILORING_MODEL],
      ["COVER_LETTER_PROVIDER", value.COVER_LETTER_PROVIDER, value.COVER_LETTER_MODEL],
      ["ONBOARDING_PROVIDER", value.ONBOARDING_PROVIDER, value.ONBOARDING_MODEL],
    ] as const;
    for (const [path, provider, model] of candidateRoutes) {
      if (provider === "gemini" && (!value.GEMINI_API_KEY || !(model ?? value.GEMINI_MODEL))) {
        ctx.addIssue({
          code: "custom",
          path: [path],
          message: `${path} requires GEMINI_API_KEY and a Gemini model.`,
        });
      }
      if (provider === "groq") {
        const selectedModel = model ?? value.GROQ_MODEL;
        if (!value.GROQ_API_KEY || !selectedModel) {
          ctx.addIssue({
            code: "custom",
            path: [path],
            message: `${path} requires GROQ_API_KEY and a Groq model.`,
          });
        } else if (!supportsGroqStrictStructuredOutput(selectedModel)) {
          ctx.addIssue({
            code: "custom",
            path: [path],
            message: `${path} requires a Groq model with strict structured-output support.`,
          });
        }
      }
    }
    // Demo output is not model output. Allowed only for an explicit development or test
    // environment, with no override: unset, `production` and anything else are refused.
    if (
      !value.JOB_ANALYSIS_PROVIDER &&
      value.LLM_PROVIDER === "demo" &&
      !isDemoProviderAllowed(value.NODE_ENV)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["LLM_PROVIDER"],
        message: DEMO_PROVIDER_REFUSAL,
      });
    }
    if (jobProvider === "demo" && !isDemoProviderAllowed(value.NODE_ENV)) {
      ctx.addIssue({
        code: "custom",
        path: ["JOB_ANALYSIS_PROVIDER"],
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
