/**
 * The quickstart, as the CLI runs it. Every command is one a new app
 * takes, and the output lines are the ones the commands print:
 *   1. `intelligo create` asks which pages to install, scaffolds, then
 *      runs `shadcn add` for the design-system base and the pages
 *      (packages/cli/src/commands/create-flow.ts).
 *   2. `pnpm db:migrate` is the scaffold's script over `intelligo migrate`
 *      (packages/cli/src/commands/migrate.ts).
 *   3. `pnpm dev` is the scaffold's own script, on port 3000.
 * tests/architecture/docs.test.ts holds the file count, the page list and
 * the migration names to the CLI's templates and the migration chain.
 */
export const QUICKSTART = [
  {
    title: "Create",
    cmd: "pnpm dlx @intelligo-dev/cli create my-app",
    note: "Next.js 16, shadcn, Tailwind 4, next-intl and a composition root wired to the execution boundary. It asks which pages you want and installs them as your source.",
    out: [
      "◆ Which pages should be installed? (space to toggle)",
      "● Also installing what they build on: route-error",
      "◆ Scaffolded 35 files in my-app",
      "◇ pnpm install",
      "◇ pnpm exec shadcn add @intelligo/intelligo --yes --overwrite",
      "◇ pnpm exec shadcn add @intelligo/route-error @intelligo/app-shell @intelligo/auth-login @intelligo/auth-signup @intelligo/dashboard @intelligo/chat --yes --overwrite",
      "",
      "Next",
      "  cd my-app",
      "  docker compose up -d   # the local database .env.local points at",
      "  pnpm dev",
      "",
      "6 page(s) installed.",
    ],
  },
  {
    title: "Migrate",
    cmd: "pnpm db:migrate",
    note: "After `docker compose up -d` (or with your own DATABASE_URL in .env.local). The framework's schema, applied in one transaction — then drizzle-kit for the tables you add.",
    out: [
      "✓ Applied 22 migration(s):",
      "    0000_baseline",
      "    0001_reconcile_chain_built_databases",
      "    0002_webhook_claim_lease",
      "    0003_local_payments",
      "    0004_usage_subjects",
      "    0005_local_invoice_expiry",
      "    0006_local_invoice_grant",
      "    0007_schema_hardening",
      "    0008_wide_counters_kept_ledgers",
      "    0009_invitation_product_fields",
      "    0010_deployment_spend",
      "    0011_list_indexes",
      "    0012_maintenance_runs",
      "    0013_jobs_dedupe",
      "    0014_execution_progress",
      "    0015_cache_token_counts",
      "    0016_message_origin",
      "    0017_run_payer",
      "    0018_message_stop_reason",
      "    0019_two_factor",
      "    0020_feature_quota_period",
      "    0021_job_asker_progress_result",
    ],
  },
  {
    title: "Run",
    cmd: "pnpm dev",
    note: "Sign up, land in a workspace and chat. It streams against a built-in stub model until GOOGLE_GENERATIVE_AI_API_KEY is in .env.local; then every turn runs on Gemini, metered and billed. `pnpm exec intelligo doctor` says what is still missing.",
    out: [
      "▲ ready on http://localhost:3000",
      "sign-up → workspace → dashboard",
    ],
  },
];
