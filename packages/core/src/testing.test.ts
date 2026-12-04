/**
 * Which database a test suite may write to: one named for tests, never
 * a production process's, and the framework pointed at the same one.
 */

import { describe, expect, it } from "vitest";

import { testDatabaseUrl, useTestDatabase } from "./testing";

const url = (name: string) =>
  ["postgres", `//localhost:5432/${name}`].join(":");

describe("testDatabaseUrl", () => {
  it("is TEST_DATABASE_URL when it is set", () => {
    expect(
      testDatabaseUrl({
        TEST_DATABASE_URL: url("app_test"),
        DATABASE_URL: url("app"),
      })
    ).toBe(url("app_test"));
  });

  it("is DATABASE_URL under a test runner, where the suite was given no other", () => {
    expect(testDatabaseUrl({ DATABASE_URL: url("app"), VITEST: "true" })).toBe(
      url("app")
    );
    expect(
      testDatabaseUrl({ DATABASE_URL: url("app"), NODE_ENV: "test" })
    ).toBe(url("app"));
  });

  it("refuses DATABASE_URL outside a test runner: that is the app's own database", () => {
    expect(() => testDatabaseUrl({ DATABASE_URL: url("app") })).toThrow(
      /TEST_DATABASE_URL/
    );
    expect(() =>
      testDatabaseUrl({ DATABASE_URL: url("app"), NODE_ENV: "development" })
    ).toThrow(/TEST_DATABASE_URL/);
  });

  it("refuses when no database is named at all", () => {
    expect(() => testDatabaseUrl({})).toThrow(/TEST_DATABASE_URL/);
    expect(() => testDatabaseUrl({ TEST_DATABASE_URL: "  " })).toThrow(
      /TEST_DATABASE_URL/
    );
  });

  it("refuses in production, whatever is set", () => {
    for (const env of [
      { NODE_ENV: "production", TEST_DATABASE_URL: url("app_test") },
      { NODE_ENV: "production", DATABASE_URL: url("app"), VITEST: "true" },
    ]) {
      expect(() => testDatabaseUrl(env)).toThrow(/production/);
    }
  });
});

describe("useTestDatabase", () => {
  it("points the framework at the test database and says which", () => {
    const env: Record<string, string | undefined> = {
      TEST_DATABASE_URL: url("app_test"),
      DATABASE_URL: url("app"),
    };

    expect(useTestDatabase(env)).toBe(url("app_test"));
    expect(env.DATABASE_URL).toBe(url("app_test"));
  });

  it("changes nothing when it refuses", () => {
    const env: Record<string, string | undefined> = {
      NODE_ENV: "production",
      TEST_DATABASE_URL: url("app_test"),
      DATABASE_URL: url("app"),
    };

    expect(() => useTestDatabase(env)).toThrow();
    expect(env.DATABASE_URL).toBe(url("app"));
  });
});
