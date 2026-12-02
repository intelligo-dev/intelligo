import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { bindEmailProvider } from "./email/bound";
import { appUrl, validateEnv, assertEnv } from "./env";

describe("validateEnv", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://test");
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "test-secret-padded-to-thirty-two-chars-long"
    );
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("NODE_ENV", "development");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns valid when all required vars are set", () => {
    const result = validateEnv();
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("names the missing variables in the error it throws", () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => assertEnv()).toThrow(
      "Missing required environment variable(s): DATABASE_URL."
    );
  });

  it("checks the product's own variables beside the framework's", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const extra = [
      { name: "ACME_API_KEY", required: true, description: "Acme API" },
    ];
    vi.stubEnv("ACME_API_KEY", "");
    expect(() => assertEnv({ extra })).toThrow("ACME_API_KEY");
    vi.stubEnv("ACME_API_KEY", "k");
    expect(() => assertEnv({ extra })).not.toThrow();
  });

  it("warns about a pair set by half", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    vi.stubEnv("STORAGE_BUCKET", "b");
    vi.stubEnv("STORAGE_ACCESS_KEY_ID", "");
    vi.stubEnv("STORAGE_SECRET_ACCESS_KEY", "");
    const { warnings } = validateEnv();
    expect(warnings.join("\n")).toContain(
      "GOOGLE_CLIENT_ID set without GOOGLE_CLIENT_SECRET"
    );
    expect(warnings.join("\n")).toContain(
      "STORAGE_BUCKET set without STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY"
    );
  });

  it("returns error for missing DATABASE_URL", () => {
    vi.stubEnv("DATABASE_URL", "");
    const result = validateEnv();
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("DATABASE_URL"))).toBe(true);
  });

  it("returns error for missing BETTER_AUTH_SECRET", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    const result = validateEnv();
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("BETTER_AUTH_SECRET"))).toBe(
      true
    );
  });

  it("accepts the legacy AUTH_SECRET alias with a warning", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    vi.stubEnv("AUTH_SECRET", "legacy-secret-padded-to-thirty-two-chars-x");
    const result = validateEnv();
    expect(result.valid).toBe(true);
    expect(result.warnings.some((w) => w.includes("legacy alias"))).toBe(true);
  });

  it("returns error for missing NEXT_PUBLIC_APP_URL", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    const result = validateEnv();
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("NEXT_PUBLIC_APP_URL"))).toBe(
      true
    );
  });

  it("returns warnings for missing optional vars", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");

    const result = validateEnv();

    expect(result.warnings.some((w) => w.includes("STRIPE_SECRET_KEY"))).toBe(
      true
    );
  });

  it("names every unset optional var in one warning", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("RESEND_API_KEY", "");

    const optional = validateEnv().warnings.filter((w) =>
      w.startsWith("Optional env vars not set")
    );

    expect(optional).toHaveLength(1);
    expect(optional[0]).toContain("STRIPE_SECRET_KEY");
    expect(optional[0]).toContain("RESEND_API_KEY");
  });

  it("does not warn about variables the framework never reads", () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "");

    const { warnings } = validateEnv();

    expect(warnings.some((w) => w.includes("OPENAI_API_KEY"))).toBe(false);
    expect(
      warnings.some((w) => w.includes("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"))
    ).toBe(false);
  });

  it("warns when Resend is configured without a sender", () => {
    vi.stubEnv("EMAIL_PROVIDER", "");
    vi.stubEnv("RESEND_API_KEY", "re_key");
    vi.stubEnv("EMAIL_FROM", "");
    expect(validateEnv().warnings.some((w) => w.includes("EMAIL_FROM"))).toBe(
      true
    );

    vi.stubEnv("EMAIL_FROM", "Acme <noreply@acme.com>");
    expect(validateEnv().warnings.some((w) => w.includes("EMAIL_FROM"))).toBe(
      false
    );
  });

  it("does not ask for a sender when Loops sends the email", () => {
    vi.stubEnv("RESEND_API_KEY", "re_key");
    vi.stubEnv("LOOPS_API_KEY", "loops-key");
    vi.stubEnv("EMAIL_PROVIDER", "loops");
    vi.stubEnv("EMAIL_FROM", "");
    expect(validateEnv().warnings.some((w) => w.includes("EMAIL_FROM"))).toBe(
      false
    );
  });

  it("warns about a pool size that will be ignored", () => {
    const flagged = () =>
      validateEnv().warnings.some((w) => w.includes("DATABASE_POOL_MAX"));

    expect(flagged()).toBe(false);
    vi.stubEnv("DATABASE_POOL_MAX", "20");
    expect(flagged()).toBe(false);
    // Read as "not set": the pool silently stays at its default.
    for (const ignored of ["twenty", "0", "-5", "2.5"]) {
      vi.stubEnv("DATABASE_POOL_MAX", ignored);
      expect(flagged()).toBe(true);
    }
  });

  it("names a database driver the client would refuse at its first query", () => {
    const flagged = () =>
      validateEnv().errors.some((e) => e.includes("INTELLIGO_DB_DRIVER"));

    expect(flagged()).toBe(false);
    for (const known of ["pg", "neon-serverless"]) {
      vi.stubEnv("INTELLIGO_DB_DRIVER", known);
      expect(flagged()).toBe(false);
    }
    vi.stubEnv("INTELLIGO_DB_DRIVER", "postgres");
    expect(flagged()).toBe(true);
    expect(validateEnv().valid).toBe(false);
  });

  it("warns about a non-https app URL in production only", () => {
    const flagged = () =>
      validateEnv().warnings.some((w) => w.includes("not an https URL"));

    expect(flagged()).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    expect(flagged()).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.com");
    expect(flagged()).toBe(false);
  });

  it("refuses production without an email provider unless console is chosen on purpose", () => {
    const refused = () =>
      validateEnv().errors.some((e) => e.includes("No email provider"));
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("LOOPS_API_KEY", "");
    vi.stubEnv("EMAIL_PROVIDER", "");

    expect(refused()).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    expect(refused()).toBe(true);
    expect(validateEnv().valid).toBe(false);
    vi.stubEnv("EMAIL_PROVIDER", "console");
    expect(refused()).toBe(false);
    vi.stubEnv("EMAIL_PROVIDER", "");
    vi.stubEnv("RESEND_API_KEY", "re_123");
    expect(refused()).toBe(false);
  });

  it("starts in production with EMAIL_PROVIDER=custom and a bound provider, and with neither half alone", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("LOOPS_API_KEY", "");
    vi.stubEnv("EMAIL_PROVIDER", "");
    const own = { send: async () => ({ id: "own-1" }) };
    const errors = () => validateEnv().errors.join("\n");
    const warnings = () => validateEnv().warnings.join("\n");

    try {
      // Bound, but the variable does not say so: sign-up would not
      // hold accounts for verification.
      bindEmailProvider(own);
      expect(errors()).toContain("No email provider");
      expect(warnings()).toContain("EMAIL_PROVIDER is not custom");

      vi.stubEnv("EMAIL_PROVIDER", "custom");
      expect(errors()).not.toContain("email provider");
      expect(warnings()).not.toContain("EMAIL_PROVIDER is not custom");

      // The variable, and nothing to send through.
      bindEmailProvider(null);
      expect(errors()).toContain("EMAIL_PROVIDER=custom but no provider");
    } finally {
      bindEmailProvider(null);
    }
  });

  it("warns about test Stripe key in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_abc123");
    const result = validateEnv();
    expect(result.warnings.some((w) => w.includes("test key"))).toBe(true);
  });

  it("does not warn about Stripe test key in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_abc123");
    const result = validateEnv();
    expect(result.warnings.some((w) => w.includes("test key"))).toBe(false);
  });
});

describe("appUrl", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is the configured origin, without a trailing slash or stray space", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", " https://app.example.com/ ");
    expect(appUrl()).toBe("https://app.example.com");
    expect(appUrl("/settings/billing")).toBe(
      "https://app.example.com/settings/billing"
    );
  });

  it("falls back to one address, the one a new app is served from", () => {
    for (const unset of [undefined, "", "   "]) {
      vi.stubEnv("NEXT_PUBLIC_APP_URL", unset as string);
      expect(appUrl()).toBe("http://localhost:3000");
    }
  });

  it("reads the variable when asked, not when the module loads", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://one.example.com");
    expect(appUrl()).toBe("https://one.example.com");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://two.example.com");
    expect(appUrl()).toBe("https://two.example.com");
  });
});

describe("assertEnv", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://test");
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "test-secret-padded-to-thirty-two-chars-long"
    );
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not throw when all required vars are set", () => {
    expect(() => assertEnv()).not.toThrow();
  });

  it("throws when required vars are missing", () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(() => assertEnv()).toThrow("Missing");
  });
});
