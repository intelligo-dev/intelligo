# ============================================
# Required — the app will not boot without these.
# ============================================

# Postgres with the pgvector extension (Neon, Supabase, RDS, or local).
DATABASE_URL=
# Driver is chosen from the URL (Neon hosts get the WebSocket driver,
# everything else node-postgres). Force it with pg | neon-serverless.
# INTELLIGO_DB_DRIVER=
# Connections the pool may open per server process (default 10). A
# request waits at most 15 seconds for one before it fails.
# DATABASE_POOL_MAX=

# At least 32 characters. Generate with: openssl rand -base64 32
BETTER_AUTH_SECRET=

# Where users reach the app. Auth callbacks, email links and redirects
# are built from it, so production needs the public https URL.
NEXT_PUBLIC_APP_URL=http://localhost:3000

# More origins sign-in accepts besides NEXT_PUBLIC_APP_URL: a tunnel or a
# second port in development. Comma-separated, no spaces. A session
# belongs to the host it was made on, so sign in again on each.
# BETTER_AUTH_TRUSTED_ORIGINS=https://my-tunnel.example.dev,http://localhost:3001

# Which product's plans the billing engine bills against. Your
# composition root also sets this via setDefaultProductSlug(); the
# variable is here so CLI tooling can check it without booting the app.
INTELLIGO_BILLING_PRODUCT=__APP_SLUG__

# ============================================
# Optional — everything works locally without these.
# ============================================

# Sign in with Google or GitHub. A provider's button appears once both
# of its values are set; the callback URL to register with the provider
# is NEXT_PUBLIC_APP_URL + /api/auth/callback/google (or /github).
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=

# Any other OAuth 2.0 or OpenID Connect provider: list its id, then its
# OAUTH_<ID>_* values (better-auth 1.7 or later). Its button appears once
# they are complete; the callback URL is NEXT_PUBLIC_APP_URL +
# /api/auth/callback/<id>.
# DISCOVERY_URL replaces the three endpoint URLs for an OIDC provider. A
# provider whose profile lacks an email for some accounts needs a profile
# mapper (registerOAuthProfileMapper in the composition root).
# OAUTH_PROVIDERS=
# OAUTH_<ID>_CLIENT_ID=
# OAUTH_<ID>_CLIENT_SECRET=
# OAUTH_<ID>_AUTHORIZATION_URL=
# OAUTH_<ID>_TOKEN_URL=
# OAUTH_<ID>_USERINFO_URL=
# OAUTH_<ID>_DISCOVERY_URL=
# OAUTH_<ID>_SCOPES=
# OAUTH_<ID>_NAME=
# The profile field identifying the account when it is not `id` (plain
# OAuth) or `sub` (OpenID Connect), e.g. a plain provider answering `sub`.
# OAUTH_<ID>_SUBJECT_FIELD=

# Behind proxies: the headers the auth rate limiter reads the client's
# address from, in order (default x-forwarded-for), and the proxies'
# CIDRs, so a forwarded chain is read up to the first hop not among them.
# Without them, an app behind more than one proxy counts every client
# as one.
# AUTH_IP_HEADERS=
# AUTH_TRUSTED_PROXIES=

# Email. Without a provider, emails (verification, invitations, reset
# links) are printed to the server console in development, and sign-ups
# are not held for email verification; production refuses to start
# unless EMAIL_PROVIDER=console.
# RESEND_API_KEY=
# The sender of every email, on a domain verified with Resend. Required
# with RESEND_API_KEY: there is no built-in sender, so sends fail without
# it. Loops ignores it and takes the sender from each template.
# EMAIL_FROM=Acme <noreply@example.com>
# The product's name in every email's heading and footer; defaults to
# the display name in EMAIL_FROM. SUPPORT_EMAIL is the address the
# footer offers for replies; without it the footer offers none.
# APP_NAME=Acme
# SUPPORT_EMAIL=support@example.com
# Loops sends by template id instead of HTML: map each template with
# LOOPS_TRANSACTIONAL_ID_<KEY>, e.g. LOOPS_TRANSACTIONAL_ID_VERIFY_EMAIL.
# LOOPS_API_KEY=
# With both keys set Resend wins; force one with resend | loops | console.
# For a provider of your own (SES, Postmark, SMTP), set custom and bind it
# in lib/intelligo.ts with setEmailProvider from @intelligo-dev/core/email.
# EMAIL_PROVIDER=

# Stripe. Billing pages say "not configured" until these are set; the
# webhook at /api/webhooks/stripe verifies with the secret.
# STRIPE_SECRET_KEY=
# STRIPE_WEBHOOK_SECRET=

# File storage for chat attachments in stored mode, on any S3-compatible
# bucket. Read by s3StorageFromEnv() once lib/intelligo.ts binds it with
# setStorageAdapter() (see @intelligo-dev/core's README). The bucket and
# both keys go together; the region defaults to auto.
# STORAGE_BUCKET=
# STORAGE_REGION=
# STORAGE_ENDPOINT=
# STORAGE_ACCESS_KEY_ID=
# STORAGE_SECRET_ACCESS_KEY=

# Which registered payment provider serves payments outside Stripe
# (registerPaymentProvider in the composition root). Defaults to the
# in-memory mock, which production refuses.
# PAYMENT_MODE=

# AI providers. Chat answers from a built-in stub model until a key is
# set. With the chat page installed, GOOGLE_GENERATIVE_AI_API_KEY alone
# makes every turn run on Gemini (lib/chat-model.ts); the others are
# read once that file binds their provider. The provider's SDK reads its
# key, and the framework checks none of them.
# GOOGLE_GENERATIVE_AI_API_KEY=
# OPENAI_API_KEY=
# ANTHROPIC_API_KEY=
# The stub refuses to reply in a production build, so a deployment that
# never bound a model fails loudly. Set to 1 for one meant to run on it.
# INTELLIGO_ALLOW_STUB_MODEL=

# Bearer token your scheduler sends to /api/cron/maintenance
# (`intelligo add maintenance`). At least 32 characters.
# CRON_SECRET=

# How much the server logs: fatal, error, warn, info, debug or trace.
# Defaults to info in production and debug elsewhere.
# LOG_LEVEL=

# In production the log shortens every id. Set to 1 to write the ids of
# runs, requests, jobs and conversations whole, so a line can be looked
# up against its row. Ids of people and workspaces stay shortened.
# LOG_FULL_IDS=

# Comma-separated emails allowed to reach the Intelligo admin console.
# Closed by default: with no value, nobody is a platform admin.
# PLATFORM_ADMIN_EMAILS=

# Set to true to refuse the console to a platform admin who has not
# turned two-step sign-in on (Settings, Security).
# PLATFORM_ADMIN_REQUIRE_2FA=

# Days a deleted account can still be restored before it is purged
# (default 30). The restore screen and the purge both read it.
# ACCOUNT_DELETION_GRACE_DAYS=
