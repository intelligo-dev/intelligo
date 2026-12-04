import { expect, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * What the browser specs share: an account of the spec's own, the
 * composer, and the database for the two things a browser cannot do,
 * read an email and make an admin.
 *
 * Every spec signs up its own account, so the specs run in any order
 * and a failure in one says nothing about another.
 */

/** Passes the sign-up schema: 8+ characters, an upper, a lower and a digit. */
export const PASSWORD = "Browser-Journey-0";

/** An address no other spec or run uses. */
export function uniqueEmail(spec: string): string {
  return `e2e+${spec}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/** Fills and sends the sign-up form; the page ends on what follows it. */
export async function fillSignUp(
  page: Page,
  account: { name: string; email: string }
): Promise<void> {
  await page.getByLabel("Name").fill(account.name);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(/Password must contain/)).toHaveCount(0);
}

/**
 * Signs up and skips onboarding: the page ends on the dashboard.
 *
 * The app allows an address a few sign-ups a minute, and every spec's
 * account comes from this one. The count is the test database's, so it
 * is emptied first: the limit is tested where it is defined, and here
 * it would only make the suite depend on how fast it runs.
 */
export async function signUp(
  page: Page,
  account: { name: string; email: string }
): Promise<void> {
  await withDatabase((client) =>
    client.query(`DELETE FROM rate_limits WHERE key LIKE '%/sign-up/%'`)
  );
  await page.goto("/signup");
  await fillSignUp(page, account);
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/**
 * Empties every request count of the test database. A spec that makes
 * the same kind of request several times in a few seconds calls it
 * between them, for the reason `signUp` gives.
 */
export async function clearRateLimits(): Promise<void> {
  await withDatabase((client) => client.query(`DELETE FROM rate_limits`));
}

/**
 * Signs an existing account in: the page ends on the dashboard. The
 * sign-in count is emptied first, for the reason `signUp` gives.
 */
export async function signIn(
  page: Page,
  account: { email: string; password: string }
): Promise<void> {
  await withDatabase((client) =>
    client.query(`DELETE FROM rate_limits WHERE key LIKE '%/sign-in/%'`)
  );
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/**
 * Types into the composer and sends. Text typed before the page has
 * hydrated is dropped, so it types again until the send button enables.
 */
export async function send(page: Page, text: string): Promise<void> {
  const input = page.getByPlaceholder("Send a message…");
  const button = page.getByRole("button", { name: "Send message" });
  await expect(async () => {
    await input.fill(text);
    await expect(button).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await button.click();
}

/**
 * Fills a form whose button stays disabled until its fields have
 * values. Text typed before the page has hydrated is dropped, so the
 * fields are filled again until the button enables.
 */
export async function fillUntilEnabled(
  fields: [field: Locator, value: string][],
  button: Locator
): Promise<void> {
  await expect(async () => {
    for (const [field, value] of fields) await field.fill(value);
    await expect(button).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

/**
 * A time zone where today is another day than it is for this process,
 * and so for the app it started: a page that writes a date once on the
 * server and again in the browser shows two different days there.
 * The two candidates are twenty-five hours apart, so one always differs.
 */
export function zoneOnAnotherDay(): string {
  const day = (timeZone?: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  return ["Pacific/Pago_Pago", "Pacific/Kiritimati"].find(
    (zone) => day(zone) !== day()
  )!;
}

/**
 * What React reports when a page does not match what the server sent.
 * Call before the page is opened; read `errors` after it has settled.
 */
export function hydrationErrors(page: Page): { errors: string[] } {
  const seen = { errors: [] as string[] };
  const note = (text: string) => {
    if (/hydrat|Minified React error #(418|423|425)/i.test(text)) {
      seen.errors.push(text.slice(0, 200));
    }
  };
  page.on("pageerror", (error) => note(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") note(message.text());
  });
  return seen;
}

/** Runs `fn` with a connection to the app's database, then closes it. */
export async function withDatabase<T>(
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** One value read from the database, awaited until a row is there. */
export async function awaitRow<Row extends Record<string, unknown>>(
  text: string,
  params: unknown[]
): Promise<Row> {
  let found: Row | undefined;
  await expect
    .poll(
      async () => {
        found = await withDatabase(
          async (client) => (await client.query(text, params)).rows[0] as Row
        );
        return found !== undefined;
      },
      { timeout: 15_000, intervals: [250, 500, 1_000] }
    )
    .toBe(true);
  return found!;
}
