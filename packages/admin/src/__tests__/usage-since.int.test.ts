/**
 * The console's usage totals can be bounded to a period. Without a
 * bound each is a scan of every usage record there has ever been, on
 * every load of the revenue page; with one it is an index range.
 *
 * The rows carry a model name of this suite's own, so the grouped reads
 * are its alone on a shared database; the two platform-wide numbers are
 * compared as a difference.
 *
 * Runs against a real database when TEST_PG_URL is set. DATABASE_URL
 * must point at the same database.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";

vi.mock("server-only", () => ({}));
// The read model checks for a platform admin; this test has no request.
vi.mock("../gate", () => ({ assertPlatformAdmin: async () => {} }));

const PG_URL = process.env.TEST_PG_URL;
const d = PG_URL ? describe : describe.skip;

const suffix = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
const WORKSPACE = `ws_since_${suffix}`;
const USER = `user_since_${suffix}`;
const MODEL = `test/since-${suffix}`;
const DAY = 24 * 60 * 60_000;

d("usage totals over a period (integration)", () => {
  const client = new Client({ connectionString: PG_URL });
  const since = new Date(Date.now() - 30 * DAY);

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
       VALUES ($1, 'Since IT', $2, true, now(), now())`,
      [USER, `${USER}@example.test`]
    );
    await client.query(
      `INSERT INTO organization (id, name, slug, created_at, updated_at)
       VALUES ($1, 'Since IT', $1, now(), now())`,
      [WORKSPACE]
    );
    await client.query(
      `INSERT INTO usage_records
         (id, workspace_id, user_id, type, model, input_tokens, output_tokens, total_tokens, provider_cost_micros, recorded_at)
       VALUES
         ($1, $4, $5, 'ai_tokens', $6, 10, 5, 15, 2000000, now() - interval '2 days'),
         ($2, $4, $5, 'ai_tokens', $6, 10, 5, 15, 3000000, now() - interval '29 days'),
         ($3, $4, $5, 'ai_tokens', $6, 100, 50, 150, 70000000, now() - interval '400 days')`,
      [
        `u_recent_${suffix}`,
        `u_edge_${suffix}`,
        `u_old_${suffix}`,
        WORKSPACE,
        USER,
        MODEL,
      ]
    );
  });

  afterAll(async () => {
    await client.query(`DELETE FROM usage_records WHERE workspace_id = $1`, [
      WORKSPACE,
    ]);
    await client.query(`DELETE FROM organization WHERE id = $1`, [WORKSPACE]);
    await client.query(`DELETE FROM users WHERE id = $1`, [USER]);
    await client.end();
  });

  it("sums a model over the period, and over everything when no period is given", async () => {
    const { getUsageByModel } = await import("../usage");
    const mine = (rows: Awaited<ReturnType<typeof getUsageByModel>>) =>
      rows.find((row) => row.model === MODEL);

    expect(mine(await getUsageByModel(1000, { since }))).toMatchObject({
      requests: 2,
      inputTokens: 20,
      providerCost: { amount: 5_000_000 },
    });
    expect(mine(await getUsageByModel(1000))).toMatchObject({
      requests: 3,
      inputTokens: 120,
      providerCost: { amount: 75_000_000 },
    });
  });

  it("sums a user over the period", async () => {
    const { getUsageByUser } = await import("../usage");
    const mine = (rows: Awaited<ReturnType<typeof getUsageByUser>>) =>
      rows.find((row) => row.userId === USER);

    expect(mine(await getUsageByUser(1000, { since }))).toMatchObject({
      requests: 2,
      totalTokens: 30,
      providerCost: { amount: 5_000_000 },
    });
    expect(mine(await getUsageByUser(1000))).toMatchObject({ requests: 3 });
  });

  it("leaves what is older than the period out of the cost total and the record count", async () => {
    const { countUsageRecords, getProviderCostTotal } =
      await import("../usage");

    const [all, recent] = await Promise.all([
      getProviderCostTotal(),
      getProviderCostTotal({ since }),
    ]);
    // At least this suite's old row is in one and not the other.
    expect(all.amount - recent.amount).toBeGreaterThanOrEqual(70_000_000);
    expect(recent.amount).toBeGreaterThanOrEqual(5_000_000);

    const [everything, inPeriod] = await Promise.all([
      countUsageRecords(),
      countUsageRecords({ since }),
    ]);
    expect(everything - inPeriod).toBeGreaterThanOrEqual(1);
    expect(inPeriod).toBeGreaterThanOrEqual(2);
  });
});
