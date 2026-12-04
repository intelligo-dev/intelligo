import catalog from "./intelligo-catalog.json";

/**
 * What building an idea on Intelligo takes: the registry pages it installs,
 * the seams it configures and what is left for the founder to write. Every
 * name comes from `intelligo-catalog.json`, generated from the registry
 * this app runs on, so the agent cannot recommend a page that does not exist.
 */

export const CAPABILITIES = [
  "accounts",
  "teams",
  "subscriptions",
  "usage_billing",
  "chat",
  "agent_tools",
  "documents",
  "onboarding",
  "notifications",
  "public_sharing",
  "embedded_widget",
  "translations",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

type Need = { items: string[]; seams: string[]; youWrite: string[] };

const NEEDS: Record<Capability, Need> = {
  accounts: {
    items: [
      "auth-login",
      "auth-signup",
      "auth-password-reset",
      "auth-email-verification",
      "profile-settings",
      "privacy-settings",
    ],
    seams: [],
    youWrite: [],
  },
  teams: {
    items: ["workspace-settings", "team-settings", "invitation-accept"],
    seams: ["lib/settings-nav.ts"],
    youWrite: [],
  },
  subscriptions: {
    items: ["pricing", "checkout", "billing-settings", "feature-gating"],
    seams: [
      "lib/billing-config.ts",
      "lib/feature-catalog.ts",
      "lib/feature-gating-config.ts",
    ],
    youWrite: ["Your plans and which features each grants (lib/plans.ts)"],
  },
  usage_billing: {
    items: ["usage", "trial-banner"],
    seams: ["lib/trial-banner-config.ts", "lib/credit-bundle-config.tsx"],
    youWrite: ["The models you bill against, with their prices"],
  },
  chat: {
    items: ["chat", "chat-share"],
    seams: [
      "lib/chat-config.tsx",
      "lib/chat-server-config.ts",
      "lib/chat-model.ts",
    ],
    youWrite: ["Your agent's system prompt and model choice"],
  },
  agent_tools: {
    items: ["chat"],
    seams: ["lib/chat-server-config.ts", "lib/chat-renderers.tsx"],
    youWrite: ["Your tools: the product's actual work, as AI SDK tools"],
  },
  documents: {
    items: ["artifacts"],
    seams: ["lib/document-patterns.ts", "lib/chat-canvas-config.tsx"],
    youWrite: [],
  },
  onboarding: {
    items: ["onboarding", "dashboard"],
    seams: ["lib/onboarding-steps.ts", "lib/dashboard-config.tsx"],
    youWrite: ["What a new workspace starts with (lib/workspace-bootstrap.ts)"],
  },
  notifications: {
    items: ["notifications"],
    seams: ["lib/notification-types.tsx"],
    youWrite: [],
  },
  public_sharing: {
    items: ["chat-share"],
    seams: [],
    youWrite: [],
  },
  embedded_widget: {
    items: ["chat-widget", "chat-panel"],
    seams: ["lib/chat-widget-config.tsx"],
    youWrite: [],
  },
  translations: {
    items: ["language-switcher"],
    seams: [],
    youWrite: ["messages/<locale>/*.json for each language"],
  },
};

/** What an AI SaaS on Intelligo needs before its own product code. */
export const BASELINE_CAPABILITIES: readonly Capability[] = [
  "accounts",
  "teams",
  "subscriptions",
  "usage_billing",
  "chat",
  "agent_tools",
  "documents",
  "onboarding",
];

/** Installed by every app: the shell, its settings and its error pages. */
const BASE_ITEMS = ["app-shell", "settings-shell", "route-error"];

export type BuildMap = {
  frameworkVersion: string;
  items: { name: string; title: string; description: string }[];
  seams: { file: string; purpose: string }[];
  youWrite: string[];
  commands: string[];
};

const byName = new Map(catalog.items.map((item) => [item.name, item]));
const seamPurpose = new Map(catalog.seams.map((s) => [s.file, s.purpose]));

export function mapToIntelligo(
  capabilities: readonly Capability[],
  appName = "my-app"
): BuildMap {
  const wanted = new Set<string>(BASE_ITEMS);
  const seams = new Set<string>();
  const youWrite = new Set<string>();
  for (const capability of new Set(capabilities)) {
    const need = NEEDS[capability];
    need.items.forEach((item) => wanted.add(item));
    need.seams.forEach((seam) => seams.add(seam));
    need.youWrite.forEach((line) => youWrite.add(line));
  }
  // An item's own prerequisites come with it.
  for (const name of [...wanted]) {
    for (const dep of byName.get(name)?.requires ?? []) wanted.add(dep);
  }
  const items = catalog.items
    .filter((item) => wanted.has(item.name))
    .map(({ name, title, description }) => ({ name, title, description }));
  const slug =
    appName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "my-app";
  return {
    frameworkVersion: catalog.frameworkVersion,
    items,
    seams: [...seams].map((file) => ({
      file,
      purpose: seamPurpose.get(file) ?? "",
    })),
    youWrite: [...youWrite],
    commands: [
      `pnpm dlx @intelligo-dev/cli@${catalog.frameworkVersion} create ${slug} --items ${items.map((i) => i.name).join(",")} --yes`,
      `cd ${slug} && cp .env.example .env.local`,
      "pnpm db:migrate && pnpm dev",
    ],
  };
}

/** Names the catalog does not know; the test keeps this empty. */
export function unknownItems(): string[] {
  const names = new Set([
    ...BASE_ITEMS,
    ...Object.values(NEEDS).flatMap((n) => n.items),
  ]);
  return [...names].filter((name) => !byName.has(name));
}

/** Seams the catalog does not know; the test keeps this empty. */
export function unknownSeams(): string[] {
  const files = new Set(Object.values(NEEDS).flatMap((n) => n.seams));
  return [...files].filter((file) => !seamPurpose.has(file));
}
