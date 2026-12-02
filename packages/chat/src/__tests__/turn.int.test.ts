/**
 * One chat turn through the whole transport, against a real database.
 *
 * The handler's unit tests bind fake executions and a mocked store, and
 * the billing integration suites call the engine without a transport,
 * so the composition every app runs is tested by neither: the route
 * handler, the billing-bound execution boundary and the conversation
 * services, with only the model replaced by the stub.
 *
 * What it pins down: a turn that ends leaves one succeeded execution,
 * one usage record and no active hold; the balance falls by exactly
 * the price of the tokens the model reported, at the deployment's rate
 * and margin; both messages are stored; and a turn whose model throws,
 * or whose reader leaves, releases its hold.
 *
 * Runs only when TEST_PG_URL is set (CI points it at the replayed
 * database). DATABASE_URL must point at the same database.
 */

import { randomUUID } from "node:crypto";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { UIMessage } from "ai";
import { Client } from "pg";

import { money } from "@intelligo-dev/core/money";

import type { ChatServerConfig } from "../config";

// The one thing replaced besides the model: the session. The suite
// names its actor through `authenticate`, and the auth package itself
// needs a request scope to load.
vi.mock("@intelligo-dev/auth", () => ({
  requireWorkspace: async () => {
    throw new Error("the suite authenticates through config.authenticate");
  },
}));

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

const MODEL = "google/gemini-2.5-flash";
const BALANCE = 1_000_000_000_000;
const RATE = {
  currency: "MNT",
  usdRateMicros: 3_450_000_000,
  marginBp: 40_000,
};

d("a chat turn, from request to settled charge (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  const suffix = Date.now();
  const workspaceId = `turn-ws-${suffix}`;
  const userId = `turn-user-${suffix}`;
  const product = `turn-${suffix}`;

  let createChatHandler: typeof import("../handler").createChatHandler;
  let createStubLanguageModel: typeof import("../testing").createStubLanguageModel;
  let chargeFor: typeof import("@intelligo-dev/executions/pricing").chargeFor;
  let executions: ChatServerConfig["executions"];

  function config(
    model: ChatServerConfig["model"]["resolve"],
    extra: Partial<ChatServerConfig> = {}
  ): ChatServerConfig {
    return {
      executions,
      model: { defaultId: MODEL, resolve: model },
      agent: { id: "assistant", systemPrompt: "Answer briefly." },
      authenticate: async () => ({ workspaceId, userId }),
      rateLimit: false,
      featureKey: null,
      ...extra,
    };
  }

  function post(conversationId: string, text: string, signal?: AbortSignal) {
    const message: UIMessage = {
      id: randomUUID(),
      role: "user",
      parts: [{ type: "text", text }],
    };
    return new Request("http://app.test/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: conversationId, messages: [message] }),
      signal,
    });
  }

  async function state(conversationId: string) {
    const one = async <T extends Record<string, unknown>>(
      sql: string,
      values: unknown[]
    ) => (await client.query<T>(sql, values)).rows;

    const [balance] = await one<{ balance_micros: string }>(
      `SELECT balance_micros FROM credit_balances WHERE workspace_id = $1`,
      [workspaceId]
    );
    return {
      balance: Number(balance?.balance_micros ?? 0),
      executions: await one<{
        id: string;
        request_id: string;
        status: string;
        input_tokens: number;
        output_tokens: number;
        charged_micros: string;
      }>(
        `SELECT id, request_id, status, input_tokens, output_tokens, charged_micros
           FROM executions WHERE workspace_id = $1`,
        [workspaceId]
      ),
      usage: await one<{
        input_tokens: number;
        output_tokens: number;
        charged_micros: string;
        request_id: string | null;
        model: string;
      }>(
        `SELECT input_tokens, output_tokens, charged_micros, request_id, model
           FROM usage_records WHERE workspace_id = $1 AND type <> 'credit'`,
        [workspaceId]
      ),
      held: (
        await one<{ id: string }>(
          `SELECT id FROM credit_reservations
            WHERE workspace_id = $1 AND status = 'active'`,
          [workspaceId]
        )
      ).length,
      messages: (
        await one<{ role: string }>(
          `SELECT role FROM messages WHERE conversation_id = $1 ORDER BY created_at`,
          [conversationId]
        )
      ).map((row) => row.role),
    };
  }

  /** Settlement runs as the stream ends; a reader that left is settled after. */
  async function settled(conversationId: string) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const now = await state(conversationId);
      const running = now.executions.some((row) => row.status === "running");
      if (now.executions.length > 0 && !running && now.held === 0) return now;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return state(conversationId);
  }

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
       VALUES ($1, 'Turn IT', $2, true, now(), now())`,
      [userId, `turn-it-${suffix}@example.test`]
    );
    await client.query(
      `INSERT INTO organization (id, name, slug, created_at, updated_at)
       VALUES ($1, 'Turn IT WS', $1, now(), now())`,
      [workspaceId]
    );

    const { ensureBillingSettingsRow, invalidateBillingSettingsCache } =
      await import("@intelligo-dev/billing");
    await ensureBillingSettingsRow();
    await client.query(
      `UPDATE billing_settings
          SET currency = $1, usd_rate_micros = $2, margin_bp = $3
        WHERE id = 'default'`,
      [RATE.currency, RATE.usdRateMicros, RATE.marginBp]
    );
    invalidateBillingSettingsCache();

    const { setDefaultProductSlug, registerProductPlans } =
      await import("@intelligo-dev/billing/plan-registry");
    setDefaultProductSlug(product);
    registerProductPlans(product, {
      free: {
        name: "Free",
        slug: "free",
        description: "",
        priceOneTime: 0,
        targetAudience: "",
        aiModelLabel: "",
        // No allowance: every micro charged comes off the balance.
        monthlyAllowance: money(0, "MNT"),
        limits: { chatMessages: 30 },
        features: [],
      },
    });

    const { DEFAULT_MODELS, registerModels } =
      await import("@intelligo-dev/executions");
    registerModels(DEFAULT_MODELS);
    ({ chargeFor } = await import("@intelligo-dev/executions/pricing"));

    const { createBillingExecutions } = await import("@intelligo-dev/billing");
    executions = createBillingExecutions();
    ({ createChatHandler } = await import("../handler"));
    ({ createStubLanguageModel } = await import("../testing"));
  });

  beforeEach(async () => {
    for (const table of [
      "credit_reservations",
      "usage_records",
      "monthly_usage",
      "executions",
    ]) {
      await client.query(`DELETE FROM ${table} WHERE workspace_id = $1`, [
        workspaceId,
      ]);
    }
    await client.query(
      `INSERT INTO credit_balances (id, workspace_id, balance_micros, currency)
       VALUES ($1, $1, $2, 'MNT')
       ON CONFLICT (workspace_id) DO UPDATE SET balance_micros = EXCLUDED.balance_micros`,
      [workspaceId, BALANCE]
    );
  });

  afterAll(async () => {
    await client
      .query(
        `DELETE FROM messages WHERE conversation_id IN
           (SELECT id FROM conversations WHERE workspace_id = $1)`,
        [workspaceId]
      )
      .catch(() => {});
    for (const table of [
      "conversations",
      "audit_events",
      "credit_reservations",
      "usage_records",
      "monthly_usage",
      "credit_balances",
      "executions",
    ]) {
      await client
        .query(`DELETE FROM ${table} WHERE workspace_id = $1`, [workspaceId])
        .catch(() => {});
    }
    await client
      .query(`DELETE FROM organization WHERE id = $1`, [workspaceId])
      .catch(() => {});
    await client
      .query(`DELETE FROM users WHERE id = $1`, [userId])
      .catch(() => {});
    await client.end();
  });

  it("charges the balance exactly what the reported tokens cost, once", async () => {
    const conversationId = randomUUID();
    const { POST } = createChatHandler(
      config(() =>
        createStubLanguageModel({
          modelId: MODEL,
          reply: () => "four words come back",
          chunkDelayInMs: 0,
        })
      )
    );

    const response = await POST(post(conversationId, "hello there"));
    expect(response.status).toBe(200);
    await response.text();
    const after = await settled(conversationId);

    expect(after.executions).toHaveLength(1);
    expect(after.usage).toHaveLength(1);
    expect(after.held).toBe(0);

    const [execution] = after.executions;
    const [usage] = after.usage;
    expect(execution!.status).toBe("succeeded");
    // The charge and the run share the request's id; that is the join.
    expect(usage!.request_id).toBe(execution!.request_id);
    expect(usage!.model).toBe(MODEL);
    expect(usage!.output_tokens).toBe(4);
    expect(usage!.input_tokens).toBeGreaterThan(0);
    expect(execution!.input_tokens).toBe(usage!.input_tokens);
    expect(execution!.output_tokens).toBe(usage!.output_tokens);

    const expected = chargeFor(
      MODEL,
      usage!.input_tokens,
      usage!.output_tokens,
      RATE as Parameters<typeof chargeFor>[3]
    ).charged.amount;
    expect(expected).toBeGreaterThan(0);
    expect(Number(usage!.charged_micros)).toBe(expected);
    expect(Number(execution!.charged_micros)).toBe(expected);
    expect(BALANCE - after.balance).toBe(expected);

    expect(after.messages).toEqual(["user", "assistant"]);
  });

  it("releases the hold and charges nothing when the model throws", async () => {
    const conversationId = randomUUID();
    const { POST } = createChatHandler(
      config(() =>
        createStubLanguageModel({
          modelId: MODEL,
          reply: () => {
            throw new Error("provider is down");
          },
          chunkDelayInMs: 0,
        })
      )
    );

    const response = await POST(post(conversationId, "hello"));
    await response.text().catch(() => "");
    const after = await settled(conversationId);

    expect(after.held).toBe(0);
    expect(after.usage).toHaveLength(0);
    expect(after.balance).toBe(BALANCE);
    expect(after.executions).toHaveLength(1);
    expect(after.executions[0]!.status).toBe("failed");
  });

  it("releases the hold when the reader leaves mid-reply, and charges no more than once", async () => {
    const conversationId = randomUUID();
    const { POST } = createChatHandler(
      config(() =>
        createStubLanguageModel({
          modelId: MODEL,
          reply: () => Array.from({ length: 400 }, () => "word").join(" "),
          chunkDelayInMs: 10,
        })
      )
    );

    const leaving = new AbortController();
    const response = await POST(
      post(conversationId, "a long answer please", leaving.signal)
    );
    const reader = response.body!.getReader();
    await reader.read();
    leaving.abort();
    await reader.cancel().catch(() => {});

    const after = await settled(conversationId);

    expect(after.held).toBe(0);
    expect(after.executions).toHaveLength(1);
    expect(after.executions[0]!.status).not.toBe("running");
    expect(after.usage.length).toBeLessThanOrEqual(1);
    const charged = after.usage.reduce(
      (sum, row) => sum + Number(row.charged_micros),
      0
    );
    expect(BALANCE - after.balance).toBe(charged);
  });
});
