import { describe, expect, it } from "vitest";
import { parseEnv } from "./env-schema";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5433/db",
  BETTER_AUTH_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "x".repeat(32),
};

describe("AI environment rules", () => {
  it("requires LLM_MODEL for the ollama provider", () => {
    expect(() => parseEnv({ ...base, LLM_PROVIDER: "ollama" })).toThrow(/LLM_MODEL/);
    expect(() => parseEnv({ ...base, LLM_PROVIDER: "ollama", LLM_MODEL: "  " })).toThrow(
      /LLM_MODEL/,
    );
  });

  it("accepts ollama with a model", () => {
    const env = parseEnv({ ...base, LLM_PROVIDER: "ollama", LLM_MODEL: "qwen2.5:7b-instruct" });
    expect(env.LLM_MODEL).toBe("qwen2.5:7b-instruct");
  });

  it("accepts an optional draft model, and treats a blank one as unset", () => {
    const withModel = { ...base, LLM_PROVIDER: "ollama", LLM_MODEL: "llama3.2" };
    expect(parseEnv({ ...withModel, LLM_DRAFT_MODEL: "qwen2.5:7b-instruct" }).LLM_DRAFT_MODEL).toBe(
      "qwen2.5:7b-instruct",
    );
    expect(parseEnv({ ...withModel, LLM_DRAFT_MODEL: "  " }).LLM_DRAFT_MODEL).toBeUndefined();
    expect(parseEnv(withModel).LLM_DRAFT_MODEL).toBeUndefined();
  });

  it("allows the demo provider without LLM_MODEL (unset or blank) outside production", () => {
    for (const NODE_ENV of ["development", "test"]) {
      expect(parseEnv({ ...base, NODE_ENV, LLM_PROVIDER: "demo" }).LLM_MODEL).toBeUndefined();
      expect(
        parseEnv({ ...base, NODE_ENV, LLM_PROVIDER: "demo", LLM_MODEL: "" }).LLM_MODEL,
      ).toBeUndefined();
    }
  });

  it("rejects the demo provider unless NODE_ENV is explicitly development or test", () => {
    // Unset, blank and unknown values are refused, not treated as development.
    expect(() => parseEnv({ ...base, LLM_PROVIDER: "demo" })).toThrow(/explicitly set/);
    for (const NODE_ENV of ["", "staging", "prod", "Production", "PRODUCTION", " development"]) {
      expect(() => parseEnv({ ...base, NODE_ENV, LLM_PROVIDER: "demo" })).toThrow();
    }
  });

  it("still accepts the ollama provider when NODE_ENV is unset", () => {
    expect(parseEnv({ ...base, LLM_PROVIDER: "ollama", LLM_MODEL: "m" }).NODE_ENV).toBeUndefined();
  });

  it("rejects the demo provider in production, with or without a model", () => {
    expect(() => parseEnv({ ...base, NODE_ENV: "production", LLM_PROVIDER: "demo" })).toThrow(
      /only allowed when NODE_ENV/,
    );
    expect(() =>
      parseEnv({ ...base, NODE_ENV: "production", LLM_PROVIDER: "demo", LLM_MODEL: "x" }),
    ).toThrow(/only allowed when NODE_ENV/);
  });

  it("has no override that lets demo run in production", () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: "production",
        LLM_PROVIDER: "demo",
        ALLOW_DEMO_IN_PRODUCTION: "true",
        LLM_ALLOW_DEMO: "1",
      }),
    ).toThrow(/only allowed when NODE_ENV/);
  });

  it("allows ollama in production", () => {
    expect(
      parseEnv({ ...base, NODE_ENV: "production", LLM_PROVIDER: "ollama", LLM_MODEL: "m" })
        .NODE_ENV,
    ).toBe("production");
  });

  it("gemini needs GEMINI_API_KEY and GEMINI_MODEL, and has no default model", () => {
    const gemini = { ...base, LLM_PROVIDER: "gemini" };
    expect(() => parseEnv(gemini)).toThrow(/GEMINI_API_KEY/);
    expect(() => parseEnv({ ...gemini, GEMINI_API_KEY: "k" })).toThrow(/GEMINI_MODEL/);
    expect(() => parseEnv({ ...gemini, GEMINI_API_KEY: "  ", GEMINI_MODEL: "m" })).toThrow(
      /GEMINI_API_KEY/,
    );
    const env = parseEnv({ ...gemini, GEMINI_API_KEY: "k", GEMINI_MODEL: "m" });
    expect(env).toMatchObject({ LLM_PROVIDER: "gemini", GEMINI_MODEL: "m" });
    // LLM_MODEL stays the local Ollama model drafts use; gemini does not need it.
    expect(env.LLM_MODEL).toBeUndefined();
  });

  it("defaults to gemini, the primary provider, and then needs its key and model (ADR 0015)", () => {
    expect(() => parseEnv(base)).toThrow(/GEMINI_API_KEY/);
    expect(() => parseEnv({ ...base, GEMINI_API_KEY: "k" })).toThrow(/GEMINI_MODEL/);
    const env = parseEnv({ ...base, GEMINI_API_KEY: "k", GEMINI_MODEL: "m" });
    expect(env.LLM_PROVIDER).toBe("gemini");
    // No silent switch to Ollama: LLM_MODEL stays the local draft model only.
    expect(env.LLM_MODEL).toBeUndefined();
  });

  it("does not require the Gemini settings for ollama or demo", () => {
    expect(parseEnv({ ...base, LLM_PROVIDER: "ollama", LLM_MODEL: "q" }).GEMINI_API_KEY).toBe(
      undefined,
    );
  });

  it("never echoes the Gemini key in an error", () => {
    try {
      parseEnv({ ...base, LLM_PROVIDER: "gemini", GEMINI_API_KEY: "SECRET-KEY-VALUE" });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain("SECRET-KEY-VALUE");
    }
  });

  it("validates LLM_TIMEOUT_MS: default 60000, bounded, integer", () => {
    const ok = { ...base, NODE_ENV: "test", LLM_PROVIDER: "demo" };
    expect(parseEnv(ok).LLM_TIMEOUT_MS).toBe(60_000);
    expect(parseEnv({ ...ok, LLM_TIMEOUT_MS: "5000" }).LLM_TIMEOUT_MS).toBe(5_000);
    for (const bad of ["999", "300001", "abc", "1500.5", "-1", "0"]) {
      expect(() => parseEnv({ ...ok, LLM_TIMEOUT_MS: bad })).toThrow();
    }
  });

  it("keeps the unrelated rules", () => {
    const ok = { ...base, NODE_ENV: "test", LLM_PROVIDER: "demo" };
    expect(() => parseEnv({ ...ok, BETTER_AUTH_SECRET: "short" })).toThrow();
    expect(() => parseEnv({ ...ok, DATABASE_URL: "not a url" })).toThrow();
    expect(() => parseEnv({ ...ok, LLM_PROVIDER: "openai" })).toThrow();
    expect(parseEnv(ok).OLLAMA_URL).toBe("http://localhost:11434");
    expect(parseEnv(ok).EMBED_MODEL).toBe("bge-m3");
  });
});

describe("AUTH_TRUSTED_PROXIES", () => {
  const ok = { ...base, LLM_PROVIDER: "ollama", LLM_MODEL: "m" };

  it("is optional, and blank means unset", () => {
    expect(parseEnv(ok).AUTH_TRUSTED_PROXIES).toBeUndefined();
    expect(parseEnv({ ...ok, AUTH_TRUSTED_PROXIES: "  " }).AUTH_TRUSTED_PROXIES).toBeUndefined();
  });

  it("accepts IP addresses and CIDR ranges", () => {
    const list = "10.0.0.1, 172.16.0.0/12,2001:db8::/32 , ::1";
    expect(parseEnv({ ...ok, AUTH_TRUSTED_PROXIES: list }).AUTH_TRUSTED_PROXIES).toBe(list);
  });

  it("stops startup on an invalid entry without echoing the value", () => {
    for (const bad of [
      "not-an-ip",
      "10.0.0.1/33",
      "10.0.0.1/",
      "::1/129",
      "10.0.0.0/0",
      "0.0.0.0/1",
      "128.0.0.0/7",
      "::/0",
      "2000::/4",
      "10.0.0.1,*",
      "10.0.0.256",
      "10.0.0.1/-1",
      "10.0.0.1/ 8",
    ]) {
      expect(() => parseEnv({ ...ok, AUTH_TRUSTED_PROXIES: bad })).toThrow(/AUTH_TRUSTED_PROXIES/);
    }
    try {
      parseEnv({ ...ok, AUTH_TRUSTED_PROXIES: "SECRET-MARKER-xyz" });
    } catch (error) {
      expect(String(error)).not.toContain("SECRET-MARKER-xyz");
    }
  });
});

describe("Google OAuth environment rules", () => {
  const ok = { ...base, LLM_PROVIDER: "ollama", LLM_MODEL: "m" };

  it("keeps Google disabled when both credentials are unset or blank", () => {
    expect(parseEnv(ok).GOOGLE_CLIENT_ID).toBeUndefined();
    expect(
      parseEnv({ ...ok, GOOGLE_CLIENT_ID: " ", GOOGLE_CLIENT_SECRET: "" }).GOOGLE_CLIENT_SECRET,
    ).toBeUndefined();
  });

  it("requires the Google client id and secret together", () => {
    expect(() => parseEnv({ ...ok, GOOGLE_CLIENT_ID: "client-id" })).toThrow(/GOOGLE_CLIENT_ID/);
    expect(() => parseEnv({ ...ok, GOOGLE_CLIENT_SECRET: "client-secret" })).toThrow(
      /GOOGLE_CLIENT_ID/,
    );
  });

  it("accepts a complete Google credential pair", () => {
    const env = parseEnv({
      ...ok,
      GOOGLE_CLIENT_ID: "client-id",
      GOOGLE_CLIENT_SECRET: "client-secret",
    });
    expect(env.GOOGLE_CLIENT_ID).toBe("client-id");
    expect(env.GOOGLE_CLIENT_SECRET).toBe("client-secret");
  });
});
