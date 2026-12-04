/**
 * `doctor --actions`: every function a browser can call, a server
 * action or a route handler, reaches something that refuses a caller
 * who is not signed in or not allowed, or is named as open to anyone.
 */

import { describe, expect, it } from "vitest";
import ts from "typescript";

import { findUnguarded, type ActionsConfig } from "./doctor-actions.js";

const check = (files: Record<string, string>, config: ActionsConfig = {}) =>
  findUnguarded(
    ts,
    Object.entries(files).map(([file, text]) => ({ file, text })),
    config
  );

const action = (body: string, imports = "") =>
  `"use server";\n${imports}\n${body}\n`;
const AUTH = `import { requireAuth, requireWorkspace, requireRole } from "@intelligo-dev/auth";`;

describe("server actions", () => {
  it("passes an action that calls a guard", () => {
    const result = check({
      "actions/orders.ts": action(
        `export async function list() { const { workspace } = await requireWorkspace(); return workspace.id; }`,
        AUTH
      ),
    });
    expect(result).toEqual({ checked: 1, unguarded: [], stale: [] });
  });

  it("names an action that reaches none", () => {
    const result = check({
      "actions/orders.ts": action(
        `export async function list(workspaceId: string) { return db.select(workspaceId); }\n` +
          `export const remove = async (id: string) => { await db.delete(id); };`,
        `import { db } from "@/lib/db";`
      ),
    });
    expect(result.checked).toBe(2);
    expect(result.unguarded).toEqual([
      "actions/orders.ts#list",
      "actions/orders.ts#remove",
    ]);
  });

  it("follows a call into the module's own helper", () => {
    const result = check({
      "actions/orders.ts": action(
        `async function actor() { return requireRole(["owner"]); }\n` +
          `export async function remove(id: string) { await actor(); return id; }`,
        AUTH
      ),
    });
    expect(result.unguarded).toEqual([]);
  });

  it("is not fooled by a local function that shares a guard's name", () => {
    const result = check({
      "actions/orders.ts": action(
        `async function requireWorkspace() { return {}; }\n` +
          `export async function read() { await requireWorkspace(); }`
      ),
    });
    expect(result.unguarded).toEqual(["actions/orders.ts#read"]);
  });

  it("is not fooled by a guard imported from somewhere else", () => {
    const result = check({
      "actions/orders.ts": action(
        `export async function read() { await requireAuth(); }`,
        `import { requireAuth } from "@/lib/not-a-guard";`
      ),
    });
    expect(result.unguarded).toEqual(["actions/orders.ts#read"]);
  });

  it("ignores what a browser cannot call: a module without the directive, a sync export, a type", () => {
    const result = check({
      "lib/orders.ts": `export async function list() { return []; }`,
      "actions/orders.ts": action(
        `export function label() { return "x"; }\nasync function helper() {}`
      ),
    });
    expect(result).toEqual({ checked: 0, unguarded: [], stale: [] });
  });

  it("reads the directive under a leading comment", () => {
    const result = check({
      "actions/orders.ts": `/** Orders. */\n"use server";\nexport async function list() { return []; }`,
    });
    expect(result.unguarded).toEqual(["actions/orders.ts#list"]);
  });
});

describe("route handlers", () => {
  const ROUTE = `import { withRole, withCronSecret } from "@intelligo-dev/next/route";`;

  it("passes a handler wrapped in a guard", () => {
    const result = check({
      "app/api/invoices/route.ts":
        `${ROUTE}\nexport const GET = withRole(["owner"], async () => Response.json([]));\n` +
        `export const POST = withCronSecret(async () => new Response(null));`,
    });
    expect(result).toEqual({ checked: 2, unguarded: [], stale: [] });
  });

  it("passes a handler that calls a guard in its body", () => {
    const result = check({
      "app/[locale]/api/x/route.tsx": `${AUTH}\nexport async function DELETE() { await requireAuth(); return new Response(null); }`,
    });
    expect(result.unguarded).toEqual([]);
  });

  it("names a handler that reaches none, by its verb", () => {
    const result = check({
      "app/api/orders/route.ts":
        `export async function GET() { return Response.json([]); }\n` +
        `export const POST = async () => new Response(null);\n` +
        `export const dynamic = "force-dynamic";\nexport const maxDuration = 60;`,
    });
    expect(result.checked).toBe(2);
    expect(result.unguarded).toEqual([
      "app/api/orders/route.ts#GET",
      "app/api/orders/route.ts#POST",
    ]);
  });

  it("takes the chat transport's verbs as guarded: it resolves the caller itself", () => {
    const result = check({
      "app/api/chat/route.ts": `import { createChatHandler } from "@intelligo-dev/chat";\nexport const { POST, DELETE } = createChatHandler(config);`,
    });
    expect(result).toEqual({ checked: 2, unguarded: [], stale: [] });
  });

  it("follows a handler made once at the top of the module and called per request", () => {
    const result = check({
      "app/api/webhooks/stripe/route.ts":
        `import { createStripeWebhookHandler } from "@intelligo-dev/billing";\n` +
        `const handler = createStripeWebhookHandler();\n` +
        `export async function POST(request: Request) { return handler(request); }`,
      "app/api/other/route.ts":
        `const handler = makeSomething();\n` +
        `export async function POST(request: Request) { return handler(request); }`,
    });
    expect(result.unguarded).toEqual(["app/api/other/route.ts#POST"]);
  });

  it("knows the scaffold's open routes: the liveness probe and a payment provider's callback", () => {
    const body = `export async function GET() { return Response.json({}); }\nexport async function POST() { return Response.json({}); }`;
    const result = check({
      "app/api/health/route.ts": `export async function GET() { return Response.json({ status: "ok" }); }`,
      "app/api/webhooks/local-payment/route.ts": body,
      "app/api/webhooks/elsewhere/route.ts": body,
    });
    expect(result.unguarded).toEqual([
      "app/api/webhooks/elsewhere/route.ts#GET",
      "app/api/webhooks/elsewhere/route.ts#POST",
    ]);
  });

  it("leaves a handler the framework ships to the framework", () => {
    const result = check({
      "app/api/auth/[...all]/route.ts": `export { GET, POST } from "@intelligo-dev/next/auth";`,
    });
    expect(result).toEqual({ checked: 0, unguarded: [], stale: [] });
  });

  it("names a handler re-exported from the app's own code, which it cannot read through", () => {
    const result = check({
      "app/api/hook/route.ts": `export { POST } from "@/lib/hook";`,
    });
    expect(result.unguarded).toEqual(["app/api/hook/route.ts#POST"]);
  });

  it("looks at route files alone, not at a file that only exports a GET", () => {
    const result = check({
      "lib/fetchers.ts": `export async function GET() { return 1; }`,
    });
    expect(result.checked).toBe(0);
  });
});

describe("what the app declares", () => {
  const files = {
    "actions/orders.ts": action(
      `export async function list() { await requireMember(); }\n` +
        `export async function status() { return "ok"; }`,
      `import { requireMember } from "@/lib/guards";`
    ),
  };

  it("takes a guard of the app's own, named by where it is imported from", () => {
    const result = check(files, { guards: ["@/lib/guards#requireMember"] });
    expect(result.unguarded).toEqual(["actions/orders.ts#status"]);
  });

  it("passes an action listed as open to anyone, with why", () => {
    const result = check(files, {
      guards: ["@/lib/guards#requireMember"],
      public: {
        "actions/orders.ts#status": "a health line for the login page",
      },
    });
    expect(result.unguarded).toEqual([]);
  });

  it("reports a public entry that names nothing, so the list cannot outlive the code", () => {
    const result = check(files, {
      guards: ["@/lib/guards#requireMember"],
      public: {
        "actions/orders.ts#status": "a health line",
        "actions/orders.ts#gone": "was removed",
      },
    });
    expect(result.stale).toEqual(["actions/orders.ts#gone"]);
  });

  it("does not take an entry with no reason", () => {
    const result = check(files, {
      guards: ["@/lib/guards#requireMember"],
      public: { "actions/orders.ts#status": "  " },
    });
    expect(result.unguarded).toEqual(["actions/orders.ts#status"]);
  });
});
