/**
 * A product's client plugins arrive beside the organization client the
 * framework's own components use.
 */

import type { BetterAuthClientPlugin } from "better-auth/client";
import { describe, expect, it } from "vitest";

import { authClient, createIntelligoAuthClient } from "./client";

const probeClient = {
  id: "probe",
  getActions: () => ({ probe: { ping: () => "pong" as const } }),
} satisfies BetterAuthClientPlugin;

describe("createIntelligoAuthClient", () => {
  it("keeps the organization client when the product adds nothing", () => {
    expect(typeof authClient.organization.setActive).toBe("function");
    expect(typeof authClient.signIn.email).toBe("function");
  });

  it("adds the product's client plugin beside it", () => {
    const client = createIntelligoAuthClient({ plugins: [probeClient] });

    expect(client.probe.ping()).toBe("pong");
    expect(typeof client.organization.setActive).toBe("function");
  });
});
