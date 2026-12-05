# Changelog

All notable changes to the Intelligo framework. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[SemVer](https://semver.org/).

Intelligo was built for seven months (February–August 2026) inside the
original private repository, which also carried a production product.
That history is not published, so this file is the record of
it. Versions **0.1–0.11** are the milestone tags that repository
carried; **0.12–0.15** are assigned here, after the fact, to the
untagged milestones that followed. None of them were released to npm —
**1.0.0-beta.1 is the first published version.** Product work that
happened alongside the framework is out of scope and noted only where
it explains a framework decision.

From 1.3.0, and its prereleases, every section opens with three
bullets: **Upgrade:** required, recommended or optional; **Breaking:**
none, or what a consumer changes (with the steps under `### Upgrading`);
**Migrations:** none, or the migrations `intelligo migrate` applies
since the previous stable release, or for a prerelease since the
previous tag of its series.

## [Unreleased]

### Added

- **An example of a feature that is not a conversation.** The `summaries` registry item is a page at `/summaries`: a text goes in, a background job summarises it for a price per page, and the result is saved as a document. The action queues the job for the person who asked and returns at once; the job runs the model call in an execution, so it is admitted, charged and on the usage page; the page lists the caller's own work with its stage, result and charge, and can be left and come back to. The summary is saved inside the run, so one that is not kept is not charged, and it opens on a page of the item's own, `/summaries/<id>`. It needs the `chat` and `pricing` items, runs on the stub model without a key, and its price and limits are the seam `lib/summary-config.ts`. The guide "Build your first feature" walks through it from the installed code. `intelligo sync summaries` installs it; the default `lib/nav-config.ts` links it, and an app that has that file keeps its own.
- **A job says who asked for it, where it is and what it made.** A page that starts background work had nothing to show for it afterwards: the queue kept a status and a last error, for an operator. `enqueue` takes a `userId`; a handler calls `reportProgress(job, { done: 2, of: 5 })` while it runs, and what it returns is kept as the job's `result`. `listJobs({ workspaceId, userId, kinds })` and `getJob(id, { workspaceId, userId })` read them back within a workspace, which is the read behind a "your work" page; `before` takes the last job of a page for the next one. A handler that returns nothing is unchanged. Migration `0021_job_asker_progress_result` adds three nullable columns to `jobs`: `user_id`, `progress` and `result`.
- **A run can be charged what it measured.** Work priced by what it turns out to be (minutes, pages, images) had two choices: its tokens' price, or a fixed price named before it ran. A run begun with `price` now holds that as the most it can cost, and `run.complete({ charge })` settles the measured amount and releases the rest; `complete({ providerCost })` does the same for a run begun with one. A charge above the price, in another currency or not a positive whole number of micros throws before anything is charged and leaves the run open. `runWithExecution` and `streamWithExecution` take `price`, `providerCost` and a `measure(result)` that returns them. `complete()` with no charge is the fixed price as before.
- **A feature limit can be per month.** `registerFeatureQuotaPeriod(productSlug, "month")` makes every feature counter of a product start again when the calendar month turns in UTC, so "50 exports a month" means that. Until now a counter was a lifetime total and a monthly limit needed a job of the product's own to clear it. No job is involved: the first count in a new month replaces the old month's row, in the statement that counts. A product that does not call it keeps lifetime totals. Migration `0020_feature_quota_period` adds one nullable column, `user_quotas.period_start`.
- **A new app answers from a real model with one key.** The chat page's model file (`lib/chat-model.ts`) called the stub until it was rewritten by hand. It now runs every turn on Gemini once `GOOGLE_GENERATIVE_AI_API_KEY` is set, through `@ai-sdk/google`, which the chat item installs; without the key it is the stub as before. An app that already has the file keeps its own: `intelligo sync --diff lib/chat-model.ts` shows the new default.
- **A new app starts with a database.** `intelligo create` writes a `docker-compose.yml` (Postgres with pgvector, on this machine only, port 54329) and, for an app outside a workspace, points `DATABASE_URL` in the generated `.env.local` at it. The closing instructions are `docker compose up -d`, migrate, run. A database of your own replaces the one line.
- **A new app carries an `AGENTS.md`.** What is the registry's and what is yours, the rules an upgrade depends on, and the commands, for a coding agent and for a person.
- **Sharing a conversation is in the workspace's audit trail.** The `chat` item's share action emits `conversation.shared` when a public link is made and `conversation.unshared` when it is withdrawn, with the conversation's id and, when a platform admin was acting as the user, the admin's id. Until now a link made during a support session left no record after the session ended. `intelligo sync chat` brings it; nothing is recorded until `setSecurityEventHandler` is bound, as for the other security events.

### Fixed

- **A new app's composition root composes again after a compose that threw.** `composeIntelligo()` in the scaffold's `lib/intelligo.ts` marked itself done before it bound anything, so in a process that outlived a first failure (a dev server, a worker, a test run with a variable missing) every later call skipped the registrations and went on with nothing bound. The mark is now put back when binding throws. An app that has the file keeps its own: wrap `bind()` in `try { bind(); } catch (error) { composed = false; throw error; }`.
- **A bound runtime's chat turn is held for the steps the chat states.** A turn run through `streamTurn` (the Mastra binding) was admitted on a hold for one model call whatever its tool loop could take, because the runtime's tools are its own and the transport saw none; the README said the run "is held whole". The hold now covers `maxSteps` model calls when the chat config or the agent states it, and one when neither does. A chat that sets both `streamTurn` and `maxSteps` holds more credit per turn than before and settles the same; one that gives the limit only to the binding should state it on the chat config too, as the guide now shows.
- **A recorded item this CLI's registry does not ship no longer stops `sync` and `remove`.** With such an item in `intelligo.manifest.json` (one a newer CLI recorded, or one a later release retires), `sync`, `sync --check`, `sync --diff`, `upgrade` and `remove` of any item ended in `Unknown registry item`. The item is now left out of the run and named on stderr, the other items sync as before, and `intelligo remove <item>` forgets it in the manifest without deleting a file.
- **`intelligo sync` finds a shadcn that a workspace hoisted.** It looked for the command only in the app's own `node_modules/.bin`, so an app that is a member of an npm, yarn or bun workspace, where commands are linked at the workspace's root, was told shadcn is not installed, and `intelligo create` and `add` planned an install that had already happened. The command is now found from the app upward, as packages are.
- **`upgrade --diff`, `upgrade --accept` and `sync --diff` take the path as it is typed.** They matched the argument against the manifest's own spelling, so `./lib/plans.ts`, an absolute path or Windows' `lib\plans.ts` was answered with "No generated file". Each now names the recorded `lib/plans.ts`.
- **A clone with CRLF line endings no longer reads as edited.** Git on Windows checks text files out with CRLF by default, and the CLI compared files by the hash of their bytes: in such a clone `intelligo sync --check` reported every installed file as edited, `intelligo upgrade --check` every scaffold file as customized, and `intelligo migrate --check` the app's own migrations as both unknown and pending. Files are now compared as LF, the app's migrations are recognised under either line ending, and a new app carries a `.gitattributes` that keeps every checkout on LF. An existing app can add the file itself: one line, `* text=auto eol=lf`.
- **The page after checkout no longer thanks a visitor for a payment it cannot find.** For a session it could not read (a mistyped or stale link, another workspace's session, the payment provider not answering) `/checkout/success` showed a green check with "Thank you. Your payment is being processed", and logged nothing. It now says it could not confirm the checkout, points at billing settings, where a payment that was made shows, and logs the session and the workspace. `intelligo sync checkout` brings the page and its three `fallback.*` messages in both languages.
- **What `prepareMessages` spent is charged when the turn then fails.** Usage reported with `turn.addUsage` was settled for a turn that ran and for one `prepareMessages` refused, and dropped in two other endings: `prepareMessages` threw an ordinary error, or the first turn's conversation could not be created. Both now charge it as executions of their own, as a refusal does.
- **A continuation takes a tool's result from the client only for a tool the client runs.** The chat transport copies a client's answers onto the stored assistant message. A result is now copied only for a tool the agent has without a server-side `execute`; a call to a tool the server runs keeps its stored state, and a continuation that answers it is refused as a bad request.
- **An owner whose account is scheduled for deletion no longer counts as an owner.** The account keeps its membership until it is purged, and `leaveWorkspace` and `deleteAccount` counted it: with two owners, one could delete their account and the other then leave or delete theirs, and after the purge the workspace had members and no owner, or nobody, with its subscription still running. Both now count only owners whose accounts are staying, so the last of them gets `sole_owner` and transfers ownership or deletes the workspace first.
- **A refund gives back no more than the charge took.** A charge settled against pools that could not cover it is recorded in full while the balance stops at zero, and `refundCharge` credited up to the recorded amount: the workspace ended ahead by the part nobody had paid. Settlement now notes that part on the charge's usage row (`shortfallMicros` in its metadata), and a refund is capped at the rest; asking for more is `refund_exceeds_charge`, as before for more than the charge.
- **An `insufficient_credits` refusal no longer says the workspace has enough.** The reason named the sum of the plan allowance, the top-up balance and the trial, but one request is paid by allowance and top-up together or by the trial alone, so it could read "need ~$1.00, have $1.30". It now names what one request can draw on, less what other requests hold.
- **A dispute that is won gives the credit back.** `charge.dispute.created` takes the disputed share of a credit purchase out of the balance, and nothing returned it when the dispute closed in the deployment's favour: the payment stood and the workspace had lost what it paid for. `charge.dispute.closed` is now handled. For `won`, or an inquiry closed without a dispute, what the opening debited goes back into the balance once, the purchase is `completed` again, and `billing.credit_restored` is audited. **Add `charge.dispute.closed` to the events your Stripe webhook endpoint sends.**
- **`invoice.paid` writes the subscription's state as Stripe holds it now.** It wrote `active` and the period of the invoice's first line, so a delivery retried after later events made an unpaid or paused subscription active again or moved its period back. The subscription is read back from Stripe, as `customer.subscription.updated` already did.
- **A late `checkout.session.completed` no longer replaces a newer subscription.** A delivery that kept failing and succeeded after its subscription had ended, and after the workspace had subscribed again, wrote the ended one over the row and the workspace dropped to the free plan. An ended subscription is now written only over itself, over none, or over one that has ended too.
- **A run longer than ten minutes keeps its hold.** A credit hold lapsed ten minutes after admission whether or not its run was still working, and a lapsed hold is not counted: a second run was admitted against the same balance and the same spend cap, and the maintenance sweep took the first for abandoned. `run.progress()` now renews the hold through a new optional port, `keepHold` (billing binds it to the new `renewReservation`), and `runWithExecution` reports progress every three minutes while the work runs. A product with its own ports loses nothing by not binding it.
- **`runWithExecution` returns work that finished when charging it failed.** The error escaped, a job that retried ran the model again, and the workspace paid twice once the first run was reconciled. `complete()` now throws `SettlementPendingError` (the original as `cause`, same message) for a failure after the run was claimed, and the runner returns the result: the charge is owed and `reconcile()` settles it.
- **A run that reports a model with no price is charged as the model it was admitted with.** `complete({ model })` settled against the reported id even when the price registry did not hold it, which threw after the run was claimed and left it unsettled for good. A reported model that has a price is still the one charged; one that does not is kept in the metadata as `reportedModel`.
- **One run that cannot be settled no longer holds up the sweep.** `findStaleExecutions` took the hundred oldest by start time, so rows whose settlement failed every time stayed at the head. `reconcile()` marks a `settling` row it could not finish as heard from, and the sweep takes the longest-silent rows first.
- **The QR payment dialog tells its caller the payment was confirmed.** `LocalPaymentModal` set the timer for `onPaid` inside the effect that polls, and reaching "paid" ended that effect and cleared the timer, so `onPaid` never ran: the dialog stayed on "All set" until it was closed by hand. It now runs once, 1.2 seconds after the payment is confirmed, and not at all if the dialog was closed first. `intelligo sync payment-poll` brings it.
- **A job that finished is not run again for what it returned.** A handler's outcome that the database could not store (a NUL byte in a returned string or in an error's message) failed every write, left the row `running`, and the job was claimed again thirty minutes later and its handler run a second time. The outcome is now written without the value when the value is what fails, and a NUL byte is taken out of the recorded error.
- **`retryJob` answers `false` when it loses its dedupe key to a job queued at the same moment,** as it does when one is already waiting. It threw the database's unique-constraint error, which also stopped `retryFailedJobs` part-way through.
- **The route `intelligo add jobs` writes type-checks.** It compared the drain's list of unhandled kinds with a number, which `tsc` rejects, so an app failed its type-check until the line was edited by hand, and the warning for jobs left unfinished never fired for an unhandled kind. An app that has the route keeps its own: change `result.unhandled > 0` to `result.unhandled.length > 0` in `app/api/cron/jobs/route.ts`.

### Changed

- **An admin acting as a user cannot unlink a sign-in method.** `/unlink-account` joins the requests kept for the account's owner, beside changing the password, the email and two-step sign-in: a support session does not change how the user signs in.
- **`intelligo create` suggests the chat page.** The page picker starts with chat ticked beside the shell, sign-in, sign-up and the dashboard. `--items` and `--all` are unchanged, and a run with neither still installs no pages.

## [1.3.0] — 2026-12-04

- **Upgrade:** recommended — a charged chat turn could lose its question, cached input was priced as fresh, and a failed signup bootstrap was never run again
- **Breaking:** the chat and upload routes take a write only from the app's own origin or one in `cors.origins`, the server refuses a new password that does not meet the password rule, and the changes of `1.3.0-next.1` and `1.3.0-next.2` apply (steps under Upgrading)
- **Migrations:** `0010_deployment_spend`, `0011_list_indexes`, `0012_maintenance_runs`, `0013_jobs_dedupe`, `0014_execution_progress`, `0015_cache_token_counts`, `0016_message_origin`, `0017_run_payer`, `0018_message_stop_reason`, `0019_two_factor`

### Added

- **A product adds its own Better-Auth plugins without replacing the instance.** `configureAuth({ plugins, tables, session, user: { additionalFields }, hooks })` from `@intelligo-dev/auth`, called from the composition root, adds a product's plugins and the tables behind their models, lays its session settings over the framework's, and adds user fields and request hooks. It returns the same instance with the product's plugins in its types. The framework's plugins, database hooks and the `deletedAt` field stay: a plugin that takes one of their ids is refused, and so is a call made after the instance has served in production. `createIntelligoAuthClient({ plugins })` in `@intelligo-dev/auth/client` is the client half. The auth guide has the section.
- **A notification is shown in the reader's language.** The quota, trial, payment and team notifications are stored with English text, and that text was what every reader saw. The `notifications` item now writes each from its messages by type (`types.<type>.title` and `types.<type>.message`, filled from what the notification recorded, with amounts in the reader's locale) and keeps the stored text for a type the messages do not name and for a row that lacks what the message needs. English reads as before. A product's own notification type is translated by adding its two keys. New file `lib/notification-text.ts`; new message keys under `types`.
- **A signup's bootstrap can be retried.** What a new workspace starts with ran once in the background, and a failure was logged and never run again: a billing outage during a signup left that workspace without its trial. `setWorkspaceCreatedDelivery(deliver)` in `@intelligo-dev/auth` hands the created workspace to a queue of the product's own, whose worker calls `runWorkspaceCreated(payload)`; a handler that fails is run again by the queue. Nothing changes for an app that binds no delivery, and if the queue cannot take the job the handler runs once as before. `drain(handlers, { kinds })` in `@intelligo-dev/jobs` claims only the kinds named, which is how the first attempt still runs at signup. The background jobs guide has the two bindings.
- **Each workspace can have its own answer to who a share link opens for, and its owner sees what it has shared.** `setConversationSharingResolver((workspaceId) => mode)` in `@intelligo-dev/core/conversations` lets a product read the mode from a workspace's own setting; without it every workspace follows `setConversationSharing` as before, and a resolver that throws is read as `off`. `conversationSharingFor(workspaceId)` is the reader, which the `chat` item's share dialog now uses. The `workspace-settings` item shows an owner the conversations the workspace has shared, with who shared each, and a button that takes a link back (`listSharedConversations`, `unshareConversation`; new file `components/workspace/shared-conversations.tsx`, new action `revokeSharedConversation`, new message keys under `shared`). A workspace that has shared nothing shows no card.
- **Two-step sign-in.** A person sets an authenticator app up on the security page, with their password, the key for the app, backup codes and a first code to prove the app has the key; from then on sign-in asks for a code after the password, and the `auth-login` form asks in place (new file `components/auth/two-factor-step.tsx`, new `twoFactor` message keys). A backup code signs in once. Turning it off takes the password. Sign-in is unchanged for an account without it. Better-Auth's `twoFactor` plugin is one of the framework's, migration `0019_two_factor` adds its table and `users.two_factor_enabled`, and `authClient` carries `twoFactor`. `PLATFORM_ADMIN_REQUIRE_2FA=true` refuses the console to a platform admin without it. `totpCode(secretOrUri)` in `@intelligo-dev/auth/testing` gives the code an app would, for a test that signs in through the second step.
- **A page for the account's own security.** The new `security-settings` item installs `/settings/security`: a person changes their password, which signs the account out everywhere else, and sees the sessions the account is signed in from, each with the browser, the system, the address and when it was last active, and ends one or all the others. `createAccountSecurityService()` in `@intelligo-dev/auth` is the service behind the list (`listSessions`, `revokeSession`, `revokeOtherSessions`); a session's token never leaves it, and an id is looked up among the caller's own. `settings-shell` gains the tab, with the message key `tabs.security`.
- **The runner for a model call outside chat is in the executions package.** `runWithExecution` and `streamWithExecution` wrap any model call in an execution, on any runtime, and were exported only from `@intelligo-dev/mastra`. They are now `@intelligo-dev/executions/runner`, with `readUsage`, `readModel` and `ExecutionRefusedError`; `@intelligo-dev/mastra` exports the same functions under the same names and nothing there is deprecated. The executions and jobs READMEs state the retry rule: one request id per attempt, and `request_id_taken` means an earlier attempt exists.
- **A turn names the execution it is billed as, and says when the model was shown less than the reader sees.** `turn.executionId` and `turn.requestId` are set once a turn is admitted (undefined in `resolveAgent` and `prepareMessages`; set in tools, `streamTurn`, `persist` and the events after), so a trace or a product's own record can be joined to the charge. When the transport's default window keeps earlier messages from the model, the stream carries a transient `data-chat-compaction` part, and the registry's chat page shows a line under the thread (`chat.thread.windowed`, in English and Mongolian). Nothing is written when `prepareMessages` or `windowing: false` decides what the model is shown.
- **A product can refuse a turn in its own words.** Anything thrown from `resolveAgent` or `prepareMessages` was a 500 with the generic copy, so "fill in your profile first" could not be said. Throwing `ChatTurnRefusal({ reasonCode, message, status? })` from either answers 422 `REFUSED` (or 400 or 403) with that message and `reasonCode`, fires `onTurn.refuse` rather than `onTurn.fail`, and starts no run; tokens `prepareMessages` already reported with `turn.addUsage` are still charged. `REFUSED` joins `CHAT_ERROR_CODES` and `CHAT_ERROR_STATUS`: a client with an exhaustive switch over `ChatErrorCode` adds the case. The registry's chat page shows the message in its error strip.
- **Memories have a service, as facts do.** The `user_memories` table was exported, erased and counted, and nothing wrote, listed or deleted a row but a product's own SQL, without an audit row. `recordMemory`, `listMemories` and `deleteMemory` in `@intelligo-dev/core/identity` do, scoped to the user and the workspace, with each write in `user_memory_audit` by id and kind and never by its text; another person's memory answers `not_found`. `getProfileSnapshot(actor)` reads what `saveProfileSnapshot` stored. The `privacy-settings` item lists a person's memories under their facts and deletes one after asking, with the new `memoryList.*` and `page.memories.*` message keys in English and Mongolian.
- **`intelligo add` and `intelligo remove` can say what they would do first.** `add <feature> --dry-run` lists the files it would write, leave alone or replace (with `--force`) and the cron it would schedule; `remove <item> --dry-run` lists the files it would delete, the ones it would back up first and the seams it would keep. Neither writes a file, a backup or the manifest, and the exit code is the real run's. `intelligo migrate --json` answers an apply as one object (`action` `apply`, `noop` or `refuse`, with `applied`, `adopted`, `chainLength`, `exitCode` and a refusal's `reason`), as `migrate --check --json` already did for a check.
- **Email can go through a provider of the app's own.** The provider was chosen from `RESEND_API_KEY` or `LOOPS_API_KEY` and nothing else could be used without replacing the senders. `setEmailProvider(provider)` from `@intelligo-dev/core/email` binds anything with a `send` (SES, Postmark, an SMTP relay) from the composition root, with `EMAIL_PROVIDER=custom` in the environment: the variable is what holds sign-ups for email verification, and production starts with it and no provider key. Startup refuses `EMAIL_PROVIDER=custom` with nothing bound and warns about a binding without the variable. Nothing changes for an app that sets neither.
- **A workspace's own security history is in the audit trail.** The trail recorded what the platform's admins did and nothing of what a workspace's own people did to its membership. The team and workspace services of `@intelligo-dev/auth` now say each change to a port once it is made (`member.invited`, `invitation.cancelled`, `member.joined`, `member.removed`, `member.role_changed`, `member.left`, `workspace.ownership_transferred`, `workspace.updated`, `workspace.deleted`; `SECURITY_EVENT`), and `recordSecurityEvent` from `@intelligo-dev/audit` writes it as a row of that workspace: ids and roles, no email address, and the admin's id when a platform admin was acting as the user. A failed write never fails the change. A new app binds them (app-scaffold template 1.31.0); an existing one adds `setSecurityEventHandler(recordSecurityEvent)` to its composition root, and nothing is recorded until it does. `emitSecurityEvent` is exported for a product's own services. What the payment provider changed is there too, with no binding needed: `billing.subscription.started`, `billing.subscription.changed` (a new plan or status, with the previous ones; a renewal alone is not recorded), `billing.subscription.ended`, `billing.payment.failed` and `billing.local_payment.granted`.
- **The wait for a workspace's billing lock can be bounded.** Every admission, hold extension, settlement and credit adjustment of a workspace takes one lock, and waited for it without limit: a transaction that stalled while holding it left each later request for that workspace waiting on a pooled connection. `setWorkspaceLockTimeout(ms)` from `@intelligo-dev/billing`, called once from the composition root, bounds the wait. Admission and extension then refuse with the new `QuotaRefusalCode` `workspace_busy` and a `retryAt`, having decided nothing, and the chat transport answers 429 `RATE_LIMITED` with `reasonCode: "workspace_busy"`, a `Retry-After` header and the new message key `workspaceBusy`; settlement waits again, three times in all. Off unless set: without it nothing changes. A product that supplies its own `ChatMessages` translator adds the `workspaceBusy` key, and one with an exhaustive switch over `QuotaRefusalCode` adds the case.
- **A job can be asked for from several places and run once, and a failed one retried.** `enqueue({ dedupeKey })` adds nothing while a job of the same kind waits or runs under that key, and returns that job's id; the key is free again once it has finished. `retryJob(id)` puts a failed job back in the queue with its attempts returned, `retryFailedJobs({ kind })` does it for a kind or for all, and the admin console's operations page has a Retry button on each failed job, recorded as `admin.job.retried`. Migration `0013_jobs_dedupe` adds the nullable `jobs.dedupe_key` column and a unique index over the jobs still waiting or running.
- **Facts have a safe way into a system prompt.** A fact's value is text a model wrote down from what a user said, and the documented way to use it was to pass each one through `sanitizeForSystemPrompt` by hand. `renderFactsForPrompt(facts, { maxChars?, categories?, minConfidence? })`, new in `@intelligo-dev/core/identity`, writes one line per fact in `listFacts` order up to a character budget, sanitises each value, keeps it to one line, and leaves out a line that would make the whole read as an instruction. A property test holds that what it returns never trips `detectPromptInjection`.
- **A scheduler that stopped is reported.** A cron that no longer calls the maintenance route fails nothing: stale executions keep their holds, trials do not expire, and no request errors. The maintenance template (1.8.0) ends by recording its run (`recordMaintenanceRun`, new in `@intelligo-dev/admin`, into the new `maintenance_runs` table, migration `0012_maintenance_runs`), and a built-in `maintenance` health check reads it: `down` once three expected runs are missed, `degraded` when the last run finished with errors, `unconfigured` until a route has recorded one. It expects a run every five minutes; `setMaintenanceCadence(everyMs)` says otherwise. An existing route takes the step by hand.
- **Expired sessions and verification tokens are pruned.** Better-Auth removes an expired session when someone presents it and a verification token when it is used; one nobody comes back with stayed for ever, a row per sign-in and per email sent on the two tables every request reads. `pruneExpiredAuthRows({ expiredForMs? })`, new in `@intelligo-dev/auth`, deletes those that expired more than a week ago and returns the counts; nothing still valid is touched, and invitations are left alone. The maintenance template (1.7.0) calls it. An existing route takes the step by hand.
- **`intelligo doctor` says when the installed framework is not one framework.** The packages are released together and import each other's internals. After a partial upgrade an app could run `@intelligo-dev/billing` from one release against `@intelligo-dev/core` from another, or hold two copies of core, where what the composition root registers in one the other reads as empty; neither fails with an error that says so. The new `versions` check errors on packages at different versions, naming each, and on more than one copy of core, naming the packages that load the other one. It reads npm's and pnpm's layouts, and says nothing of an app whose packages agree.
- **A health endpoint for probes, and the checks behind it for monitors.** A new app has `GET /api/health`, open to anyone, which answers `ok`, or `unavailable` with 503 when the database does not answer within two seconds, and nothing else; and `GET /api/health/detail`, behind the cron secret, which returns every integration check as JSON and 503 when any is down (app-scaffold 1.30.0). The second reads `runIntegrationProbes()`, new in `@intelligo-dev/admin`: the checks `getIntegrationHealth` runs, without its platform-admin gate, for a caller that brings its own.
- **The health check says when the database keeps time off UTC.** The schema's timestamps carry no zone, so on a database whose time zone is not UTC a fresh execution looks stale and a pending local payment is never settled, with no error anywhere; `intelligo doctor` warned, and only when someone ran it against production. The database check now reads the time zone in its one round trip and reports `down`, naming the zone and the `ALTER DATABASE` that fixes it, on the admin console's health page and at `/api/health/detail`.
- **A job or a notification can be written inside a product's own transaction.** `enqueue(input, { tx })` in `@intelligo-dev/jobs` and `createNotification(params, { tx })` in `@intelligo-dev/core/notifications` take the transaction `db.transaction` hands its callback, so a product's row and the job or notification that goes with it are kept or undone together, where they were two commits with a failure window between. `@intelligo-dev/core/db` exports the types: `Db`, `DbTransaction` and `DbExecutor`, which is either.
- **A drain can run jobs side by side, empty the queue, and tell a handler its time is up.** `drain` in `@intelligo-dev/jobs` takes three more options: `concurrency`, how many jobs run at once, each still claimed alone as its worker becomes free; `untilEmpty`, which keeps claiming past `limit` until nothing is due, bounded by `deadlineMs`; and `abandonedAfterMs`, how long a `running` job is left to its worker, thirty minutes as before. A handler's new second argument is an `AbortSignal` that aborts at that point, from which another worker may claim the job. The options are the exported `DrainOptions`.
- **A deployment-wide spend cap.** A workspace's allowance bounds what one customer spends; nothing bounded the deployment, so a free tier or a launch day had no ceiling on the provider bill.
  - `registerSpendCap({ dailyUsd, totalUsd })` in `@intelligo-dev/billing`, called once from the composition root, turns it on. Admission holds each run's worst-case provider cost against the cap under one deployment-wide lock, after the workspace's own, and refuses the run that would cross it as `spend_cap_reached`. Settlement records what the run cost in the new `deployment_spend_daily` table, in the charge's own transaction. Without a registered cap nothing is locked, refused or recorded; a reservation still carries its provider estimate.
  - A stepwise run's extended steps count too: `extendReservation` holds each step against the cap and refuses the one that would cross it. A run whose own worst case is larger than the cap is refused on an empty day too: that refusal names no `retryAt`, its reason says the run is larger than the cap, and the error log carries both amounts, since no wait admits it.
  - A daily cap's refusal carries `retryAt`, the next UTC midnight, on `QuotaAdmission`, `HoldExtensionResult`, `EntitlementDecision`, `ExecutionRun` and `HoldExtension`. The chat transport answers 503 with `Retry-After`, and the `chat` item's credit banner says when the cap resets. `executionRefusalResponse` in `@intelligo-dev/next/route` answers the same way for any other route: 503 `SPEND_CAP_REACHED`, never the 402 that asks a caller to pay, with `Retry-After` and `retryAfterSeconds` when the run it is given carries `retryAt`.
  - `getSpendSummary()` returns the caps, today's and the total spend, what is held and the last days, as aggregates with no workspace, user or model in them.
  - `estimateWorstCaseCost(modelId, workload)` in `@intelligo-dev/executions/pricing` is the worst case before the margin, in USD. A fixed-price run names what it costs the provider with `executions.begin({ price, providerCost })`; that amount is held against the cap and recorded as the run's provider cost in place of its tokens'. It is US dollars, a whole number of micros, zero or more; `begin`, `reserveQuota` and `recordFixedCharge` refuse anything else before the run is held or recorded, so a cost written in the deployment's currency, as the price beside it is, cannot be recorded as that many dollars.
- **A reader sent to sign in or to onboarding comes back to the page they asked for.** The `(app)` layout redirected to `/login` and `/onboarding` without it, and the wizard always ended at the seam's `ctaHref`.
  - `@intelligo-dev/auth/edge` gains `recordRequestedPath(request)`, `requestedPath(headers, locales)`, `safeReturnPath(value)` and `withNext(href, path)`. The scaffold's `proxy.ts` records the path of every request in a header it always overwrites, so a client cannot supply it.
  - The `app-shell` layout redirects with that path as `?next=`, and the `onboarding` page ends the wizard there (`OnboardingWizard`'s new `completeHref`). Every value passes `safeReturnPath`: a path on this site, or nothing.
  - An app whose `proxy.ts` predates this records no path, and its redirects are as before.
  - app-scaffold template 1.29.0.
- **Brand seams for the sidebar and the sign-in pages.**
  - `app-shell` ships `lib/brand-config.tsx`. With a `logo` or a `name` the product leads the sidebar, linking to `homeHref`, and the workspace switcher moves to the footer: for everyone, or with `workspaceSwitcher: "multiple"` only for someone in more than one workspace. Empty, as shipped, the sidebar is as before.
  - `auth-login` ships `lib/auth-config.tsx`, read by every auth page: `logo` and `name` put the mark over the title, `frame: "plain"` drops the card for one narrow column with taller fields, and `labels: "inside"` shows each label as its field's placeholder while keeping it for screen readers.
  - Password fields have a button that shows what was typed (`components/auth/password-input.tsx`).
- **The dashboard renders the product's own panels.** `dashboard` ships `lib/dashboard-panels.tsx`, a server-side seam: each panel is a server component given the workspace and the user, rendered under the composer in its own Suspense boundary.
- **A product adds its own data to the privacy export.** `privacy-settings` ships `lib/privacy-export.ts`: what `exportProductData(actor)` returns arrives in the downloaded file under `product`. It returns null as shipped.
- **An invitation names who sent it and what the member will be.** `getUserInvitations` adds `inviterName`, the inviter's email and the invitation's `productFields` from its own row. The `invitation-accept` page shows the name, and in place of the membership role a label the product's messages give for a field, under `productFields.<field>.<value>` in the item's namespace.
- **`setWorkspaceCeiling(n)` and `setPersonalWorkspaceName(fn)` in `@intelligo-dev/auth`**, both set from the composition root. The first replaces the organization plugin's fixed limit of five workspaces a person; the second names the workspace made at signup in place of "<name>'s Workspace".
- **An app can own an installed registry file.** A path listed under `registry.owned` in `intelligo.manifest.json`, with the reason, is kept by `intelligo sync` and passes `sync --check`, as a copied shadcn component does. When a release changes the registry's version of the file, the check reports it as `owned-changed` without failing. The app's stylesheet can be listed the same way: a sync then keeps it and names any token the registry's stylesheet declares that it lacks. `intelligo remove` leaves an owned file in place, an entry that names nothing an installed item ships is reported as `owned-unmatched`, and a failing check's hint for an edited file names `registry.owned` beside the seam.
- **`intelligo doctor` warns when the database keeps time off UTC.** The schema's timestamps carry no zone: the database stamps a row with its session's local time and the app compares it in UTC, so off UTC a pending local payment is never settled and a fresh row reads as old.
- **The scaffold's `instrumentation.ts` logs every server error Next.js catches** (`onRequestError`), with the route and never the request's headers. The route-error boundaries report only what reaches the browser.
- **An app can try a content security policy before enforcing one.** `contentSecurityPolicy(options)` in the new `@intelligo-dev/next/csp` writes a policy for scripts, styles, images, frames and form targets as a `Content-Security-Policy-Report-Only` header, in the `{ key, value }` shape `headers()` takes: the browser reports what it would block and blocks nothing. It allows the app itself, inline styles, `data:` and `blob:` images, and Stripe's checkout and portal as form targets; an app adds its own hosts (`script`, `connect`, `img`, `frame`, `formAction`), a per-request `nonce` (scripts then run by nonce, not inline), a `reportUri` and `development`. A source that is not a scheme or a host throws. Nothing sends it by default. The security docs have a page on it, with the hosts to add and what to check before enforcing.
- **A new app sends three more response headers** (app-scaffold template 1.33.0). Its `Content-Security-Policy` adds `object-src 'none'` and `base-uri 'self'` to `frame-ancestors 'none'`; `Permissions-Policy` switches off the camera, geolocation, payment and USB and keeps the microphone for the page itself, which voice input uses; `Cross-Origin-Opener-Policy` is `same-origin-allow-popups`. Scripts, styles, frames and form targets stay the app's to declare. An existing app adds the lines to `headers()` in `next.config.mjs`, with any browser feature its own pages use.
- **A product can write the framework's emails in its own language.** The welcome, verification, password-reset, invitation and billing emails were English in the package, with no seam short of replacing the provider. `setEmailCopy(resolver)` in `@intelligo-dev/core/email`, bound from the composition root, is asked before each one goes out with its key, its variables, the recipient and the language the recipient chose (`locale`, from `users.preferred_language`, or what a caller of `sendEmail` named; null for an address with no account), and may answer with the subject, the body (a React Email element, or HTML) or both. An email it does not answer for is sent as written, and a resolver that throws is logged and the English email sent, so a broken translation never loses a password reset.
- **`intelligo add jobs` writes the queue's drain route.** `app/api/cron/jobs/route.ts`, behind `withCronSecret`, drains with a deadline inside its own time limit and logs a run that left jobs unfinished; `lib/job-handlers.ts` is the empty map of handlers it reads, yours to fill in. Both are recorded in the manifest, and the drain is scheduled every minute in `vercel.json` when the app has none. jobs template 1.0.0.
- **`intelligo upgrade` prints the plan for a version step.** With no flag it was an error; it now reads the app and lists, in the order an upgrade is done, what is left: the installed packages against the CLI's version, the migrations a deploy would run without (`DATABASE_URL`; `--offline` skips it), the installed pages a sync would bring up and the ones that need a decision first, the scaffold files whose template changed, and the deprecated API still in use. Each step says what to run. It changes nothing and exits 0; `--json` gives the same plan as data. `upgrade --check`, `--diff` and `--accept` are as they were.
- **An operator can see what the composition root bound.** `describeComposition()` in `@intelligo-dev/core/registry` lists every registry of the process by key, with whether it holds anything and how many entries, and no values. The admin console's health page shows it as a `composition` row (`runIntegrationProbes` and `getIntegrationHealth` return it): what is bound with its count, and what nothing was bound to, so plans or model prices that read empty in a process point at a composition root that did not run there.
- **`errorResponse(error)` in `@intelligo-dev/next/route`** ends a Route Handler's `catch`: a typed error of the framework's becomes its status and `{ error: code }` (`not_found` 404, `forbidden` 403, `invalid_input` 400, a conflict 409, `rate_limited` 429), and anything else is logged whole and answered as a 500 with `internal_error`. An error's own message never reaches the response. Typed errors are told by name and code, so a package loaded twice does not hide one.
- **`intelligo doctor` names the deprecated API an app still uses.** It reads the app's own source against the register the framework's sources are held to, and warns once per entry in use with its code, what replaces it, the major that removes it and the files: a deprecated export imported from its module, or a deprecated field written where its type is named. Pages the registry installed and the app has not taken over are left out. A warning, so the exit code is unchanged.
- **`intelligo doctor --actions` checks that every server action and route handler of the app reaches a guard.** The check the framework runs on its own pages, for the code a product writes: each exported async function of a `"use server"` module and each verb a `route.ts` exports must call `requireAuth`, `requireWorkspace` or `requireRole` (directly, through a helper of the same module, or through a `withAuth`, `withWorkspace`, `withRole` or `withCronSecret` wrapper), or be listed under `actions.public` in `intelligo.manifest.json` with why anyone may call it; `actions.guards` names a guard of the app's own. One that reaches none is an error and the command exits 1. It reads syntax with the app's own TypeScript, and says what it proves: that a guard is called, not that the queries after it are scoped.
- **An app can run the tenant-isolation check on its own actions.** `@intelligo-dev/auth/testing` is what the framework's own isolation suite is built from: `createTestWorkspace(prefix)` makes two users through Better-Auth and a workspace the second joined by invitation, `asActor(actor, fn)` runs a call as one of them, `leaks(outcome, victim, args)` lists what of another workspace's is in an answer, and `fingerprintRows(workspace)` hashes every row reachable from a workspace in every table that names one, the app's own included. `@intelligo-dev/core/testing` names the database they may write to (`useTestDatabase`, `testClient`, `closeTestClient`): `TEST_DATABASE_URL`, or `DATABASE_URL` under a test runner, and never in production. Both are subpaths for tests, outside the packages' indexes. The reference app's suites run on them, and the testing guide shows one.
- **`intelligo create` writes the new app's `.env.local`.** An app outside any workspace starts with its `.env.example` copied to `.env.local` and a `BETTER_AUTH_SECRET` generated for it, so the one value nobody should invent by hand is strong and `DATABASE_URL` is all that is left to set; the next steps say so. The file is readable by its owner alone, is not recorded in the manifest, and is never written over one that exists. An app created inside a pnpm workspace gets none, as it reads the workspace root's.
- **The docs have an "Upgrading" guide**, generated from the newest release's notes in `docs/migrations`, with the earlier releases' notes linked.
- **The docs have a "Background jobs" guide**: enqueue, with your own write or once per key, the handlers, the drain route, recurring work, a handler that calls a model, and what to do with a failed job. The jobs README's drain route uses `withCronSecret`.
- **The docs have an "Errors and logging" guide**: a log line and its redaction, one request's lines read together, `actionFailure` in a Server Action, `onRequestError`, `setLogSink`, and finding the run a support ticket quotes.
- **The console opens one run.** A workspace's support page lists its executions paged, with tokens and charge, and a row opens beside the list: who paid, tokens in and out and read from cache, what was held and charged, the provider's cost, why it was refused or failed, how long it took, its conversation, and its execution and request ids. The list's search takes either id, as a refusal, a log line or a trace quotes it, and an unsettled execution on the operations page links straight to its run. `getExecutionDetail(ref, { workspaceId? })` in `@intelligo-dev/admin` is the read behind it: the execution row by either id, with the ledger row its settlement wrote. `listWorkspaceExecutions` takes an `offset`, and `countWorkspaceExecutions` counts for paging. The `admin-console` item's `ExecutionTable` is replaced by `ExecutionList`, and its workspace page reads `searchParams`.
- **A run can be paid for by the platform.** `executions.begin({ billTo: "platform" })` (and `billTo` on `runWithExecution` and `streamWithExecution`) is for work the deployment gives away, such as a welcome message or a nightly digest: it is admitted whatever the workspace has left, holds and debits nothing of the workspace's allowance, top-up or trial, and leaves its period counters as they were. The run is still the workspace's (`workspaceId` stays required) and is recorded with a charge of zero and its real provider cost, which a registered spend cap holds, counts and can refuse (`spend_cap_reached`); a model with no registered price is refused as before. The payer travels through the ports (`ExecutionPayer`; `billTo` on the entitlement, hold-extension and settlement requests), so `reserveQuota`, `extendReservation`, `recordTokenUsage` and `recordFixedCharge` take it too, and `reconcile()` reads it from the row. The console's usage ledger marks such a record and expects it to have charged nothing (`UsageRecordRow.billTo`). The default, and every existing call, bills the workspace. The chat transport does not set it. Migration `0017_run_payer` adds nullable `bill_to` to `usage_records` and `executions`.
- **A reply that was cut short still says so when the conversation reopens.** The line under a reply the transport ended early was in the stream alone, so a reloaded conversation showed half an answer as a whole one, and a reply the reader stopped was never marked at all. The default persistence now stores how a reply ended (`messages.stop_reason`, `messages.stop_code`; `upsertMessages` takes both, and storing a message again without them clears them), `toUIMessages` puts it back as the message's metadata, and `ChatMessageMetadata.stopReason` gains `"aborted"` for a reply the reader stopped or left. The `chat` item's note reads `message.stopped.interrupted` for it. Migration `0018_message_stop_reason` adds the two nullable columns. An app with its own `persist` stores what it chooses, as before.
- **An unsaved edit in the canvas is not dropped without asking.** Closing the canvas or opening another document while the one on screen holds an edit that was never saved asks first: save, discard, or keep editing. Leaving the page asks too, in the browser's own words. A document a tool starts streaming meanwhile stays a card in the thread, to open when the reader is done. The `chat` item gains `components/chat/canvas-guard.tsx` (`useCanvasGuard`); `ChatCanvas` takes `onDirtyChange` and `saveRef`. New `chat` keys under `canvas.unsaved`: `title`, `description`, `save`, `discard`, `keep`.
- **The `/` and `@` picker is worked from the keyboard.** Focus stays in the composer, so the menu never saw a key and only a pointer could choose from it. The arrows now move the highlight round the list, Enter and Tab take the highlighted entry (Enter no longer sends the message while the menu is open), Escape closes it, and an input method that is still composing keeps its keys. The textarea carries `aria-expanded`, `aria-controls` and `aria-activedescendant`. `useComposerMenu` returns `onKeyDown`, `activeValue`, `setActiveValue`, `onElements` and `textareaProps`; `ComposerMenu` takes `activeValue`, `onActiveChange` and `onElements`, and `visibleComposerOptions` is the list in the order shown.
- **A runtime that falls back to another model is billed for the one that answered.** An agent declares the registered models a `streamTurn` runtime may answer with as `fallbackModelIds`; admission holds for the dearest of those and the turn's own model, so the hold covers whichever answers. The runtime names the one that did by setting `turn.answeredBy`, and the turn is settled at that model's price and stored and reported under it (`onTurn.complete`, the reply's metadata, `messages.model_id`). A model the agent did not declare is ignored with a warning, since nothing was held for it. With neither set a turn is held and settled as before. The transport retries nothing itself.
- **`onTurn.step` reports each model call of a turn as it finishes**: its index, usage, finish reason, the names of the tools it called and how long it took, tool execution included. `onTurn.complete` adds `steps`, how many the turn finished. A hook that throws does not end the turn. A turn a `streamTurn` binding runs keeps its own steps and reports neither.
- **A vote on a reply says what produced it.** The default persistence stores each reply with the run that wrote it and the model it ran on (`messages.execution_id`, `messages.model_id`; `upsertMessages` takes both), and `onTurn.feedback` receives `agentId`, `modelId` and `executionId` read from the stored message, never from the client, so a thumbs-down can be counted per model and traced to its run. A reply stored before this release is reported with the conversation's model and no run. `recordChatFeedback` and the `chat` item's `voteMessage` action take an optional `reason`, kept with the vote (`votes.reason`, cut at 1,000 characters) and passed to the hook; the item's own page does not ask for one. `voteMessage` and `clearVote` in `@intelligo-dev/core/conversations` return that origin (`MessageOrigin`). Migration `0016_message_origin` adds the three nullable columns.
- **The lines of one request can be read together.** `withLogContext({ requestId }, fn)` in `@intelligo-dev/core/logger` puts its fields on every line `fn` and the work it starts write; a nested call adds to them, and a concurrent request keeps its own. The chat route's `POST` and `DELETE`, and every route under `withAuth`, `withWorkspace`, `withRole` or `withCronSecret`, run under the request's id: the `x-request-id` it arrived with when that is shaped like an id, a new one otherwise (`requestIdFrom(headers)`). A chat refusal's body carries it as `requestId`, for a reader to quote. This is the HTTP request's id, not a run's request id.
- **`setLogSink(fn)` sends every line the framework writes to a function of the app's as well**: an error tracker's breadcrumbs, a log service's client. The record is the line as written, redacted the same way, with its context; a sink that throws is ignored.
- **`LOG_FULL_IDS=1` writes the ids of runs, requests, jobs and conversations whole in production**, so a log line can be looked up against its row. Ids of people and workspaces, and email addresses, stay shortened. Off by default; app-scaffold template 1.32.0 lists it in `.env.example`.
- **`actionFailure(scope, error, message)` in `@intelligo-dev/next`** ends a Server Action's `catch` for an error the action has no copy for: it logs the error itself under `scope` and returns `{ success: false, error: message }`. A caller the auth guard refused is not logged.

### Changed

- **The Better-Auth instance is built on first use.** `auth` was built when `@intelligo-dev/auth` loaded; it is now built the first time it is used, which is what lets `configureAuth` add to it, and a build no longer needs the auth secret to collect route metadata. `auth` keeps its name, type and behaviour. Whether email verification is required is decided then too, from the email provider registered by that time. A test that rebuilds the instance under a different environment clears the `auth/instance` registry ref as well as the module cache.
- **The server holds the password rule.** The sign-up, reset and change forms asked for 8 to 128 characters with an upper-case letter, a lower-case one and a number, and a request that did not come from a form was held only to a length. The instance now refuses a new password that does not meet the rule on every path that sets one. `configureAuth({ passwordRule })` gives a product's own rule in its place; `passwordProblem` is the framework's.
- **What only an account's owner does is refused to an admin acting as them.** An impersonated session is answered 403 on changing the password or the email, deleting the account, and ending its sessions.
- **The workspace ceiling counts the workspaces a person owns.** The organization plugin's limit counted every workspace a person belonged to, so someone invited into five could not create their own.
- **A platform admin acting as a user is told so, can end it from the app, and cannot decide for the workspace.** The `app-shell` item shows a banner on every page while the session is an impersonated one, naming who is being acted as, with a button that ends the impersonation through `stopImpersonation` and so records its end; before, the only ways out were signing out or waiting for the session to expire, and the trail never held a `stopped` event. app-shell now depends on `@intelligo-dev/admin`, which a scaffolded app already has, and ships `actions/impersonation.ts` and `components/shell/impersonation-banner.tsx`. While impersonating, `removeMember`, `updateMemberRole`, `transferOwnership` and `deleteWorkspace` are refused as `forbidden` by the team and workspace services, as checkout and account deletion already were; inviting and cancelling an invitation stay open.
- **The chat route and the upload route take a write only from the app's own origin, or one the deployment listed.** A `POST` or `DELETE` whose `Origin` is neither the app's (`NEXT_PUBLIC_APP_URL`, or the origin the request was addressed to) nor in `cors.origins` is answered 401 before the session is read, with `reasonCode: "origin_not_allowed"` on `onTurn.refuse` and a warning in the log naming the origin. A request with no `Origin` is taken as before unless the browser marked it `Sec-Fetch-Site: cross-site`, so a server, a script or a native client that sends none is unaffected. `checkRequestOrigin(request, { appOrigin, allowed })` in `@intelligo-dev/core/request-context` is the check, for a product's own route handlers.
- **An HTML preview holds its page in a frame of its own, inside the sandboxed one.** `HtmlPreview` in the `document-viewer` item renders `previewDocument(content, title)`: an outer document whose policy lets no frame load from any address, around an inner sandboxed frame with the page under `PREVIEW_CSP` as before. Where a frame may go is decided by the document that holds it, so a page's script that sends its own frame elsewhere is now refused there; a page that keeps to itself renders as it did, at the same size. The item gains a second file, `lib/preview-document.ts`, which `intelligo sync document-viewer` installs. A browser spec (`tests/browser/preview-containment.spec.ts`) holds it in Chromium.
- **An image document is drawn only when it is its own data or comes from a host the app named.** `ImageView` and `DocumentView` in the `document-viewer` item take `imagePrefixes`, as `Markdown` does: an image whose content is a `data:image/…` or `blob:` URL is drawn, an `https` address is drawn under one of the prefixes, and any other address is shown as text. The chat canvas passes `chatConfig.imageHosts`; the `artifacts` item's `DocumentList` takes `imagePrefixes`, for its viewer and its cards, and is given none by its page. An app that saves generated images as addresses on its own storage names that host in `imageHosts` and passes it to `DocumentList`. `isLoadableImage(content, prefixes)` is the rule.
- **The shell and chat seams read their contract from a synced file.** `lib/shell-config.tsx` and `lib/chat-config.tsx` declared the interface their own values are written against, in files a sync never touches: a new field reached no app until someone merged it by hand, and the components that read one had to test for it with `in`. The interfaces are now `lib/seams/shell.ts` and `lib/seams/chat.ts`, installed files a sync keeps current, each with `defineShellConfig` / `defineChatConfig` for the seam to call; the seam holds the product's values and re-exports the types under their old names. The components read the seam held to the current contract, so a seam written before a field existed is a valid config with that field unset. An app that keeps its own seam file changes nothing, and can move to `export const chatConfig = defineChatConfig({ … })` when it likes.
- **The chat's canvas seam holds its kinds and nothing else.** `lib/chat-canvas-config.tsx` carried the types a kind is written against, the four kinds the framework ships and the lookup, in a file a sync never touches. The types (`components/chat/canvas/types.ts`), the shipped kinds (`kinds.tsx`: `DEFAULT_CANVAS_KINDS`) and the lookups (`resolve.ts`: `resolveCanvasKind`, `fileNameOf`, `extensionOf`, `languageOf`) are now installed files a sync keeps current, and the seam keeps `CANVAS_KINDS`. An app that keeps its own seam file changes nothing: it still compiles, and the canvas reads its kinds. A kind of the app's own imports `CanvasContentProps` from `@/components/chat/canvas/types` once the app takes the new seam.
- **The chat's renderer seam holds its two maps and nothing else.** `lib/chat-renderers.tsx` was six hundred lines: the maps a product fills in, the types their entries are written against, four cards and the code that reads the maps, all in a file `intelligo sync` never touches, so a fix to a card or a new prop reached no app that had one entry of its own. The types (`components/chat/renderers/types.ts`), the cards (`cards.tsx`: `DefaultToolCard`, `ArtifactLinkCard`, `FileDiffCard`, `ImageGenerationCard`, `parseUnifiedDiff`, `toolLabel`) and the lookups (`resolve.ts`: `resolveToolRenderer`, `hasToolRenderer`, `hasToolCard`, `getToolRenderer`, `getDataRenderer`) are now installed files a sync keeps current, and the seam keeps `TOOL_RENDERERS` and `DATA_RENDERERS`. An app that keeps its own seam file changes nothing: it still compiles, and the chat reads its maps. A card of the app's own imports `ToolRendererProps` from `@/components/chat/renderers/types` once the app takes the new seam.
- **The canvas editors and the composer menu pass React's hook rules.** The code and text editors read what they are created with from a ref, and the composer menu's empty command list is one list, so no effect or memo in the `chat` item reads a value it does not declare. Behaviour is unchanged. The repository now lints the registry's source and the admin views with `react-hooks/rules-of-hooks` and `exhaustive-deps` as errors, and package source with `no-floating-promises` and `no-misused-promises`.
- **The auth forms are built against `@hookform/resolvers` 7**, up from 5. `intelligo sync` raises an app on an older major to `^7.0.2` with the items, so a form of the app's own that uses the package moves with it.
- **`StreamingResponse` renders the sources before the actions**, at the reply's edge. Actions a caller hides until hover left the sources floating mid-row.
- **The chat column is the composer's width and centred on it.** The message list's text was 32px narrower than the composer and 20px off its centre.
- **Sidebar section labels are sentence case**, in place of tracked capitals, and the workspace switcher shows names without the generated slug.
- **The maintenance route template uses `withCronSecret`** in place of its own copy of the bearer check. maintenance template 1.5.0.

### Fixed

- **An invitation opened before the address is verified says so.** Someone who signed up and followed an invitation's link before their verification link met the error page: the organization plugin shows an invitation only to the verified owner of the address, and its refusal was taken for the provider failing. The team service answers it as `email_not_verified` (new in `TeamServiceErrorCode`), and the `invitation-accept` item shows "Verify your email first" in place of the invitation. New `invitation-accept` keys: `unverified.title`, `unverified.description`.
- **A run settled after the fact is priced at the cache rates it earned.** A run's cache counts went to settlement and were kept nowhere, so a run finished by `reconcile` (its process died between the claim and the charge, or it was abandoned after reporting progress) was charged its whole input at the full input rate. `executions` and `usage_records` now keep `cache_read_tokens` and `cache_write_tokens` (migration `0015_cache_token_counts`, nullable columns), `reconcile` settles with them, and the admin's `getUsageByModel` rows carry `cacheReadTokens`, so how well caching works for a model can be read from the ledger. Rows written before the columns existed hold null.
- **A long run that still reports its steps is not taken for a dead one.** The maintenance sweep reconciled every `running` execution that had started more than its threshold ago, so an agent run longer than the threshold was settled at what it had spent so far while it was still going. `run.progress()` and each extended hold now stamp `executions.last_progress_at` (migration `0014_execution_progress`, a nullable column), and `findStaleExecutions` and `reconcile`'s `abandonRunningAfterMs` count from it. A run that never reports is counted from its start, as before.
- **A member the guard refused is not logged as a fault, and a usage summary that fails is logged.** The `team-settings`, `workspace-settings`, `profile-settings`, `onboarding` and `invitation-accept` items' actions logged a signed-out or under-privileged caller at `error`, beside real failures; the `usage` item's period summary answered its generic message and logged nothing. An idle database connection's failure goes through the logger, in place of `console.error`.
- **The empty artifacts page's heading follows its title.** The `artifacts` item's empty states were an `h3` directly under the page's `h1`; they are an `h2`, so a screen reader's outline has no missing level.
- **A dialog's close button is named in the page's language.** The `dialog` and `sheet` primitives named their close button "Close" whatever the locale. `DialogContent`, `DialogFooter` and `SheetContent` take an optional `closeLabel` (the default is unchanged), and every item that opens one passes it from its own messages. New keys: `dialogClose` in `artifacts`, `chat`, `workspace-settings`, `profile-settings` and `feature-gating`; `close` in `chat-panel`.
- **Removing a member and deleting a remembered fact ask first, and can be backed out of.** The `team-settings` item's remove dialog had one button and no Cancel, and stayed on screen after the member was gone; it is an alert dialog with a Cancel that closes once the removal succeeds and stays open, with the reason, when it is refused. The `privacy-settings` item deleted a fact on one click of a small icon, which cannot be undone; it shows the fact and asks. New keys: `team-settings` `memberList.removeDialog.cancel`, `privacy-settings` `factList.deleteDialog.*`; `privacy-settings` now depends on the `alert-dialog` item.
- **A form's refusal is announced, and its field keeps the focus while it saves.** In the invite, profile and workspace forms the action's error was a plain paragraph, which a screen reader does not read out when it appears, and nothing tied it to a field; and each field was disabled while the action ran, which drops the focus of whoever sent the form from the keyboard. The error is now an alert the fields point to (`aria-describedby`, `aria-invalid`), and a field is read-only while its form saves.
- **Every absolute link is built from one reading of the app's URL.** With `NEXT_PUBLIC_APP_URL` unset, auth's base URL and its emails fell back to `http://localhost:4000` while billing's emails and the quota notifications fell back to `http://localhost:3000`, and a configured URL with a trailing slash gave links with two. `appUrl(path?)`, new in `@intelligo-dev/core/env`, is the one reader: the configured origin without its trailing slash, or `http://localhost:3000`. `validateEnv` also warns about a `DATABASE_POOL_MAX` the pool would ignore and refuses an `INTELLIGO_DB_DRIVER` the client would throw on at its first query.
- **A streaming reply redraws the thread twenty times a second, not once per chunk.** The `chat` item's thread passes `experimental_throttle` to `useChat`; a reply arrives in more chunks a second than a screen draws frames, and each one rendered every message again.
- **A turn on a long conversation reads back only what the model will be shown.** Every turn read each earlier message of the conversation from the store, then dropped all but the window's forty before the model saw them. The route now reads the most recent `windowing.maxMessages`. An application with `prepareMessages`, or with `windowing: false`, is handed the whole conversation as before.
- **A turn's rate limit and its settlement read the plan's name from one row.** The chat and upload routes' default rate limit, and every settled charge, called `getWorkspaceBilling` for the plan's slug alone: the subscription, the credit balance and, for a workspace on the free plan, the free plan's row. `getWorkspacePlanSlug(workspaceId)`, new in `@intelligo-dev/billing`, answers the same from the subscription's row.
- **The app shell lists the user's workspaces once and reads the session once less.** Every render of the `app-shell` layout listed the workspaces twice, for the workspace check and for the switcher, and the check read the session the layout had just read. `ensureUserWorkspace` takes `organizations` and `activeOrganizationId` from a caller that already holds them, and the layout passes both.
- **The chat page prices its model picker from one read.** `getChatQuotaStates` ran a full estimate per offered model: four reads of the workspace's balances and one of the deployment's spend for each. `estimateQuotaForModels(workspaceId, modelIds)`, new in `@intelligo-dev/billing`, reads them once and decides each model from that; a model with no registered price is refused in its own entry. The `chat` item's page also hands both quota reads the workspace it already resolved (`lib/chat-quota.ts` takes it as a second argument), and the shell's workspace check no longer writes two info lines, one carrying the user's email, on every render.
- **The console's revenue page opens on the last thirty days of usage.** Provider cost, usage by model and usage by user were each a scan of every usage record there has ever been, on every load of the page. `getProviderCostTotal`, `getUsageByModel`, `getUsageByUser` and `countUsageRecords` take an optional `{ since }` (omitted, they read everything, as before), and the `admin-console` item's revenue page passes thirty days, says so beside the figures, and offers all time as a choice. Revenue itself is still the total ever taken.
- **The notification bell stops asking from a tab nobody is looking at.** `useNotifications` polled every sixty seconds from every open tab for as long as the browser stayed open. A hidden tab skips its ticks now and asks once on coming back, if one was due. `pruneNotifications` counts what it deletes without having every deleted id sent back.
- **A workspace guard reads one row.** `requireWorkspace`, `requireRole`, `getWorkspaceContext` and `getWorkspaceContextById` asked Better-Auth for the whole organization, which loads every member and every invitation of the workspace, on every page render and every action; a session whose active organization no longer admitted the user cost three such calls. They now read the caller's own membership row joined to its workspace, in one indexed query. The answer is the same, with one edge made definite: a user with no usable active organization acts in the workspace they joined first.
- **Renaming a conversation to something that is not text is refused as invalid input.** `renameConversation` called `trim` on whatever a server action handed it, so a missing title threw a `TypeError` and the page said "Something went wrong". It answers `invalid_input` now, as an empty title does.
- **A backlog of stale executions no longer starves the rest of a maintenance run.** The route reconciled every stale execution first, with no budget, so after an incident the run was killed at `maxDuration` inside that loop on every run until the backlog cleared: trials did not expire, lapsed plan grants stayed on, deleted accounts were not purged. And `findStaleExecutions` returned the newest hundred, so with more than a hundred stuck rows the older ones were never reached. The maintenance template (1.6.0) expires trials and plan grants first, gives reconciling thirty-five seconds and reports what is left as `reconcileDeferred`; `findStaleExecutions` returns the oldest first. An existing route takes the change by hand: `intelligo upgrade --diff app/api/cron/maintenance/route.ts`.
- **A claim takes as many jobs as it asked for.** The queue claimed with `id IN (SELECT … LIMIT n FOR UPDATE SKIP LOCKED)`, and Postgres may run such a subquery again for each row it tests; one that skips locked rows then returns a different row each time, so a claim could take more jobs than its limit, up to every due job. The claim now compares against an array built from the subquery, which is worked out once.
- **A job handler that takes its worker down strands only its own job.** `drain` claimed its whole batch, ten jobs by default, and ran them one after another: a handler that crashed the process, or a function killed at its time limit, left the rest `running` with an attempt spent, each to wait thirty minutes before another worker could take it, and after three such rounds to end `failed` without ever having run. A drain now claims a job only to run it at once, and the next when that one has ended. With `deadlineMs` nothing is claimed after the deadline, so `DrainResult.deferred` is always 0; the field stays. The per-job restamp of `startedAt` is gone with the batch, which is one statement fewer per job; the claim is one more.
- **An error the framework catches is logged with its stack.** Forty-five `log.error` calls across `chat`, `auth`, `billing`, `executions`, `jobs` and `audit` passed the logger an error's message and nothing else, so a failure inside a product's own agent, tool, `prepareMessages` or hook was one line such as "Cannot read properties of undefined", with no stack and no cause to say which file threw. They now pass the error, which the logger writes as its name, message, stack, code and cause chain. A rule holds every package's error-level logs to it.
- **A logged error's own text has its secrets taken out.** The logger redacts by key name, which never sees what a driver or a provider writes into an error's message: a connection string with its password, a bearer token, an API key. `createLogger` now masks URL credentials, `Bearer` tokens and provider key shapes (`sk_live_…`, `whsec_…`, `sk-…`) in an Error's message and stack, and in its cause chain, in every environment.
- **A message that got no reply can be sent again.** A turn that failed before its reply had a row, or whose server died, left a thread ending on the reader's own message; after a reload nothing on the page said so or offered a way on, short of editing the message and saving it. `MessageList` takes `onRetry` and, at rest with the reader's message last, says no reply arrived and offers Retry, which `ChatThread` binds to `regenerate`. New `chat` message key `message.unanswered`.
- **Onboarding can be worked from the keyboard and does not ask for a name twice.** A step was a group of fields with a button, not a form, so Enter in a field did nothing; its option cards were three tab stops that the arrow keys did not move between; and the profile step asked again for the name given at sign-up. `OnboardingStep` is now a form whose Continue button submits it, a group of options is one tab stop chosen with the arrow keys, and `OnboardingWizard` takes `initialAnswers`, which the page fills with the session's name for a `displayName` field.
- **The page after checkout is centred, keeps a gutter on a phone, and stops waiting by itself.** The `checkout` item wrapped its cards in `container`, which in Tailwind 4 has no margin and no padding, so the page a customer lands on after paying sat against the left edge and touched a phone's sides. And while the provider had not finished the session it showed a spinner that changed only when the customer reloaded. The page is now centred with a gutter, and the pending state is a new `components/billing/checkout-pending.tsx` that asks the server again at two, four, eight and sixteen seconds, then stops and says the payment was received and where to check it.
- **An installed action that fails for a reason it does not recognise says so in the log.** Every action answers its form with copy fit to show, never the error's own text, and for five items (`artifacts`, `chat`, `team-settings`, `workspace-settings`, `invitation-accept`) and the usage overview that was all it did: a database that was down or a bug in a bound port read "Something went wrong" on the page and nothing anywhere else. The rest wrote to the console, unstructured and unredacted. All thirteen now log the error through `createLogger`, and a test over the registry holds every action file that catches to it. `auth-login` and `onboarding` gain `@intelligo-dev/core` as a dependency for it.
- **The chat thread says a reply is on its way from the moment a message is sent.** Between sending and the first chunk the server authenticates, checks the rate limit, holds the cost and loads the history, which on a cold start is seconds, and the thread showed the reader their own message and a still page. `MessageList` takes `pending` (the `useChat` status `submitted`, which `ChatThread` passes) and shows the thinking line in a `role="status"` row until the reply has a row of its own.
- **Message actions, artifact actions and the activity chevron are visible on a touch screen.** Each was hidden until its row was hovered, and nothing hovers on a phone: the targets were there, tappable and invisible. All three carry `pointer-coarse:opacity-100`, and a test over the registry holds every hover reveal to it.
- **A plan or flag row edited by hand cannot grant the wrong plans or break every limit check.** `plans.limits` and `feature_flags.enabled_plans` are text columns holding JSON, read with a cast. A flag whose plans were written as `"standard"` in place of `["standard"]` parsed to a string, and `hasFeature` then granted the feature to every plan whose slug is part of that word; a list holding anything but slugs was read the same way. Such a row is now logged and the registered matrix decides, as with no row. A plan whose limits are not an object of numbers made `checkPlanLimit` and `getWorkspacePlanLimits` throw a `SyntaxError`, or compare a number written as text; they now throw `PlanLimitsError` (`isPlanLimitsError`, code `invalid_plan_limits`), which names the plan.
- **A share page reads its conversation once, and no more than its latest 200 messages.** The page's title and its body each resolved the link and read the whole transcript, with every file a message embedded, on the one page a deployment serves to strangers. The `chat-share` item now reads once per request (`cache`) and passes the conversation it resolved to `getPublicMessages`, which takes two new options: `conversation`, the value `getPublicConversation` returned, and `limit`, the most recent messages only. Without them it reads as before.
- **A deployment's sharing mode cannot fail open when a module is loaded twice.** `setConversationSharing` kept the mode in a module-scope variable, so under a bundler that duplicated the module the copy a share page read was still `public` after the composition root set `off` or `workspace` in the other. It is now in the shared registry (`createRegistryRef`), as are the OAuth profile mappers of `registerOAuthProfileMapper`, which a second copy skipped, and the database handle, of which a second copy opened a second pool. No signature changes.
- **`sanitizeForSystemPrompt` returns nothing its own detector would flag.** The sweep ran once, so a phrase wrapped in itself ("ignore ignore previous instructions previous instructions") came back as the phrase it exists to remove, and so did a role marker left at the start of a line by the marker before it. The sweep now repeats until `detectPromptInjection` finds nothing, five rounds at most; text still carrying a marker after the last is returned as the empty string. What was removed is weighed against the text as it ends.
- **An agent run outside chat pays the cached price for cached input, and can hold what it will spend.** `runWithExecution` and `streamWithExecution` in `@intelligo-dev/mastra` read input and output tokens and nothing else, so a run that used the provider's prompt cache was charged the full input price for tokens billed at a fraction of it; the chat transport already read them. `readUsage` now returns `cacheReadTokens` and `cacheWriteTokens` when the result reports them, under their own names, Mastra's (`cachedInputTokens`, `cacheCreationInputTokens`) or the AI SDK's (`inputTokenDetails`). `RunWithExecutionOptions` gains `workload`, passed to admission: without it the hold is one call's worth, which an agent that loops over tools outruns.
- **A run the stale sweep settled while it was still going says what it spent after.** `reconcile()` settles a `running` row older than its cutoff from the usage recorded so far, and a run that then finished had its final usage dropped in silence. `complete()` now logs it and records `execution.usage_after_reconcile` with the tokens settled, the tokens reported and the difference. Nothing more is charged; a deployment that sees the event should raise the sweep's cutoff above its longest run.
- **A conversation someone continues moves to the top of their list.** The history list and the dashboard's resume link order by `conversations.updated_at`, which only a rename or a metadata write moved: a conversation kept its place from the day it was started however often it was continued, filed under "older". `upsertMessages` now sets it in the transaction that stores the messages. Migration `0011_list_indexes` adds the index that order reads, `(workspace_id, user_id, updated_at DESC)`, and one on `usage_records (recorded_at DESC, id DESC)` for the console's list; it only adds.
- **A turn that is charged leaves its question on record.** The chat transport stored the reader's message only when the stream finished, so a deploy, an out-of-memory kill or a function timeout in the middle of a reply left a charge with neither the question nor the answer in the conversation. With the transport's own persistence the message is now stored as soon as the turn is admitted; a refused turn still stores nothing, and a `persist` function or `persist: false` is untouched. The write at the end of the stream is tried three times before `onTurn.fail` reports the transcript lost.
- **Settling a failed or abandoned turn no longer depends on the response staying open.** After a stream error or a reader leaving, the transport settled or released the turn in promises nothing awaited, which a serverless platform may freeze with the response: the hold then stayed active until it expired, and a workspace near its balance was refused its next message. That work now goes through `runInBackground` from `@intelligo-dev/core/request-context`, so a deployment with a background runner bound (the scaffold binds one) keeps the function alive for it.
- **The one-time-code field's first slot has a name.** `OTPInput` gave its first slot the field's name as `aria-label`, which the primitive under it ignores on that slot, so a field with no visible label left a screen reader with an unnamed text box. The `otp-input` item now always renders a label for the field, visually hidden when `labels.label` is not set, and the first slot and the group take their name from it. `labels.field` keeps its meaning.
- **`intelligo sync` no longer replaces a brand's token values unseen.** The base item writes its tokens into the app's stylesheet, which no check covered, so a sync returned a branded app to the registry's grey. An install that changes a token's value now copies the app's stylesheet to `.intelligo/backup` and names the tokens.
- **Inviting someone already invited, or already a member, says so.** The organization plugin refuses both, and the team service answered either as `provider_error`, so the form said "Something went wrong" and the inviter tried again. `TeamServiceError` gains the codes `already_invited` and `already_member`, and the `team-settings` item gains the messages `errors.alreadyInvited` and `errors.alreadyMember`. Code that switches over `TeamServiceErrorCode` exhaustively adds the two cases.
- **A tall dialog scrolls.** `DialogContent` had no height limit, so a long body — a payment modal listing every bank — ran off the screen.
- **The settings tabs no longer cover the page when they wrap.** `TabsList` sets its height under a variant that won over the bare `h-auto` the item passed, so on a phone the wrapped rows ran over the heading below.
- **The onboarding wizard's completion screen has no "skip".**
- **The reference app builds again.** A `react-data-grid` canary without type declarations had been taken as newer than the beta the sheet canvas is typed against; the package is held at `7.0.0-beta.61`, and `chat-mastra` passes the installed AI SDK's messages to a Mastra typed against its own copy of the SDK.
- **A chat turn with tools is held a step at a time, at the agent's own output cap.** Admission held every step the loop might take, each at the registered model's output ceiling, so a plan with a small monthly allowance could not start an ordinary tool-using turn that would have cost a fraction of the hold.
  - `Workload` gains `outputTokens`, the caller's ceiling on what one call may write. `estimateWorstCaseCharge` holds it where it is below the model's `maxOutputTokens`, never above. The chat transport passes the agent's `generation.maxOutputTokens`, else the registered model's, and gives `streamText` the same number: an agent ceiling above the registered model's is now clamped to it, so no step writes more than its hold covers.
  - `executions.begin({ stepwise: true })` holds the workload's first step only. `run.extend({ workload })` grows the hold before each next step through the new optional `extendHold` port, under admission's rule; a refusal holds nothing more and the caller stops before that step. The row's `reservedMicros` grows in the database, and `run.usingTrialCredits` turns on once an extension needs the trial grant. Without an `extendHold` port the whole workload is held at admission, as before.
  - `@intelligo-dev/billing` binds the port to the new `extendReservation`: the request's own reservation grows under the workspace lock, with every outstanding reservation counted, and settlement or release frees it whole. Each extension moves the reservation's expiry a full `RESERVATION_TTL_MS` on, so a loop that runs past admission's ten minutes keeps its hold. A request with no active reservation is refused as `hold_not_active`.
  - The transport begins a `streamText` turn with tools stepwise and holds each next step in its stop condition, after `stepCountIs(maxSteps)` and the agent's own `stopWhen`, so a loop that stops anyway holds nothing more. A refused step ends the turn with the steps it took, settled as usual: the reply's metadata carries `stopReason: "hold_refused"` and, as `stopCode`, the port's code, and `onTurn.complete` gets `stopReason` and `holdRefusal` with that code. The `chat` item shows a line under such a reply (`components/chat/stopped-note.tsx`, messages `message.stopped.*`) that says whose limit ended it: the workspace's balance, or the deployment's spend cap. A `streamTurn` runtime runs its own loop and is still held whole.

### Upgrading

`docs/migrations/1.3.0.md` is the whole upgrade from 1.2.x, in order, with the steps of `1.3.0-next.1` and `1.3.0-next.2`.

A product whose own sign-up or reset form accepts a password without an upper-case letter, a lower-case letter and a number, or shorter than 8 characters, gives its rule to `configureAuth({ passwordRule })`: the server now holds every new password to the framework's rule otherwise. Passwords already set are not checked.

A page on another origin that calls the chat route with the reader's cookie (an embedded widget, a client app served from its own host) now needs that origin in `cors.origins`, where before it needed it only to read the answer.

Run `intelligo migrate` before deploying: `0010_deployment_spend` adds the `deployment_spend_daily` table, `credit_reservations.provider_estimate_micros` with an index on that table's status and expiry, and `executions.provider_cost_micros`. It only adds.

An app whose maintenance route was written from the 1.2 template adds `purgeDeletedAccounts` and `pruneNotifications` to it, as the template has since 1.4.0: without them a deleted account is never removed. The guide has the lines.

Run `intelligo sync` for every item. It installs `lib/brand-config.tsx`, `lib/auth-config.tsx`, `lib/dashboard-panels.tsx` and `lib/privacy-export.ts`, each a no-op as shipped. A file edited by hand is either replaced with `--force`, now that a seam covers it, or listed under `registry.owned` in `intelligo.manifest.json`.

Add `recordRequestedPath(request)` to `proxy.ts` (app-scaffold 1.29.0) for redirects that carry `?next=`, and `onRequestError` to `instrumentation.ts`. Add the `auth-login` keys `password.show` and `password.hide`, and the `chat` keys `route.spendCapReached`, `creditBanner.spendCap`, `creditBanner.spendCapUntil`, `creditBanner.spendCapDescription`, `message.stopped.balance`, `message.stopped.spendCap`, `message.stopped.other`, `message.stopped.interrupted` and the five under `canvas.unsaved`, the `invitation-accept` keys `unverified.title` and `unverified.description`, and the `admin-console` key `revenue.ledger.platformPaid` with the new keys under `workspace.executions`, to any locale you own.

If `intelligo doctor` warns that the database keeps time off UTC, run `ALTER DATABASE <name> SET timezone TO 'UTC'`.

## [1.3.0-next.2] — 2026-10-27

- **Upgrade:** recommended — input a provider read from or wrote to its prompt cache was charged at the full input price, and `intelligo sync` lowered dependencies an app had raised
- **Breaking:** `createNotification` returns its metadata parsed, and a `streamTurn` runtime's reasoning reaches the reader only with `reasoning: true` (steps under Upgrading)
- **Migrations:** none

### Added

- **Mongolian copy for every registry item.**
  - Each item ships `messages/mn/<item>.json` beside its English file. An architecture test holds each translation to the English keys and ICU arguments, so a key added in English fails the build until it is translated.
  - `intelligo sync` updates a shipped translation the same way it updates English: values the app has not changed take the new text, and reworded ones are kept.
- **`intelligo create --locales en,mn` routes the app in those locales, with the first as the default.**
  - The scaffold's `i18n/routing.ts` takes them from the new `__LOCALES__` and `__DEFAULT_LOCALE__` template variables. An app made without the flag renders as before, English alone, and re-generating it changes nothing.
  - app-scaffold template 1.26.0.
- **`intelligo create --currency MNT --usd-rate 3450` bills in that currency from the first boot.**
  - The composition root's `ensureBillingSettingsRow` call takes them through `__CURRENCY__` and `__USD_RATE_MICROS__`. Before this, the call was always USD and its rate, seeded once, had to be edited before the first boot.
  - A currency other than USD without a rate is refused, because the CLI never guesses one. A bad code is refused before any question is asked.
  - An app made without the flags renders as before, in USD at 1.
  - app-scaffold template 1.27.0.
- **The `chat-mastra` item: a Mastra agent through the chat transport.**
  - `mastraStreamTurn({ agent, maxSteps, memory, streamOptions })` is a `streamTurn` for `lib/chat-server-config.ts`. It runs the turn with `agent.stream` and renders it through `@mastra/ai-sdk` as the AI SDK's chunks. Auth, admission, persistence and settlement stay the transport's.
  - Usage settles from the whole run: every step of a tool loop, never the last step alone. A stopped turn, or one that failed after a step finished, settles the steps that finished. A reader that cancels the stream no longer leaves the turn waiting on Mastra's `totalUsage`.
  - `memory: true` keeps the thread in Mastra memory, with the conversation as the thread and the workspace and the user as the resource, and sends only the new message. `agent` may be a function of the turn, such as `mastra.getAgent(turn.agent.id)`.
  - The `chat` item's server config points at the item instead of a hand-written binding.
- **The guides cover what a turn sends and how to test an app end to end.** The agent guide covers fewer tools per turn, prompt-cache breakpoints through `prepareStep`, shortening old tool outputs, a card that ends the turn and the assistant route as one unit. The testing guide covers database fixtures, driving `/api/chat` from a script and granting a test user a plan. There are also sections on developing through a tunnel, one conversation's cost, notification links and frequency, distinct citations, and adding a locale the registry ships.
- **Tool and data renderers know whether their message is the latest.** `ToolRendererProps` and `DataRendererProps` gain `isLastMessage`, so a card that offers the next turn (a question, suggested replies) can hide its controls on an earlier message. The `chat` item's question card uses it: a question on an earlier message shows as answered, after a reload too, where it used to become answerable again. Run `intelligo sync chat`.
- **`intelligo doctor` warns about two quiet gaps.**
  - `nav-links`: a link in `lib/nav-config.ts` or `lib/settings-nav.ts` to a page whose item is not installed, which answers 404. It names the item that provides the page. The seams stay the app's.
  - `maintenance`: an app with no `app/api/cron/maintenance/route.ts`, where accounts past their deletion grace period are never purged and lapsed grants, ended trials and stale credit holds stay.
  - The jobs README shows a drain route behind `CRON_SECRET` and a job that schedules its next run.
- **`recordFact` and `confirmFact` in `@intelligo-dev/core/identity`.** A product stored a fact by writing `user_facts` and `user_memory_audit` itself.
  - `recordFact(actor, input)` stores a fact or replaces the one under the same category and key, with a `create` or `update` audit row in the same transaction. A fact the person wrote (`explicit_user_input`) is not replaced by an `llm_extraction` no more confident than it; the result says `written: false`.
  - `confirmFact(actor, factId)` stamps `lastConfirmedAt`, optionally with a new confidence, and audits it.
  - `deleteFact` takes an optional third argument naming who removed the fact; without it the user did, as before.
  - No schema change: provenance is the existing `extractionMethod` with `lastConfirmedAt`. The core README's Identity section describes it, with the category, key and `value.label` conventions.
- **The `chat-mastra` item puts the turn's actor in every run's `requestContext`.** `workspaceId`, `userId` and `conversationId` are set over any `requestContext` that `streamOptions` returns. `chatActorOf(context)` reads them in a tool and throws when the workspace or the user is missing; `chatRequestContextOf(turn)` builds one for a run outside the binding. The item's header and the agent guide show a tool writing a data part through Mastra's `context.writer`.
- **Any OAuth 2.0 or OpenID Connect provider beside Google and GitHub.**
  - `OAUTH_PROVIDERS` names the providers. Each one's endpoints come from `OAUTH_<ID>_*`: client id and secret, plus authorization, token and user-info URLs, or one discovery URL. Scopes, a display name, `PKCE=false` and `SUBJECT_FIELD` are optional. `SUBJECT_FIELD` names the field that identifies the account, for a plain OAuth provider that answers with `sub` rather than `id`.
  - They reach Better-Auth through its `genericOAuth` plugin, as social providers. This needs `better-auth` 1.7 or later in the app: `@intelligo-dev/auth` and `@intelligo-dev/next` now accept `~1.7.0` beside `~1.6.30`, and a new app is scaffolded with `~1.7.11` (app-scaffold template 1.25.0). An app on 1.6 keeps Google and GitHub and upgrades `better-auth` to add others. The callback is `/api/auth/callback/<id>`.
  - `registerOAuthProfileMapper(providerId, mapper)` from `@intelligo-dev/auth` maps a provider's profile to the user from the composition root. Use it for a provider with phone-only accounts, which have no email. It is read on every sign-in.
  - `listOAuthProviders()` lists the declared providers. `readOAuthProviders(env)` in `@intelligo-dev/core/env` parses them.
  - A provider configured by half is left out, and `validateEnv` warns naming what is missing.
- **`auth-login` and `auth-signup` show one button per declared provider.**
  - `SocialLoginButtons` takes `oauthProviders` and signs in with `authClient.signIn.social`.
  - The `auth-login` namespace gains `socialLogin.continueWith`.
- **A "Reference data" guide covering tables every workspace reads and none owns.**
  - Covers the global table, why it may hold nothing that belongs to a workspace or a user, a script that replaces its rows in one transaction (`node --env-file=.env.local scripts/load-*.ts`), and reading it from a tool.
  - The scaffold's `lib/db/schema.ts` comment names the exception beside its "scope them to a workspace" rule. app-scaffold template 1.24.0.
- **Claude Haiku 5.5, Sonnet 5.5 and Opus 5.5 in `DEFAULT_MODELS`.**
  - The ids are `anthropic/claude-haiku-5-5` ($0.10 / $0.50 per million tokens), `anthropic/claude-sonnet-5-5` ($2 / $10) and `anthropic/claude-opus-5-5` ($4 / $20), each with every capability. An app that registered them by hand can drop its own entries.
  - Haiku 5.5 carries the rate for prompts of 100K tokens or fewer. A product that sends longer prompts registers it at Anthropic's higher rate ($0.50 / $2.50).
  - `anthropic/claude-sonnet-4-6` stays.
- **`numberCheck` in the chat server config: a reply's numbers must come from what the model was shown.**
  - When a reply ends, each of its numbers is compared by value and unit with the system prompt, the reader's own messages and every tool output on record, this turn's included. A reply holding any other number gets `note(numbers, turn)` as one more text part of the same message. It runs on `streamText` and `streamTurn` replies alike, and is off when unset.
  - A tool part the client posted counts only as the stored transcript says it ran. The assistant's earlier words are never a source.
  - Values match however they are written (`$2,500,000`, `2.5 million`), and units must match: currency signs and codes, `%`, field names such as `priceUsd` and `sharePercent`, and the vocabulary's words. Small counts and years said as years pass bare. Dates are checked whole. Amounts spelled out in words are refused. Ids, links and UUIDs source nothing.
  - `vocabularies` sets the languages read. `ENGLISH_NUMBERS` is the default and `MONGOLIAN_NUMBERS` ships too. `NumberVocabulary` describes another language.
  - `numberCheckStream`, `unsourcedNumbers`, `onRecord`, `sourcesOf` and `createNumberReader` are exported for checks outside the transport.

### Changed

- **A `streamTurn` runtime's reasoning and source parts follow `reasoning` and `sources`**, as on the `streamText` path. The transport passed whatever the runtime sent. It now drops reasoning and source parts from the returned stream unless the option is on (both default to false), and hands both flags to the runtime in the `StreamTurn` context. The `chat-mastra` item passes them to `toAISdkStream`; the `chat-eve` item drops eve's reasoning unless `reasoning` is on.
- **`createNotification` returns its metadata parsed**, as `getNotifications` and `getUnreadNotifications` do. It returned the stored JSON text. The column stays JSON text.

### Fixed

- **The privacy page speaks the reader's language.** Fact categories showed their English slugs, and audit rows their raw action and target (`update · fact`). The `privacy-settings` item now names each category, action, target and actor from its messages, in English and Mongolian, and says who made each change. `FactList` loses its `categoryLabels` prop, which the page never passed. Run `intelligo sync privacy-settings`.
- **`intelligo sync` no longer lowers a dependency the app had raised.** Every item pins its npm dependencies to the range the registry is tested against, and `shadcn add` wrote that range over the app's, so an app on `lucide-react ^1.61.0` went back to `^1.59.0` on each sync. A dependency the app declares at or above the pin, in the same major, now keeps the app's range; an older one is still raised. An item installed with the shadcn CLI straight from the hosted registry still writes the pinned range.
- **Input read from or written to a provider's prompt cache is priced at the cache rate.** The cache counts were dropped before settlement, so cached input was charged at the full input price.
  - `TokenUsage` carries optional `cacheReadTokens` and `cacheWriteTokens`, parts of `inputTokens`. The chat transport reads them from the AI SDK's `inputTokenDetails` or from a bound runtime's usage, and the `chat-mastra` item maps Mastra's counts.
  - `ModelPricing` gains optional `costPerMCacheReadInputTokens` and `costPerMCacheWriteInputTokens`; an unset rate is the input price, so an entry without them prices as before. `providerCost` and `chargeFor` take the cache counts, clamped to the input.
  - The Anthropic entries in `DEFAULT_MODELS` carry their cache prices.
  - Admission holds the prompt at the cache-write rate where that is higher than the input rate.
- **The logger keeps token counts.** A key holding the `token` fragment was redacted whatever it held, so `inputTokens`, `outputTokens` and `cacheReadTokens` logged as `[REDACTED]`. A finite number under a key ending in `tokens` or `token_count` is now kept; a string under any key containing `token` is still redacted.

### Upgrading

An app on a `streamTurn` runtime that showed its reasoning without setting `reasoning: true` in the chat server config sets it now, or the reasoning no longer reaches the reader. Run `intelligo sync chat-mastra` or `intelligo sync chat-eve` for the bindings that pass the flags on. A `StreamTurn` written by hand receives `reasoning` and `sources` in its context.

Code that parsed the metadata `createNotification` returned (`JSON.parse(created.metadata)`) reads `created.metadata` as an object instead.

## [1.3.0-next.1] — 2026-10-22

- **Upgrade:** recommended — the chat transport no longer reads client-sent history on a new conversation's first turn
- **Breaking:** the admin plugin's user writes answer 404 over HTTP, and the chat item's `saveMessageAsArtifact` takes `{ conversationId, messageId, title? }` (steps under Upgrading)
- **Migrations:** none

### Added

- `### Security` is a changelog category. From 1.2.5, each of its entries
  links the GitHub security advisory published for it, and from 1.3.0 a
  section that has one says **Upgrade:** required;
  `scripts/release-notes.mjs` refuses a release whose section does not.
- The `admin-console` registry item: the platform operator's console under
  `/admin`, installed as source the application owns
  (`intelligo sync admin-console`). An overview (the product's own panels
  first, then the last 24 hours and integration health), a searchable,
  paged user directory with a record panel, a workspace's support page
  (plan, credit, members, payments, executions, and grant-plan, add-credit
  and impersonate actions that each need a reason), revenue and costs (the
  billing settings, the payment ledger and the usage ledger, paged), and
  operations (failed jobs, unsettled executions and the audit trail, with
  actors and resources by name). A platform admin only; anyone else gets
  the app's 404. Every string is in the `admin-console` message namespace,
  and dates and money are written by next-intl's formatter in the
  reader's time zone.
- Its seams: `lib/admin-nav.ts` (the sidebar, `titleKey`s resolved like
  `lib/settings-nav.ts`) and `lib/admin-config.tsx` (`brandKey`,
  `backHref`, `overviewPanels`, `workspacePanels(workspaceId)`,
  `auditFilterPlaceholderKey`).
- Its components serve a product's own console pages too:
  `components/admin/page-title.tsx` (`title`, `description`, `crumbs`,
  `actions`), `panel.tsx` (`Panel`, `Stat`, `Status`, `PaymentStatus`),
  `action-form.tsx`, `data-list.tsx` (a URL-state list over `data-table`
  and `record-panel`, with `bulk` actions and `UrlTabs`), `properties.tsx`
  (`property-list` without the server and browser formatting a value two
  ways), `settled.tsx`, and `lib/admin-page.ts` / `lib/admin-list.ts` /
  `lib/admin-format.ts`.
- `@intelligo-dev/admin`: `isPlatformAdmin()`, the admin check without an
  audit row; `listUserSummaries({ query, limit, offset })`,
  `getWorkspace(id)`, `listWorkspaceMembers(id)`,
  `listPayments({ workspaceId, status, limit, offset })`,
  `getSignupsByDay({ days, timeZone })`, `resolveDisplayNames()`,
  `countAuditEvents()` and `countUsageRecords()`; `listUsageRecords` takes
  an offset.
- `@intelligo-dev/audit`: `queryAuditEvents` takes an `offset`, and
  `countAuditEvents` counts the same filters.
- From this release on, every GitHub release carries a CycloneDX 1.6
  SBOM per published package (`intelligo-dev-<package>-<version>.cdx.json`):
  its runtime dependencies as the release's lockfile resolved them, each
  with its registry hash, and the package's tarball hash in hex — the
  sha512 npm serves as integrity. Earlier releases carry none.
- From this release on, every GitHub release carries each package's SLSA
  provenance as npm serves it: the Sigstore bundle
  (`intelligo-dev-<package>-<version>.sigstore.json`) and the attested
  statements (`intelligo-dev-<version>.intoto.jsonl`).
- A `next` channel: the next minor ships as `X.Y.0-next.N`, and
  `npx @intelligo-dev/cli@next create` scaffolds it with its own pages
  from `/r/<version>/` (the scaffold template is 1.23.0). A maintainer's
  `node scripts/npm-maintain.mjs` keeps `next` at or above `latest` and
  removes the retired `beta` tag; the release run says when `next` is
  behind.

### Changed

- Calling `checkQuota`, or checking out a credit bundle with
  `credits`/`priceUsd`, logs a one-time `DeprecationWarning`
  (INTELLIGO_DEP0001 to INTELLIGO_DEP0003) naming the replacement.
- The admin plugin's user writes — `create-user`, `update-user`,
  `set-role`, `set-user-password`, `ban-user`, `unban-user`,
  `remove-user`, `revoke-user-session(s)` — answer 404 over HTTP, like
  impersonation and the user listings already did. They leave no audit
  row, and the platform role holds no permission for them; closing them
  keeps a role that gains one from opening them to the browser.
  Server-side calls through `auth.api` are unaffected.
- `@intelligo-dev/auth` sets the rate limits of its credential
  endpoints itself rather than inheriting Better-Auth's: 3 attempts per
  10 seconds at signing in, signing up and changing a password or email,
  3 reset or verification emails per minute, and 100 requests per 10
  seconds elsewhere. The numbers are unchanged; on the paths
  `AUTH_RATE_LIMIT_RULES` names, a dependency update can no longer move
  them, and any other path keeps Better-Auth's built-in rule. They, the
  session lifetime and the impersonation length are named constants in
  `request-hardening.ts`.
- `@intelligo-dev/billing`'s admission rule and settlement's pool split
  are pure internal modules, with no change in behaviour or API.
- `applyRate`'s documentation states its rounding bound in the
  deployment's own currency: under `usdRateMicros / 1e6 + 1` micros
  over the exact charge, which is two micros only in a USD deployment.
- `.env.example` (app-scaffold 1.23.0) and the Environment page list
  `STORAGE_*`, read once a storage adapter is bound, and
  `ACCOUNT_DELETION_GRACE_DAYS`, and say production refuses to start
  without an email provider. The docs guard now finds a variable read
  from an injected `env` as well as from `process.env`.
- The deploy guide says production refuses to start without an email
  provider unless `EMAIL_PROVIDER=console`, and lists the warnings
  `assertEnv()` logs, separating those logged only in production from
  those logged in every environment.
- The billing README (and `/docs/packages/billing`) describes registering
  a local payment provider once, with what its `currency` does.
- The docs have a Security section, opening at `/docs/security` with what
  the framework enforces and what stays the application's.
- A production checklist at `/docs/security/production-checklist`: the
  environment, proxies, rate limits, platform admins, the maintenance
  cron, Stripe, the AI surface, the edge and database, and what to watch.
- Threat models at `/docs/security/`: `threat-model-auth`,
  `threat-model-billing`, `threat-model-chat`, `threat-model-executions`,
  `threat-model-storage` (file storage and chat uploads) and
  `threat-model-admin` (the admin console and support impersonation).
- intelligo.dev and `/r` serve the release npm tags `latest`; a
  prerelease keeps its own copy at `/r/<version>/`, frozen once npm has
  it, and its publish does not redeploy the site.
- Every fixed vulnerability gets a published GitHub security advisory,
  with its affected and patched versions, a CVSS score and a CVE where
  one is assigned, so Dependabot and `npm audit` report it to projects on
  an affected version. `SECURITY.md` says so and links the published
  advisories; its fix goes under `### Security`, linking the advisory,
  and npm marks the affected versions deprecated.
  `docs/incident-response.md` writes the advisory in the private report
  and publishes it once the fixed version is on npm.
- `RELEASES.md`: what a patch, minor and major may change, what counts as
  public API, which packages are stable and which experimental, the
  release cadence, the support window and the deprecation rule.
  `SECURITY.md` says how fast a report is acknowledged, triaged and fixed
  by severity, that disclosure is coordinated within 90 days, the safe
  harbour for good-faith research, a scope that includes the registry
  items, the CLI scaffold and what client data may reach server state,
  and a supported-versions table that an architecture test holds to the
  released minor.
- `docs/incident-response.md`: the maintainers' runbook for a report or an
  incident — roles, severity and timelines, containing a compromised npm
  account, trusted publisher or Cloudflare token and a leaked
  `BETTER_AUTH_SECRET`, how the fix release is cut, and how users are told.
- `GOVERNANCE.md`: roles, review rules, and how a contributor becomes a
  maintainer.
- `CONTRIBUTING.md` is written for people: where to start, the boundary
  rule, setup, the steps of a change and what review checks. It no
  longer sends a newcomer to `AGENTS.md` first. `SUPPORT.md` drops the
  beta wording.
- `CONTRIBUTING.md` and the pull request template say what an
  AI-assisted change passes and which lines a person reads.
- `.github/CODEOWNERS` marks the high-risk source paths, and a test keeps
  every pattern there matching a tracked file.
- The `review-window` status holds a pull request that touches a
  high-risk path, or is labelled `security`, for 24 hours. Its workflow
  stays inactive until the repository variable `REVIEW_WINDOW_CLIENT_ID`
  is set.
- The new-issue chooser links the Show and tell discussions, for a
  product or demo built on Intelligo.
- `node scripts/npm-maintain.mjs` deprecates, per package, the versions a
  published security advisory affects (`vulnerable.fixedIn` in
  `scripts/npm-deprecations.json`), so installing one warns and points at
  the advisories; nothing is deprecated for a package until npm has its
  fixed version.
- CI fails when a workflow uses an action by tag instead of commit SHA,
  grants a write scope at the top level, leaves the token in a checkout,
  hands a checkout, an env var or a step the triggering event's head
  (a `workflow_run`, a pull request's head, `head_ref`) or triggers on
  `pull_request_target`; CI's checkouts no longer keep the token.
- OpenSSF Scorecard runs weekly and on every push to main; its results are
  public at scorecard.dev and in the repository's code-scanning alerts.
- The README shows the OpenSSF Scorecard score.
- A dependency-audit workflow, separate from the CI run the release waits
  on, fails on a known high or critical advisory in a production
  dependency; the workspace's resolved `hono`, `vite`, `markdown-it` and
  `@modelcontextprotocol/server` are raised to their fixed releases.
- The release workflow reads the version from the commit CI passed after
  checking that the commit is on main, instead of checking out a ref taken
  from the triggering run.
- A release refuses a version that would move its npm dist-tag
  backwards: a plain version below `latest`, or a prerelease not above
  its own tag or `latest`.
- From 1.3.0 a release's changelog section opens with Upgrade, Breaking
  and Migrations bullets, and uses only the release policy's categories;
  the release refuses a section without them, and one whose Migrations
  line does not name exactly the migrations added since the previous
  release.
- Releases are cut as squash-merged `chore(release)` pull requests;
  `CONTRIBUTING.md` says how.
- A release pull request runs the release checks and an npm dry-run
  publish before it merges (the "Release dry run" check), and the
  release workflow finds the release commit on main's first-parent line,
  so a release merged by any method resolves to the commit that brought
  the version in.
- Patch releases for the current stable minor ship from `release/X.Y`
  while main carries the next minor: CI, the release dry run and the
  release workflow run on those branches, a release branch carries
  `X.Y.Z` patches only, and the site serves the patch from its tag until
  a forward-port pull request brings it to main. `SECURITY.md` states
  which versions receive fixes.
- CodeQL analyses the TypeScript sources and the GitHub workflows on every
  pull request, on every push to main and weekly.
- The rulesets for `main`, the `release/**` branches and the `v*` tags
  are kept in `.github/rulesets/`, and a test holds main's required
  checks equal to the checks a pull request runs.
- AGENTS.md states both database-suite gates: `*.int.test.ts` on
  `TEST_PG_URL` against the replayed migrations, `*.integration.test.ts`
  on `DATABASE_URL` against the pushed schema.
- An architecture test requires every server action a registry item ships
  to reach an auth guard — directly, through a helper in its own module,
  or through a service that guards itself — or to be listed as public with
  the reason anyone may call it.
- An architecture test lists every place the framework and its registry
  read a request body, and every server-action parameter that is not a
  plain string with the check its value gets. A new one fails until it is
  declared with how it is checked.
- A test enforces the chat transport's client-data whitelist, and the
  mutation run covers the chat body parser and the continuation check.
- The registry architecture test states what its `formatPrice` check
  enforces.
- Every server action in the reference app is called by another
  workspace's owner and member with the victim's ids; the victim's rows
  must not change and no answer may carry its data. Actions are
  discovered, so a new one fails the suite until it is classified.
- Every route handler in the reference app is called as another
  workspace's user, unsigned and with a wrong cron secret; a new route
  fails the suite until it is classified.
- Money arithmetic is covered by property tests (fast-check, with a
  fixed seed): one currency per operation, no silent overflow, and
  minor-unit and Stripe conversions that never undercharge.
- The hold ceiling is covered by property tests: within the workload a
  run declares, no run is charged more than its hold, and the charge
  stays inside `applyRate`'s rounding bound in any currency.
- Step usage is covered by property tests and joins the mutation run: a
  step that streamed text but reported nothing is never settled as
  free, a step refused before any output costs nothing, and a reported
  step is settled at what it reported.
- Admission and the split of a charge across plan, top-up and trial are
  covered by property tests (no overcommit, a charge conserved, pools
  taken in order) and join the mutation-testing scope.
- The execution lifecycle's call order is covered by a command model:
  any sequence of begin, complete, fail, progress and reconcile, with
  settlement faults and the clock past the abandonment cutoff, settles
  each run at most once, charges what succeeded, releases what failed,
  and charges a run abandoned after recording progress.
- The chat transport is covered by a property over where a turn's
  stream fails: whichever step the provider refuses or breaks off, the
  steps it already billed are settled, and the hold is released only
  when nothing was spent.
- The credit ledger is checked against a reference model on Postgres:
  generated admissions (several at once included), settlements, replays,
  releases, expired holds and top-ups leave every pool as the model
  says, and nothing is forgiven while no charge exceeds its hold.
- Crashes and dropped connections between admission and settlement are
  tested on Postgres: an abandoned run releases its hold, a run that
  recorded progress or whose charge committed is charged once, a killed
  settlement leaves no charge and keeps its hold until `reconcile()`
  settles it once, a killed admission leaves no hold, and a late
  `complete()` racing `reconcile()` charges once.
- Stripe webhook delivery is tested on Postgres as Stripe delivers:
  concurrent copies of an event run its handlers once, a failed delivery
  is retried to completion, a stale claim is taken again, and a credit
  purchase's payment, refunds and dispute in any order, duplicated, with
  one failed delivery, credit it at most once.
- Local-payment settlement is tested on Postgres with polls, callbacks
  and the sweep racing one invoice while the provider's answer changes:
  it is fulfilled at most once, never marked failed once fulfilled,
  never granted for a mismatched amount, and grants its credit or plan
  exactly once when paid in full.
- A canceled subscription is tested to stay canceled on Postgres
  whatever order and how many times Stripe delivers its updates,
  deletion and paid invoices: once the deletion is handled, the
  workspace is on the free plan.
- The chat request body, attachment URLs, the bounded body reader and
  continuation rebuilding are fuzzed with property tests; `FC_RUNS` and
  `FC_SEED` set the depth and replay a failure.
- The Stripe webhook entry (any body and signature, any signed event, a
  stale timestamp) and local-payment settlement by an arbitrary callback
  invoice id are fuzzed with property tests.
- A nightly workflow runs the property and fuzz suites at depth on a
  fresh seed, which it prints for the replay.
- A browser journey over the reference app runs in CI on the stub model
  (`pnpm test:e2e`), and `scripts/load/chat.k6.js` is a k6 load script
  for `/api/chat` on the stub model.

### Deprecated

- `intelligo add admin-page`: superseded by the `admin-console` item, which
  ships the same route; delete the generated page before installing it.
- `checkQuota` (`@intelligo-dev/billing`, INTELLIGO_DEP0001) is removed in
  2.0.0: call `reserveQuota` to admit a run or `estimateQuota` for a
  read-only estimate.
- A credit bundle's `credits` and `priceUsd` (INTELLIGO_DEP0002,
  INTELLIGO_DEP0003) are removed in 2.0.0: give `grant` and `price` as
  `{ amount, currency }` in micros. The `billing-settings` item stops
  reading them in the same release.

### Fixed

- The maintenance route `intelligo add maintenance` writes now purges
  accounts whose deletion grace period has ended (`purgeDeletedAccounts`,
  forgetting the actor in the audit trail first) and prunes read
  notifications older than 90 days. Since 1.2.0 only the reference app
  did, so in an app created from the template a deleted account was
  never removed. A test now holds the template to every framework step
  the reference app's route runs.
- A partial refund handled while its credit purchase was still waiting
  for payment took nothing back, and the grant that followed credited
  the whole purchase. Granting a purchase now reads the payment's
  refunds from Stripe and takes back their share, under the same key
  `charge.refunded` uses, so a refund is never taken back twice. A
  purchase granted from a session that names its payment intent costs
  one Stripe read per delivery.
- `convert` (`@intelligo-dev/core/money`) multiplied the amount by the
  rate in floating point, so where that product passed 2^53 (a few
  dollars and up at a rate in the thousands) a result could land one
  micro under or over the rounded-up quotient. It now computes the
  product and the rounding exactly, and a charge converted at a rate is
  never short of its cost.
- A database connection lost while a query held it (the server
  restarting, the backend terminated, the network dropping) raised an
  uncaught exception besides rejecting that query, which ends a Node
  process. `@intelligo-dev/core/db` now listens for the error on every
  connection its pool opens, on both drivers: the query rejects, and the
  pool replaces the connection.
- `@intelligo-dev/billing`: a local-payment callback or poll naming an
  invoice id with a NUL character failed the request with a database
  error. Postgres cannot hold that character, so the id now names no
  invoice: `settlePendingLocalInvoices` settles nothing and
  `settleLocalInvoice` answers `payment_not_found`.
- The registry's server actions check what a client sends before calling
  a service. `setConversationPinned` and `setConversationShared` take only
  a boolean, `voteMessage` only `up`, `down` or null, and
  `getUsagePeriodSummary` only a known period; `saveArtifactVersion` and
  `advanceStep` parse their input first. A value the page never sends is
  refused instead of being stored in conversation metadata or handed to
  the feedback event or `onStepSubmit`. `advanceStep` resolves the
  signed-in caller before it runs `onStepSubmit`.
- `saveMessageAsArtifact` saves the stored reply's text, read from the
  reader's own conversation, instead of the text the page sends with it.
  It takes `{ conversationId, messageId, title? }`, and refuses a message
  that is not an assistant reply in that conversation. It needs the
  transcript the chat transport stores: with `persist: false` or a
  custom `persist`, every save is refused with the new
  `actions.unstoredArtifact` message. Run `intelligo sync` to pick up
  both.
- `intelligo add` creates `vercel.json` only when no file is there at the
  moment it writes, and reads each target once to decide whether it may
  replace it, so a file that appears between the check and the write is
  never overwritten.
- The first turn of a new conversation read every message the client
  sent before its own as history, though the conversation held none, so
  a client could put words in the assistant's or a tool's mouth. A
  conversation that does not exist yet holds nothing before the message
  being sent, so that message is now all the model reads, all that is
  stored and what the title comes from, as on every later turn with the
  transport's own persistence.
- Provider metadata a client put on a user message's text or data part
  reached the provider as that part's options (an Anthropic cache
  breakpoint, for one), and was stored with the message. A user
  message's parts now lose their provider metadata the way file parts
  already did; an assistant's keep theirs.

### Upgrading

`intelligo upgrade --check` lists the maintenance route (template
1.4.0). An app that added the route before this release adds the two
steps by hand, as `intelligo add maintenance` now writes them.

A browser client that called the admin plugin's user writes
(`authClient.admin.createUser` and the rest listed under Changed) calls
them from the server through `auth.api` instead. Run `intelligo sync chat`
for the `saveMessageAsArtifact` action and the page that calls it.

## [1.2.4] — 2026-10-21

### Fixed

- `property-list` rendered an element that a server component passed as
  a value — a link, a badge — as React's internal fields laid out like a
  record. Such an element reaches the client as a lazy reference, and
  `PropertyValue` now renders it as itself.

## [1.2.3] — 2026-10-20

### Added

- Three registry primitives for a product's console, installed with
  `shadcn add @intelligo/<name>`:
  - `data-table`: a list the server pages, sorts and filters — rows with
    a pinned header and keyboard steps (↑ ↓, Enter, Space), a toolbar
    with search, facet filters and a column and density menu, removable
    filter chips and pagination. It is controlled: every change is a
    callback, so the product decides how list state reaches the server
    (usually the URL).
  - `record-panel`: one record opened in a sheet beside its list, with
    previous and next (the arrow keys, or J and K), a link to its full
    page, actions and a pinned footer.
  - `property-list`: a record's fields as label and value. Dates,
    numbers, lists and nested records are formatted for a reader rather
    than shown as JSON, and empty fields fold behind a toggle.
- Their copy comes in through a `labels` prop with English defaults, as
  the other primitives take theirs.

## [1.2.2] — 2026-10-18

1.2.1 was set on main but never published: its release commit failed CI
on formatting. 1.2.2 is that release.

### Added

- `setConversationSharing("public" | "workspace" | "off")` in
  `@intelligo-dev/core` chooses who a share link opens for. `public`
  (the default) is unchanged; `workspace` opens a link only for members
  of the conversation's workspace; `off` hides the share dialog and
  refuses to share (`sharing_off`). The public read honours it on the
  server.
- Invitations carry a product's own fields: `inviteMember` takes
  `productFields`, accepting the invitation copies them to the new
  membership, and `memberProductFields` reads them back.
- `isImpersonating(session)` in `@intelligo-dev/auth`.
- The chat config takes `linkHosts`, and `Markdown` takes
  `linkPrefixes`: a product that names them links only to those hosts,
  and other links show as text. `MarkdownLink` is the confirming link a
  `components.a` override falls back to.
- `DOCUMENT_LIMITS` bounds a saved document's id, title, content and
  kept versions.

### Changed

- Production refuses to start without an email provider: set
  `RESEND_API_KEY` or `LOOPS_API_KEY`, or choose `EMAIL_PROVIDER=console`
  explicitly.
- A chat opened with `?query=` puts the text in the composer instead of
  sending it. A same-origin handoff still sends.
- For a persisted conversation, the model reads the stored transcript:
  an earlier message the client sends is replaced by the stored message
  with the same id and role. `persist: false`, or a product's own
  `persist`, keeps the old path.
- `hasFeature` answers `false` with `degraded: true` while the feature
  flags cannot be read, instead of falling back to the plan matrix.
- Platform admins list users, read a user, list a user's sessions and
  start or stop impersonating only through the admin console's server
  calls, not the raw auth endpoints.
- Checkout, local payment and credit purchases refuse while an admin is
  acting as the user (`errors.impersonating`).
- Reply links open only http(s), `mailto:` and `tel:` addresses.
- An HTML document preview runs under a content security policy that
  reaches no server, and only `code` documents are previewed as HTML.

### Fixed

- Tokens `prepareMessages` spent are charged when admission then
  refuses the turn.
- A saved document links only the actor's own conversations, and old
  versions beyond the limit are pruned. Too long or foreign input shows
  `actions.invalidArtifact`.
- The prompt sanitizer strips role prefixes, chat-template tokens,
  `[INST]` and prompt tags in any language.
- Links next to citations still confirm before opening.

### Upgrading

Run `intelligo migrate` before deploying:
`0009_invitation_product_fields` adds a nullable `product_fields` jsonb
column to `invitation` and `member`. Nothing is rewritten.

Set `RESEND_API_KEY`, `LOOPS_API_KEY` or `EMAIL_PROVIDER=console` in
production, or the app does not start.

Run `intelligo sync` for every item (`chat`, `chat-share`, `dashboard`,
`pricing`, `payment-poll`, `ai-markdown`, `document-viewer` and
`artifacts` changed). Add the chat keys `actions.invalidArtifact`,
`actions.sharingOff` and `share.descriptionWorkspace`, and the pricing
and payment-poll key `errors.impersonating`, to any locale you own.

## [1.2.0] — 2026-10-08

### Added

- Account deletion with a grace period. Deleting an account schedules it
  for 30 days (`ACCOUNT_DELETION_GRACE_DAYS`); signing in during that
  time leads to a "Restore your account" screen, and afterwards
  `purgeDeletedAccounts`, called from the maintenance route, removes the
  user's private conversations, facts, memories and profile snapshots
  while usage, billing and execution rows stay with the user cleared.
  Deletion is refused while the user is the only owner of a workspace
  other people belong to; workspaces only they belong to are deleted
  with the account and their subscriptions ended.
- Audit trails can be pseudonymized: `eraseUserFromMemoryAudit` and
  `eraseActorFromAuditEvents` clear what the trails hold about a person
  (ids, recorded values, the actor's email) and keep what happened. The
  append-only triggers allow exactly that change.
- `consumeFeatureQuota` in `@intelligo-dev/billing` checks a feature
  quota and counts the use in one statement, so concurrent requests
  cannot exceed the limit.
- Credit purchases are reversed when refunded or disputed:
  `charge.refunded` and `charge.dispute.created` take the refunded or
  disputed share back from the balance, never below zero, as a `credit`
  usage row and a `billing.credit_reversed` audit event.
- `runInBackground` and `setBackgroundTaskRunner`, with
  `nextBackgroundTasks` from `@intelligo-dev/next`: work the framework
  starts without awaiting (auth emails, a new workspace's bootstrap,
  notification emails) keeps running after the response on a serverless
  host.
- The chat upload route takes `upload.rateLimit`, `maxUnclaimedBytes`
  and `admitUpload`, and honours the chat feature gate. The chat route
  takes `maxBodyBytes`.
- `run.progress({ usage })` records a running execution's usage so far,
  and `reconcile()` charges an abandoned run that recorded usage instead
  of releasing its hold.
- `pruneNotifications` removes old read notifications;
  `pruneJobs(before, { failedBefore })` also deletes failed jobs.
- `summarizeExecutions` and `summarizeExecutionsByDay` take an optional
  `userId`.
- intelligo.dev/r keeps every release's items at
  `/r/<version>/<item>.json`, and the site sends a content security
  policy, refuses framing and serves the registry as JSON to any origin.

### Changed

- intelligo.dev/r serves the items of the latest release on npm instead
  of main.
- The usage page follows the caller's role: owners and admins see the
  workspace's usage, spend, quota and trial credit; members see only the
  runs they started.
- Older reply versions are read-only: the composer, edit and regenerate
  return on the latest version, which is the one stored.
- `@intelligo-dev/auth` and `@intelligo-dev/billing` declare `react` as
  a peer dependency, since they send email rendered with React.
- The workspace limit counts the workspaces a user owns, not the ones
  they were invited into. Workspace names cannot contain links, and
  invitations are rate-limited per sender and per workspace.
- The release workflow publishes from a job that runs no install, build
  or test and holds only npm's OIDC identity, in dependency order;
  tagging and the GitHub release run in a job that holds only the write
  token, and point at the release commit. A hand-pushed `v*` tag
  publishes only when it points at the release commit on main.

### Fixed

- A tool-approval continuation resumes the assistant message the model
  wrote. The handler takes the stored message and copies only the
  client's answers onto it: an approval or denial for a call awaiting
  one, under that call's approval id and with the input the model
  proposed, or the output of a tool the client runs. Any other change,
  a call the model never made, or a message stored under another role
  refuses the turn, and the finished reply is persisted from the stored
  message rather than the client's copy. A call that already ran or was
  denied can no longer be approved again.
- A user message carries text, files and `data-*` parts only. A file
  part's `providerReference` and `providerMetadata` are dropped, so the
  model reads the file whose URL was checked; an assistant message's
  file must carry its bytes as a data URL. An elided file is restored
  only from a stored message of the same role, and only when the
  attachment policy still accepts it.
- `upsertMessages` in `@intelligo-dev/core/conversations` no longer
  rewrites a stored message under a different role.
- Usage and money counters no longer overflow: a month's token count and
  Stripe, local-payment and credit-pack amounts are 64-bit.
- Deleting a user or a workspace no longer fails because of the memory
  audit, and deleting a fact no longer keeps its content there.
  Notifications are deleted with their user or workspace.
- `customer.subscription.updated` writes the subscription's current
  state, read back from Stripe, so an older update retried after a newer
  one no longer restores the earlier plan. A local payment refuses to
  sell a plan to a workspace a live Stripe subscription bills
  (`subscription_active`), a days grant after a canceled subscription
  starts from now, and two subscription checkouts started together no
  longer both open a session. Deleting a workspace cancels its
  subscription only once the workspace is gone.
- `hasFeature` no longer caches an answer decided while the database
  could not be read, and its cache drops expired entries.
  `getBillingSettings` throws instead of answering with USD defaults
  when the row has never been read. Settlement treats a usage row in
  another currency as an exhausted allowance. The first quota row for a
  user is created once; `recordFeatureUsage` works on Postgres again.
- A trial's warning and remaining share follow its money grant; trial
  reminders are sent at most 50 per run and retried when the email was
  not sent; a usage or trial notice that could not be delivered is
  retried by the next check. The rate-limit and reservation cleanups
  delete in batches.
- A chat file part is estimated by what the model reads, not its base64,
  so an inline image no longer inflates the admission hold, empties the
  window or inflates a stopped reply's charge. The default window keeps
  the user message an over-budget continued assistant message answers. A
  step the provider fails partway through is charged from what ran.
  `streamTurn` receives stored files as the model sees them.
- The chat route authenticates before reading the body. A first turn
  refused at admission leaves no empty conversation (`turn.conversation`
  is `null` on a first turn, as documented). The share page leaves out a
  failed call's raw input and provider metadata, and no longer carries
  the conversation id. With `persist: false`, uploads are no longer
  swept as unclaimed. `sendWithoutEarlierFiles` keeps the bytes of a
  message no reply answered.
- Editing a message drops it and everything after it on the server,
  including the first message of a conversation or of the loaded page.
  Reopened chat panels and widgets continue from what is stored.
  chat-eve stores a stopped turn's cursor, settles steps finished before
  a failure, closes eve's stream after each turn and reads "Don't allow"
  as a denial. A malformed percent escape in a source URL no longer
  breaks rendering; an attachment can be sent on its own; the dashboard
  prompt no longer travels in the URL.
- `mastra` settles against the admitted model; a differing reported id
  is kept as `metadata.reportedModel`.
- A job claimed in a batch runs once, and a failed status write no
  longer re-runs a handler or stops the batch.
- Requests to the bucket and the email providers time out. An upload
  whose row cannot be written removes its object, and a key the bucket
  keeps refusing no longer holds back other deletions. Request headers
  stay with their own call when two request contexts start at once
  outside Next.
- A shared conversation stops being public when its author leaves the
  workspace or deletes their account. Admins cannot remove themselves
  from a workspace; they leave it.
- `intelligo sync` keeps the app's seams and messages when an install is
  interrupted (under `.intelligo/sync-restore/`), backs up shadcn's own
  files an install replaced, and runs on Windows from a path with a
  space; `intelligo remove` and `intelligo add --force` back up what
  they replace. `intelligo migrate` takes an advisory lock; `migrate
--check` reports an adopted pre-1.0 database as `up_to_date` or
  `pending`. `intelligo doctor` accepts every client-safe framework
  module.
- `getIntegrationHealth` refuses a caller who is not a platform admin.
- Signup's verification link lands on /verify-email; a failed fact
  deletion comes back into the privacy list with the error; plan prices
  show their cents; the pricing, checkout, artifacts and invitation
  error boundaries render `RouteError`; a timed-out QR payment checks
  the same invoice again; the login page confirms a password reset and
  billing settings confirm a credit purchase; the trial banner survives
  storage that throws.
- Accessibility: settings tabs are single links, the onboarding card
  group has a name, paywalled content is inert, a press-and-hold button
  confirms on a screen reader's click, and `Spinner` takes a translated
  `label` and is otherwise decorative.

### Upgrading

Run `intelligo migrate` before deploying:
`0008_wide_counters_kept_ledgers` widens four counters to bigint, keeps
memory-audit and usage rows when a user or workspace is deleted, adds
foreign keys on notifications and eight indexes. Nothing is renamed or
removed; widening a column rewrites its table under a lock, so run it in
a quiet window.

Bind `setBackgroundTaskRunner(nextBackgroundTasks)` in
`lib/intelligo.ts` (app-scaffold 1.22.0 does). Call
`purgeDeletedAccounts` and `pruneNotifications` from the maintenance
route, as the reference app does. Enable `charge.refunded` and
`charge.dispute.created` on the Stripe webhook endpoint.

Run `intelligo sync` for every item. After a release, commit `pnpm sync`
on main so intelligo.dev/r serves it.

## [1.1.2] — 2026-10-07

### Added

- `definePlans` and `forPlans` in `@intelligo-dev/billing/plans` make a
  catalogue's slugs a type: a plan's `slug` must equal its key, and a
  feature matrix or per-plan map that names a plan the catalogue lacks
  (`chat: ["free", "por"]`) fails to compile instead of denying the
  feature at runtime. The scaffold's `lib/plans.ts` uses them.

- Each config seam declares where it runs (`boundaries` in the
  registry's `requires.json`): `client` when the browser bundles it,
  `server` otherwise, derived from the items' imports by an architecture
  test. `intelligo doctor` warns when a client seam imports server code
  (`server-only`, a server `@intelligo-dev/*` module, a Node built-in) or
  reads a non-public environment variable, and the config-seams page says
  which seams the browser bundles.

- `intelligo --version`, `intelligo <command> --help` for one command's
  usage, and documented exit codes: 0 done, 1 a check found problems or
  the command failed, 2 the command was used wrongly (an unknown command
  or a missing argument now exits 2).
- `intelligo doctor` asks the database when `DATABASE_URL` is set (and
  `--offline` is not): whether the framework's and the app's migrations
  are applied, whether pgvector is available, and whether the billing
  row's currency is the one `lib/billing-config.ts` formats. It accepts
  `AUTH_SECRET` as the app does (with a note to rename it), warns about a
  Resend key without `EMAIL_FROM` and, in production, a non-https URL or a
  test Stripe key. Its migrations line now says what it checks: the
  framework chain's integrity, not the database.
- `--json` on `doctor`, `upgrade --check` and `sync --check`, for CI.
- `intelligo upgrade --diff <path>` shows how the app's copy differs from
  the current template, and `upgrade --accept <path>` keeps the app's copy
  and stops reporting it as a conflict until the template changes again.
- `intelligo sync` records each seam's shipped default, and `sync --check`
  reports `seam-changed` when a release changes it (the app's copy is still
  kept); `sync --diff <path>` shows the change. Files an earlier release
  shipped and none of the app's items do now are reported `orphaned`.
- `intelligo remove <item>` deletes the files only that item ships and
  forgets it, keeping its seams; it refuses an item another needs.
- `intelligo sync --force` copies the files it replaces to
  `.intelligo/backup/<time>/` first.
- `executionRefusalResponse(run)` in `@intelligo-dev/next/route`: the chat
  route's answer to a refused execution for any route — 503
  `MODEL_UNAVAILABLE` or `BILLING_NOT_CONFIGURED`, 402 `QUOTA_EXCEEDED`.
  The scaffold's assistant route uses it with `withWorkspace` (template
  1.20.0).
- `assertEnv({ extra })` and `validateEnv({ extra })` check a product's own
  variables beside the framework's; the thrown error names the missing
  variables, and `validateEnv` warns about a pair set by half (OAuth id
  without secret, a Stripe key without its webhook secret, a storage
  bucket without credentials).
- `LOG_LEVEL` sets how much the server logs.
- `clearUpgradeMessages` and `clearActionLabels`, for tests.

### Fixed

- A conversation with an inline image no longer sends the image again
  with every later message. `useChat` sends the whole transcript each
  turn, so a 3 MB image added about 4 MB of base64 to every request
  after it, past a serverless body limit for the rest of the chat. The
  `chat` item's transport uses `sendWithoutEarlierFiles` from
  `@intelligo-dev/chat/client`, which replaces earlier messages' inline
  bytes with a placeholder, and the handler puts the stored file back
  (or drops the part when that message was never stored).
- A conversation opens on its latest 100 messages, with "Show earlier
  messages" for the rest (`loadEarlierMessages`), instead of reading its
  whole transcript on every load. An approval continuation reads the one
  message it checks. `@intelligo-dev/core/conversations` adds
  `getRecentMessages` (a page, oldest first, with `hasEarlier`),
  `getMessage` and `getMessagesByIds`. A turn on a reopened long
  conversation shows the model what the thread holds, windowed as
  before; `turn.history()` still reads everything.
- Registry items name a version range for every npm dependency. The
  build pins each one to the range the registry is developed and tested
  against (its own `package.json`), so an item installs the major it was
  written for rather than whatever is newest that day; `@intelligo-dev/*`
  stays unversioned, since `intelligo create` installed it and `sync`
  refuses another release's pages.
- `intelligo sync` delivers reworded registry copy. Message files kept
  the app's value for every key, so a changed sentence or argument never
  arrived and nothing said so. A sync now records a short hash of each
  message it shipped (`registry.messages` in the manifest): a value the
  app never changed takes the new text, and a key the registry dropped
  goes unless the app reworded it. `sync --check` reports
  `messages-changed` for the app's own wording of a key whose registry
  text changed, and fails with `messages-arguments` when that wording
  uses an ICU argument the registry's text no longer passes. The first
  sync after upgrading records the hashes and changes nothing.
- The scaffold registers per-plan chat request limits (`RATE_LIMITS` in
  `lib/plans.ts`, 10 a minute on free and 60 on pro). It registered
  none, so every plan got the conservative default of 10.
- A key a new release adds arrives in English only, and an app whose
  default locale is not English threw on it until translated: the
  scaffold's `i18n/request.ts` falls back from the locale to the default
  locale to English (app-scaffold template 1.21.0).

- The `pricing` and `billing-settings` pages read `actionRoles` from their
  config seams with `in`, so an app whose `lib/plan-card-config.tsx` or
  `lib/credit-bundle-config.tsx` predates the field — `intelligo sync`
  keeps seams as they are — compiles again. Since 1.1.0 it failed to
  type-check.
- A chat turn holds what it can spend. Admission held one model call
  against a fixed 16K-token prompt, while a turn with tools may call the
  model once per step and a long conversation sends more than 16K; the
  shortfall was forgiven at settlement. `executions.begin` takes a
  `workload` (`inputTokens`, `steps`), `estimateWorstCaseCharge` scales by
  it, and the chat handler passes the prepared prompt's estimate and, for
  an agent with tools, `maxSteps`.
- A chat turn that errors after its first steps is charged for them. The
  stream error released the hold, so every step the provider had already
  billed was free; the finished steps (and a step the provider had begun
  to answer) are now settled.
- Tokens a tool spent on another model are recorded however low the
  balance has run: `executions.begin({ alreadySpent: true })` skips
  admission for work that already happened, and the chat handler uses it
  for that usage, which a refusal used to drop.
- A product's `deriveTitle` runs once the turn is admitted, so a refused
  turn no longer pays a model to name its conversation.
- Two plan grants to one workspace at the same moment — two local
  invoices settled together — both count: grants take turns on a
  per-workspace lock, so the second adds its days to the first's end
  instead of both starting from the same one.
- A job whose handler kills its worker every time stops being reclaimed
  once it has used its attempts, and is recorded `failed`. `drain` takes
  `deadlineMs`: jobs it claimed but had no time to start go back with the
  attempt unspent, reported as `deferred`.
- An execution that receives usage after it was failed — abandoned by the
  stale sweep while it still ran — logs it and records an
  `execution.usage_after_failure` audit event instead of dropping it
  without a trace.
- A local invoice its provider's callback names is asked about again
  even when it was recorded failed, and granted if it was paid after all
  (`settleLocalInvoice({ recheckFailed })`).
- Uploaded files are deleted. Nothing called `listOrphanAttachments`, and
  a deleted workspace or user took its attachment rows with it and left
  the objects in the bucket. The database now queues an object's key
  whenever its row is deleted (`storage_deletions`), and
  `sweepAttachments({ storage, olderThan })` from
  `@intelligo-dev/core/attachments` deletes uploads no conversation
  claimed, then the queued objects; a key leaves the queue only once
  storage has deleted it. The maintenance route runs it when a storage
  adapter is bound (maintenance template 1.3.0).
- Looking up a request's usage by workspace and request id uses an
  index (`usage_records_workspace_request_idx`) instead of scanning the
  workspace's records.

### Security

- The `platform-admin` role keeps only what the console uses of
  Better-Auth's admin plugin — finding users and impersonating one — and
  `/admin/impersonate-user` is closed over HTTP
  (`SERVICE_ONLY_ADMIN_PATHS`): setting roles, passwords and emails,
  banning, deleting and raw impersonation went around the reason and the
  audit event.
- An impersonation's reason is recorded on its `admin.impersonation.started`
  event, and one that the session then refused leaves an
  `admin.impersonation.refused` event instead of a start that never
  happened (`requireAdminOrRefuse` takes `metadata`).
- A promotion from `PLATFORM_ADMIN_EMAILS` is audited
  (`admin.platform_admin.granted`, via the allowlist), and
  `intelligo admin revoke <email>` takes the role away, ends the user's
  sessions and audits it, warning when the allowlist would promote the
  address again. `requirePlatformAdmin` returns `promoted`.
- `@intelligo-dev/admin`'s cross-tenant read models check that a platform
  admin is asking, so a page that forgot `requireAdmin` refuses instead of
  listing every tenant. Calling them outside a request (a script) reads the
  tables directly instead.
- Deleting an account needs a session signed in within the last day and
  refuses an impersonated one (`reauthentication_required`, with a message
  in `profile-settings`).
- Email logs mask the recipient in production and leave the subject out,
  which can carry user-written names.
- Model-written Markdown loads images only from hosts it is given. An
  image URL fetches on render, and a reply steered by what the model read
  could send the reader's address, and anything put in the URL, to any
  server — on a shared chat, for every visitor. The `ai-markdown`
  component's `Markdown` takes `imagePrefixes` (none by default), and the
  `chat` item's `lib/chat-config.tsx` takes `imageHosts` for replies.
- An invitation email's subject no longer carries the inviter's or the
  workspace's name — user-written text in a line signed with the
  product's domain — and the server refuses a display name over 50
  characters or one containing a link, which only the sign-up form did.
- A chat upload with no declared length is read only up to the limit
  instead of buffered whole, and a stored attachment is served inline
  only when it is a kind that runs nothing (raster images, PDF, plain
  text); an uploaded SVG or HTML page downloads instead.
- Deleting a workspace no longer deletes its trial grant: the row stays,
  detached (`trial_credits.workspace_id` is set null), so the per-email
  and per-address trial limits still count it and a deleted workspace is
  not a way to a fresh trial. The expiry sweep expires a detached grant
  and tells nobody.
- Better-Auth counts sign-in, sign-up and reset attempts in the database
  (`rate_limits`) instead of in each process, so several instances, or a
  serverless deployment, share one limit.
- Every audit row keeps its actor's email as it was when the row was
  written (`audit_events.actor_email`, filled by the database), so the
  trail still names someone after the account is deleted, and both audit
  tables refuse `TRUNCATE`.
- A shared conversation's link is a random token rather than its id
  (`conversations.share_token`), and sharing it again after unsharing
  issues a new one, so a link handed out before stops working.
  `getPublicConversation` and `getPublicMessages` take the link's
  segment, and `shareRef(row)` gives it; a conversation shared before
  this release keeps answering to its id until it is shared again.

- Dependencies moved past their published advisories without new
  overrides: Next.js `~16.3.8` (the scaffold's `package.json` too,
  app-scaffold template 1.19.0), and in the lockfile `sharp`, `dompurify`,
  `devalue`, `smol-toml`, `source-map-js`, `http-cache-semantics` and the
  MCP SDK to their patched releases. Two scoped overrides cover what no
  parent allows yet: `katex` `^0.18.2` (held at 0.16 by `@streamdown/math`)
  and `js-yaml@3>argparse` `^2.0.1`, which drops `sprintf-js` (js-yaml 3
  uses argparse only for its command-line binary). `pnpm audit` reports
  one advisory with no release at all: `braces`, reached through shadcn's
  build tooling with patterns the developer writes.

### Changed

- `create` prints the database, migration and admin steps after
  scaffolding. `add` with no feature no longer lists retired ones. `sync`
  records the framework version it installed in the manifest, and refuses
  to install pages for a version other than the installed packages'
  without `--force`. The CLI finds `@intelligo-dev/*` packages the way
  Node does, from the app upward, so a dependency hoisted to a workspace
  root is found and an app's own `packages/core` is not taken for the
  framework's.
- Plan allowances in another currency than the billing row still count
  as none, but the mismatch is logged once instead of every plan reading
  as zero without a word.

### Upgrading

Run `intelligo migrate` before deploying: `0007_schema_hardening` adds
the auth rate-limit table, the audit actor email, share tokens and the
storage deletion queue, and keeps trial grants when a workspace is
deleted. It only adds or loosens, so it can run ahead of the deploy.

Run `intelligo sync` for every item: the items now name dependency
ranges, the chat sends earlier files without their bytes and opens long
conversations on their latest page, and the manifest starts recording
the message hashes later syncs compare against. Allow image hosts for
replies in `lib/chat-config.tsx` (`imageHosts`) if your agent shows
images. `intelligo upgrade --check` lists the scaffold files that
changed (app-scaffold 1.21.0, maintenance 1.3.0): `i18n/request.ts`
falls back to English, `lib/plans.ts` gains `definePlans` and
`RATE_LIMITS` (register them with `registerRateLimits`), and the
maintenance route sweeps uploads; `intelligo upgrade --diff <path>`
shows each change.

A shared conversation's link is now a token. Links handed out before
keep working until the conversation is shared again. Code that called
`getPublicConversation` or `getPublicMessages` with an id passes the
link's segment (`shareRef(row)`).

Platform admins keep only finding users and impersonating through the
console; anything else of Better-Auth's admin plugin is gone from the
role. Deleting an account needs a sign-in from the last day.

## [1.1.1] — 2026-10-07

### Fixed

- The logger writes an `Error` passed in its data as its type, message,
  stack, `code` and `cause` chain. It wrote `{}`, so a logged failure such
  as the scaffold's seeding error carried no detail.
- `settlePendingLocalInvoices` picks its invoices at random rather than
  oldest first, so an invoice that fails to settle on every run (an
  amount the provider disputes, a grant that throws) no longer holds back
  every invoice behind it, and starts no settle after `deadlineMs`
  (default 45 s), reporting the rest as `deferred`.
- The `payment-poll` item's callback route answers `{ ok }` only. It
  returned the settle summary, with each failure's message, to an
  unauthenticated caller.
- The scaffold's assistant route answered every request with 429: its
  stand-in model `example/echo-1` had no registered price, so admission
  refused it as `unknown_model`. The scaffold registers the stand-in at
  no cost, and the route answers a refusal only the deployment can fix
  with 503 and one the workspace can fix by paying with 402, and lets a
  failure other than a refused guard through instead of answering 401.
- The stub chat model refuses to reply in a production build, so a
  deployment that never bound a real model in `lib/chat-model.ts` fails
  loudly instead of billing its users for an echo.
  `INTELLIGO_ALLOW_STUB_MODEL=1`, or `allowInProduction` in code, lets a
  deployment meant to run on it do so.
- Stripe amounts for ISK, UGX and MNT. Stripe takes these in hundredths
  although none are in use, and they were sent as whole units — a charge
  at a hundredth of its price, or refused under Stripe's minimum. Credit
  checkout now converts through the new `toStripeMinor`, and amounts read
  back from Stripe (the payment-failed email, the admin revenue totals)
  through `fromStripeMinor`, both in `@intelligo-dev/core/money`. `toMinor`
  keeps the whole units local payment rails take.
- A Stripe subscription that ended stays ended. A payment failure that
  arrives after `customer.subscription.deleted` no longer marks it
  `past_due` (which kept the paid plan), and the deletion drops the row's
  Stripe id. A plan granted to a workspace whose Stripe subscription
  ended — a local payment, `grantPlan` — now gets its period and lapses,
  instead of being taken for one Stripe still bills.
- Quota admission no longer needs a second database connection inside its
  transaction. A billing settings cache miss read the settings through the
  shared pool while the transaction held its connection, so a pool full of
  admissions waited on each other forever. The settings are read first.
- The database pool waits at most 15 seconds for a connection, so an
  exhausted pool fails requests instead of hanging the process, and logs
  an idle connection the server dropped instead of letting the unhandled
  error end the process. `DATABASE_POOL_MAX` sizes it (default 10).
- A chat turn stopped mid-reply is charged for the step that was running.
  The finished steps were the only usage settled, so a reply stopped
  before its first step finished — every one-step turn — settled at
  zero while the provider billed it. The step in flight is now estimated
  from its prompt and what it had streamed.

### Security

- Better-Auth's organization endpoints that the team and workspace
  services wrap (create, update, delete, invite, accept, reject, cancel,
  remove, update role, leave) answer 404 over HTTP. Called directly they
  skipped the plan's member and workspace limits and the
  `beforeDeleteWorkspace` hook that cancels the subscription. The
  services, and `set-active` from the workspace switcher, are unaffected.
  A product that called these through `authClient.organization` calls the
  services instead.
- A password reset ends every session that was open before it
  (`revokeSessionsOnPasswordReset`).
- `AUTH_IP_HEADERS` and `AUTH_TRUSTED_PROXIES` tell the auth rate limiter
  where the client address is: without them, an app behind more than one
  proxy resolved no address and put every client in one bucket.
- The scaffold's `next.config.mjs` sends `frame-ancestors 'none'`,
  `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` and
  `Strict-Transport-Security` on every response. An existing app adds the
  `headers()` block to its own config (`intelligo upgrade --check` shows
  the template changed).

### Changed

- A workspace that is its owner's only one cannot be deleted, and no one
  can leave their only workspace (`last_workspace` from the workspace and
  team services, with messages in `workspace-settings` and
  `team-settings`). With none left, the next page created a new personal
  workspace, and with it a new start for whatever the product grants one.

### Upgrading

Run `intelligo sync team-settings workspace-settings app-shell payment-poll
chat` for the new error messages, the callback route and the seam notes. Copy
the `headers()` block from the scaffold's `next.config.mjs` into your own.
A production deployment that runs on the stub chat model sets
`INTELLIGO_ALLOW_STUB_MODEL=1`; one behind more than one proxy sets
`AUTH_IP_HEADERS` / `AUTH_TRUSTED_PROXIES`. Code that called Better-Auth's
organization endpoints from the browser (`authClient.organization.*`,
other than `setActive`) calls the team and workspace services instead.

## [1.1.0] — 2026-10-06

### Added

- `actionRoles` on the `pricing` item's `lib/plan-card-config.tsx` and the
  `billing-settings` item's `lib/credit-bundle-config.tsx`: the workspace
  roles shown a plan's or a bundle's other ways to pay (default
  `["owner"]`). Bind it to `paymentPollConfig.payerRoles` so the pages
  offer the QR payment to the roles its server action accepts.
- `PaymentProvider.callbackResponse({ settled })`: the answer a provider
  expects to its callback. The `payment-poll` item's callback route returns
  it when the provider has one, and its JSON summary otherwise.

### Changed

- `PricingContent`, `PlanCard` and `CreditBundles` take the caller's `role`
  instead of a `canCheckout` flag. Card checkout stays owner-only; an
  admin or member sees the bundles on billing settings when
  `actionRoles` includes their role.
- A local invoice is recorded before its provider is asked. `openLocalInvoice`
  writes the `payments` row as `opening`, hands its id to
  `createPayment` as the new `paymentId` parameter, and fills in the
  provider's `invoice_id` and `expires_at` from the answer; a provider that
  refuses leaves the row `failed`. A provider can use `paymentId` as its
  merchant-side invoice number or in its callback URL, and
  `invoiceIdFromCallback` may return either id.
- An invoice's expiry is kept and acted on. `settleLocalInvoice` cancels an
  invoice the provider still reports unpaid `LOCAL_INVOICE_EXPIRY_GRACE_MS`
  (15 minutes) after its `expiresAt` and marks it failed, and
  `settlePendingLocalInvoices` keeps settling an invoice with a recorded
  expiry until then rather than only for a day after it was opened.
- A local invoice keeps what it was sold for. `openLocalInvoice` takes the
  offer's `grant` and stores it in the new `payments.grant_terms`, and
  `settleLocalInvoice` applies that grant rather than asking `fulfil`,
  which now decides only for an invoice opened without one. An offer
  changed or removed after the invoice was opened no longer changes or
  blocks what a paid invoice grants. The `payment-poll` item's
  `startLocalPayment` passes the grant.
- `Payment.invoiceId` (the `payments` row type) is `string | null`: a row
  is `opening`, with no invoice id yet, while its provider is asked. Code
  that reads `payments` directly checks for it.
- Migrations `0005_local_invoice_expiry` (`payments.invoice_id` nullable,
  `payments.expires_at` added) and `0006_local_invoice_grant`
  (`payments.grant_terms` added). Nothing is renamed or removed, so
  `intelligo migrate` can run ahead of the deploy.

### Upgrading

Run `intelligo migrate`, then `intelligo sync pricing billing-settings
payment-poll` to take the new pages and route; bind `actionRoles` in
`lib/plan-card-config.tsx` and `lib/credit-bundle-config.tsx` if a role
other than the owner pays locally.

## [1.0.1] — 2026-10-06

### Fixed

- The `auth-login` item's `returnPath` validates the post-sign-in
  destination more strictly and returns the path resolved against the
  site. Re-sync `auth-login`.
- In the chat's `inline` attachment mode a file part must be a `data:`
  URL; any other URL is refused as `attachmentRejected`. `stored` mode
  is unchanged.

## [1.0.0] — 2026-09-27

### Added

- `intelligo admin grant <email>`: makes a signed-up user a platform admin
  by writing `users.role`, and records an `admin.platform_admin.granted`
  audit event in the same transaction. With `NODE_ENV=production` it
  refuses unless `--force` is passed. `PLATFORM_ADMIN_EMAILS` counts only
  a verified address, which a development setup without an email provider
  never has.
- A granted plan can end. `grantPlan({ …, endsAt })` or `{ …, days }`
  records the grant's period (`days` counts from the end of a running
  grant of the same plan, so renewals stack), and a local payment's plan
  grant takes `days` too: `{ plan: slug, days: 30 }`. Without either, a
  grant has no end, as before, and clears an end an earlier grant left.
  `GrantPlanResult` carries `endsAt`. On a workspace Stripe bills, the
  plan moves and the period stays Stripe's.
- `processExpiredPlanGrants()` in `@intelligo-dev/billing` returns every
  lapsed grant to the free plan, audited as `billing.plan_grant.expired`,
  and the `maintenance` template (1.2.0) runs it after trial expiry.
  A one-time QR payment therefore no longer grants its plan forever.
- Local invoices settle without the buyer's tab. `settlePendingLocalInvoices`
  in `@intelligo-dev/billing` settles every unfulfilled invoice opened in
  the last day, or the one a provider's callback names, each against the
  workspace that recorded it and by asking the provider — a callback's
  body is never taken as payment. `PaymentProvider` gains an optional
  `invoiceIdFromCallback(request)`; the mock reads `?invoice=`. The
  `payment-poll` item ships `app/api/payments/local/settle/route.ts`
  (schedule it with `CRON_SECRET`, beside maintenance) and
  `app/api/webhooks/local-payment/route.ts` (the provider's callback URL),
  both granting through the new `lib/local-payment-grant.ts`, which the
  poll action now uses too.
- `withCronSecret(handler)` in `@intelligo-dev/next/route`: 401 without
  `Authorization: Bearer $CRON_SECRET`, 403 to everyone while the secret
  is unset or shorter than 32 characters.
- `@intelligo-dev/core/storage/s3`: a `StorageAdapter` for any
  S3-compatible bucket — AWS S3, Cloudflare R2, MinIO. `createS3Storage`
  takes the bucket, region, keys and an optional `endpoint` and
  `pathStyle`, and signs with Signature Version 4 over `fetch` and Web
  Crypto, so it adds no dependency; `s3StorageFromEnv()` builds
  one from `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`,
  `STORAGE_SECRET_ACCESS_KEY`, `STORAGE_REGION` and `STORAGE_ENDPOINT`, or
  returns null without a bucket. The storage port's example no longer
  names an adapter that did not exist.

### Changed

- The scaffold's `i18n/request.ts` lays a locale's messages over the
  default locale's: a namespace or key a locale has not translated yet
  renders in the default language instead of throwing, so a locale can
  be translated a namespace at a time. `intelligo sync --check` still
  reports what is behind. `app-scaffold` 1.16.0.
- `intelligo migrate --check` also checks the app's own chain: the
  migrations `drizzle-kit generate` wrote to `./drizzle` against what
  `drizzle-kit migrate` recorded in `drizzle.__app_migrations`. A pending
  or unknown app migration exits 1, so the scaffold's `db:check` deploy
  gate no longer passes with the app's schema behind. `--json` carries it
  as `app` (`null` when the app owns no chain); `state` still describes
  the framework's chain and `exitCode` covers both.
- Outside production, the console email provider logs the links a message
  carries (`verificationUrl`, `resetUrl`, …) beside its recipient and
  subject, so an address can be verified and a password reset without an
  email provider.

### Fixed

- `@intelligo-dev/core`'s `db` maps a column declared without a name to
  snake_case, as the scaffold's `drizzle.config.ts` does: a consumer table
  written `workspaceId: text()` is queried as `workspace_id`, the column
  drizzle-kit generated. The framework's own columns are all named, so
  their SQL is unchanged.
- The `chat` item's `lib/chat-server-config.ts` shows Mastra's
  `handleChatStream` with `version: "v7"`, the stream AI SDK 7 reads.
- The `usage` item's chart renders the same scale on server and client.
  `UsagePage` formats the axis labels in compact notation and passes them
  down (`UsageChart` takes `max` and `scaleLabels`), as the trial banner
  does: Node's and a browser's ICU spell compact numbers differently for
  many locales, which React reported as a hydration mismatch. An
  architecture test now refuses compact notation in any client component
  an item ships.
- `intelligo create` inside a pnpm workspace no longer gives the app a
  package name another package has: `create apps/app --name Acme` in a
  workspace whose root is `acme` names the app `@acme/app` (the root's
  scope or name, then the directory). The page title and billing product
  still come from `--name`. The package name is its own template variable,
  `__PACKAGE_NAME__` (`app-scaffold` 1.17.0); an app recorded before it
  reads as named `__APP_NAME__`, so its `package.json` stays current.
- `intelligo doctor` warns when the app's package name is also another
  workspace package's — `pnpm --filter` and `workspace:*` resolve only one.

## [1.0.0-beta.15] — 2026-09-25

### Added

- A fixed price per unit of work: `executions.begin({ …, price })` holds
  exactly the price, `complete()` charges it (a `fixed_charge` usage row),
  `fail()` releases it, and `reconcile()` settles a stuck run at it. The
  price is a typed input of the lifecycle — `EntitlementRequest.price` and
  `UsageSettlement.price` in `@intelligo-dev/executions`, kept on the
  execution as `price_micros` — which the billing ports honour.
  `estimateQuota`/`reserveQuota` take `{ amount }`; `recordFixedCharge`
  settles one.
- `refundCharge(workspaceId, requestId, { reason, amount?, actorId? })` and
  `creditWorkspace(workspaceId, amount, { reason, requestId, actorId? })` in
  `@intelligo-dev/billing`: credit to the top-up balance, visible in the
  ledger, as a `credit` usage row with a negative charge and as a
  `billing.refund`/`billing.credit` audit event — not as an execution. One
  refund per charge; concurrent calls with one key credit once. Both throw
  `ChargeError` for an amount the ledger cannot take.
- `checkRateLimit(subject, { limit, windowMs, endpoint })`: any subject (a
  hashed IP) over any window of whole seconds, aligned to the Unix epoch in
  UTC. The three-argument form is unchanged.
- `creditBundleOffer(bundle)`: a credit bundle as the offer the
  `lib/local-payment.ts` seam returns, grant and price as `Money`.
- `intelligo create --name <name>`: the project name — package name,
  billing product, page title — when it is not the directory's.
- `intelligo create --name <name>`: the project's name when it is not the
  directory's; its slug becomes the package name, the billing product and
  the default page title.
- The scaffold writes a `.gitignore`. Under pnpm, an app outside any
  workspace also gets the `pnpm-standalone` feature: a `pnpm-workspace.yaml`
  that declines the dependency build scripts pnpm 11 stops the install over
  (10 warns) and allows the shadcn CLI's `pnpm add` at the root, and an
  `.npmrc` saying the same to pnpm 9. `intelligo add pnpm-standalone` refuses
  inside a workspace member. The consumer smoke installs with these settings.
- The scaffold's `next.config.mjs` fills in env variables from the enclosing
  pnpm workspace's `.env.local` and `.env` when `create` made the app as a
  member of one (`__WORKSPACE_ROOT__`, decided by the rule `doctor` and
  `migrate` use); the reference app uses it unchanged.
- `intelligo doctor` accepts a composition root that calls
  `setDefaultProductSlug()`, warns when `INTELLIGO_BILLING_PRODUCT` names
  another product than the root (the root wins at runtime), and warns about
  a vitest config whose runner resolves from nowhere above the app.
- `shellConfig.onboardingRedirect` in the `app-shell` item's
  `lib/shell-config.tsx` seam: where a user who has not finished
  onboarding is sent, or `false` for a product without an onboarding
  step (the layout then skips the query). A seam written before the
  field existed compiles unchanged and keeps `/onboarding`. The path must
  be outside `(app)`, or the layout redirects to itself.
- A plan card can offer the QR payment rail. The `pricing` item ships a
  `lib/plan-card-config.tsx` seam whose `actions` component renders under
  the checkout button of every plan the caller can buy, with the plan, the
  interval, the shown price and the plan's name; it is empty by default.
  The `payment-poll` item ships `LocalPaymentButton`, which opens
  `LocalPaymentModal` for one reference and refreshes the page once paid.
  Binding the button in the seam offers QR payment on the pricing page
  without editing an installed file, and the pricing item still installs
  without payment-poll.
- The `chat` item's sidebar history no longer logs Base UI's "expected a
  native <button>" console error on every authenticated page: its
  new-chat `Button` renders a `Link` and now passes
  `nativeButton={false}`. `tests/architecture/design-system.test.ts`
  fails when a native-button Base UI component (`Button`, or a dialog,
  sheet, popover, menu or select trigger/close) renders a `Link` or a
  non-button element without `nativeButton`.
- The `billing-settings` item's `lib/credit-bundle-config.tsx` seam: other
  ways to buy a credit bundle render under its button (`actions`, which the
  `payment-poll` item's `LocalPaymentButton` binds to), and `cardCheckout:
false` hides the card button for a deployment without Stripe. The
  `payment-poll` item's `lib/local-payment.ts` shows how to price a bundle.
- The `billing-settings` item's `lib/credit-bundle-config.tsx` seam: other
  ways to buy a credit bundle render under its button (`actions`, which the
  `payment-poll` item's `LocalPaymentButton` binds to), and `cardCheckout:
false` hides the card button. The seams' examples sell a bundle through
  the QR rail only when it is priced in `CURRENCY`, under a `credits:`
  reference that cannot read as a plan slug.
- `PaymentProvider.currency` in `@intelligo-dev/billing/payment`: a
  provider registered with its currency refuses, before it is asked, a
  local invoice priced in another — `createPayment` takes bare minor units,
  so a price in the wrong currency was read as the provider's.

### Changed

- Migration `0004_usage_subjects` is additive — the previous release's
  code keeps working on the migrated database — and **must run before the
  deploy**: this release writes `executions.price_micros` and
  `rate_limit_entries.window_seconds`. `usage_records.user_id` becomes
  nullable and `rate_limit_entries` drops its foreign key to `organization`.
- A custom `ExecutionPorts.settleUsage` must honour the new
  `UsageSettlement.price`: one that ignores it charges a fixed-price run for
  its tokens. With both a `price` and a `model`, the price wins for the hold
  and the charge; the usage row still records the model, tokens and provider
  cost.
- `begin` with a `requestId` an earlier attempt used — a refused one
  included — throws `ExecutionError` with code `request_id_taken` instead of
  the database's unique violation, after releasing the hold.
- **Breaking:** `RecordUsageParams.userId` and the admin's
  `UsageByUserRow.userId` are `string | null`.
- `getUsageSummary`'s per-model breakdown and the admin's `getUsageByModel`
  count work that ran on a model, fixed-price runs included, and leave
  credits out; its per-agent and daily counts leave credits out too.
  `monthly_usage.request_count` counts fixed-price runs, and their tokens
  count toward `tokens_used` and the token totals. `listUsageRecords` names
  each row's `type` and audits the charge of token-priced rows only;
  `getUsageByUser` leaves credits out.
- `intelligo add app-scaffold` wrote `__APP_NAME__`, `__APP_SLUG__` and
  `__INTELLIGO_DEP__` unreplaced; `add` now refuses any feature whose
  placeholders only `create` fills, before writing anything.
- **Breaking:** every command refuses a flag it does not know
  (`sync --chek` used to apply); a script passing flags a command never
  read now exits 2. `--help` prints the usage from any command, and `sync`
  takes item names comma-separated as `create --items` does.
- `intelligo create .` works in a directory that holds only `.git`.
- `create` records the chosen items in `intelligo.manifest.json` before
  installing, and `sync` treats a file the scaffold wrote and nobody edited
  as the registry's to replace, so a bare `intelligo sync` finishes a
  declined or failed install.
- `intelligo add` re-generates a feature with the values it was first
  generated with, so `add app-scaffold` works in an app `create` made.
- The scaffold's `dev` and `start` scripts no longer pin port 3000.
- Unset optional env variables are one boot warning, not one each.
- `intelligo add admin-page` (template 1.2.0) writes a page styled with
  the app's tokens instead of inline `system-ui`, shows integration
  health and operations beside the overview, answers a caller who is not
  a platform admin with the app's 404, and renders each screen whose read
  fails as unavailable instead of failing the page. Its header says where a
  product adds its own sections; the consumer smoke builds it.

### Fixed

- `intelligo add app-scaffold` in an app `create` did not make wrote
  `__APP_NAME__`, `__APP_SLUG__` and `__INTELLIGO_DEP__` unreplaced; `add`
  refuses a feature whose placeholders it cannot fill, before writing.
- `app-scaffold` changed under template version 1.14.0, so the upgrade
  check showed a changed template with no newer version; it is 1.15.0,
  and a test pins each template version to its content.
- The scaffold's `transpilePackages` names `@intelligo-dev/jobs`, and its
  comment no longer says the packages ship TypeScript source.
- `intelligo create .` works in a directory that holds only `.git`.
- Every command refuses a flag it does not know (`sync --chek` used to
  apply), `--help` works on each, and `sync` takes item names
  comma-separated as `create --items` does.
- `create` records the chosen items in `intelligo.manifest.json` before
  installing, so a bare `intelligo sync` installs them after a declined
  or failed install.
- The scaffold's `dev` and `start` scripts no longer pin port 3000.
- Unset optional env variables are one boot warning, not one each.
- A run with no user failed settlement on the `usage_records.user_id`
  foreign key: the billing ports passed `""` where no user existed.
- `cleanupExpiredReservations` compared a local-time `Date` with a naive
  UTC column, and `cleanupRateLimitEntries` now compares in UTC too.
- **Breaking:** the `payment-poll` item's `startLocalPayment` let any
  workspace member open an invoice, so a member could change the
  workspace's plan through the QR rail that card checkout keeps to owners.
  It now requires one of `paymentPollConfig.payerRoles` (`["owner"]`, also
  when a config written before the field has none).
- `pnpm app:regenerate` installed pages from the CLI's bundled registry
  when one was left over from another checkout; it now refreshes that copy
  from the registry it just built.
- **`intelligo doctor`, `migrate` and `upgrade` read the workspace root's env
  files.** An app inside a pnpm workspace whose database URL lives in the
  repository root's `.env` was reported as missing `DATABASE_URL` and
  `BETTER_AUTH_SECRET` although it booted. `loadAppEnv` now also loads the
  enclosing workspace root's `.env.local` and `.env`, below the app's own files
  and the shell.
- The `trial-banner` item renders the same credit counts on the server
  and in the browser. It formatted them with compact notation inside
  the client component, so Node's ICU spelled them during SSR and the
  browser's at hydration; for locales where the two disagree, React
  reported a hydration mismatch and regenerated the tree.
  `TrialBannerContainer` now formats the counts on the server and
  `TrialBanner` takes them as strings (`creditsRemaining`,
  `initialCredits`). An app that renders `TrialBanner` directly passes
  formatted strings instead of numbers.
- **`intelligo doctor` no longer requires a feature key only a seam names.**
  `requires.json` derived an item's `features` from every file it ships,
  config seams included, so the `chat` item required `"chat"` in
  `lib/plans.ts` because its default `lib/chat-server-config.ts` gates on
  it — an error for an app that owns that seam and gates on another key.
  `features` now comes from the files `intelligo sync` overwrites only
  (the `chat` item declares none), and doctor instead warns when an app's
  own copy of a seam names a literal `featureKey` `lib/plans.ts` does not
  register.

## [1.0.0-beta.14] — 2026-09-24

### Added

- `intelligo sync [items…]` keeps installed registry pages the
  registry's. It installs each item with `shadcn add --overwrite` from
  the registry bundled with the CLI — the pages of the same release as
  the packages — in `requires.json` order, puts the item's seams back,
  merges message files key by key (the app's copy wins), and records
  each installed file's hash in `intelligo.manifest.json`. It refuses to
  overwrite a hand-edited file without `--force`. `intelligo sync
--check` installs nothing and exits 1 on any file that is missing,
  edited, outdated or lacks registry message keys. An existing app
  overwrite a hand-edited file without `--force`.
  `intelligo sync --check` installs nothing and exits 1 on any file that
  is missing, edited, outdated or lacks registry message keys. An existing app
  adopts it by naming its items once.
- `@intelligo-dev/cli` ships the built registry (`templates/registry`).
- `requires.json` names every item's `seams`: the files an item ships
  once for the deployment to own. The site's config-seams page, the
  reference-app drift test and `sync` read them from there.
- `createBillingExecutions()` / `billingExecutionPorts()` in
  `@intelligo-dev/billing`: the execution boundary bound to the quota
  engine, which every composition root used to copy. The scaffold uses it.
- `grantPlan({ workspaceId, planSlug, reason, actorId })` in
  `@intelligo-dev/billing`: a plan as a product decision (a reward, a
  grant), without writing `subscriptions` directly. Stripe state is left
  alone.
- `applyRate(cost, rate)` in `@intelligo-dev/executions/pricing`:
  `chargeFor`'s arithmetic over a recorded cost, for audits.
- `@intelligo-dev/admin`: `getProviderCostTotal`, `getUsageByModel`,
  `getUsageByUser`, `getPlanDistribution`, `listUsageRecords` (each
  record's charge audited with `applyRate`). Amounts are `Money`.
- `profile.setPreferredLanguage(locale)` in `@intelligo-dev/auth`, and
  the `profile-settings` item's `updatePreferredLanguage` action,
  checked against `routing.locales`.
- `turn.state` in `@intelligo-dev/chat`: a `Map` that lives for one
  request and is shared by every seam that receives the turn
  (`resolveAgent`, `prepareMessages`, tools, `streamTurn`, `persist`,
  `onTurn`), so what one seam reads the next can reuse.
- `turn.addUsage(usage, { model, capability })`: tokens a tool spent on
  another registered model are summed per model and recorded as that
  model's own execution (`capability` `"chat.embedding"` for an embedding
  model, `parentExecutionId` in its metadata) when the turn settles or
  fails. Without `model`, or with the turn's own, usage folds into the
  turn as before. An unregistered `model` throws `UnknownModelError` at
  the call.
- `ModelPricing.kind` (`"chat" | "embedding"`, default chat) and
  `modelKind()` in `@intelligo-dev/executions/pricing`. Admission for an
  embedding model holds only the input budget.
- `DEFAULT_MODELS` prices three embedding models:
  `openai/text-embedding-3-small` ($0.02/M input tokens),
  `openai/text-embedding-3-large` ($0.13/M) and
  `google/gemini-embedding-001` ($0.15/M).
- `saveProfileSnapshot(actor, input)` in `@intelligo-dev/core/identity`:
  stores a synthesized profile in `user_profile_snapshots`, one row per
  user per workspace, bumping `version` atomically and writing a
  `snapshot` audit row in the same transaction.
- A "Skip to content" link, visible only when focused, is the first
  focusable element of the `app-shell`, `auth-login` and `onboarding`
  layouts; each wraps its page in a `main#main-content` landmark
  (`tabIndex={-1}`) and carries the copy as `skipToContent`.
- The `notifications` item ships a new seam, `lib/notification-types.tsx`:
  a map from a product's notification `type` to its `{ icon, className }`,
  empty by default and consulted before the built-in types.
  `workspace_invitation` notifications get their own icon.
- Plan copy is translatable. A deployment names each plan's `name`,
  `description` and `features` per locale in a `plans` message namespace
  (`messages/<locale>/plans.json`, keyed by plan slug); the `pricing`,
  `billing-settings` and `usage` items read it through the pricing
  item's `lib/plan-copy.ts` and fall back to the catalogue's strings for
  any key a locale leaves out. The pricing item ships an empty
  `messages/en/plans.json`.
- `@intelligo-dev/next` ships the transport toolkit: `ActionResult<T>`,
  the `{ success, data } | { success, error }` shape a Server Action
  returns, and the `./route` subpath's Route Handler guards `withAuth`,
  `withWorkspace` and `withRole(roles, …)`, which resolve the caller
  through `requireAuth` / `requireWorkspace` / `requireRole` and answer
  a failed check as JSON (`401` unauthenticated, `403` no workspace or
  forbidden) without catching anything the handler throws.
- `openLocalInvoice({ workspaceId, userId, reference, price })` and
  `settleLocalInvoice({ invoiceId, workspaceId, fulfil })` in
  `@intelligo-dev/billing`: a QR-and-poll payment through the registered
  `PaymentProvider`, recorded in the new `payments` table at the price
  the server decided. Settling asks the provider that issued the
  invoice; a paid one is marked fulfilled and its grant (`{ plan }` or
  `{ credits: Money }`) applied in one transaction, once however many
  polls see it. Another workspace's invoice is `payment_not_found`; a
  paid amount other than the invoiced one is `payment_mismatch`.
  `getPaymentProviderFor(mode)` and `currentPaymentMode()` resolve the
  provider an invoice was opened with.
- `@intelligo-dev/core`: the `payments` table (migration
  `0003_local_payments`; `intelligo migrate` applies it).
- `getRevenue()` in `@intelligo-dev/admin`: gross revenue per currency
  as `Money[]` — every paid Stripe invoice, every paid one-time Stripe
  checkout (a delayed method by its `async_payment_succeeded`), and
  every paid local invoice. A subscription's checkout is counted
  through its first invoice, not twice; refunds and fees are not
  subtracted.
- `intelligo sync --check` reports `locale-behind`: for every locale
  in `i18n/routing.ts` besides `en`, each shipped namespace's
  `messages/<locale>/<item>.json` is compared with the app's English
  file on disk, and a missing file or missing keys fail the check with
  the keys named.
- `intelligo add vitest`: a `vitest.config.ts` with the `@` alias, a
  `server-only` stub at `tests/stubs/server-only.ts`, and
  `test.server.deps.inline` for the `@intelligo-dev/*` packages, whose
  compiled ESM imports `server-only` where a Vite alias cannot reach it
  otherwise. It prints the devDependency and script to add. A feature in
  `templates/manifest.json` can now carry `nextSteps`, printed by `add`.
- Docs: a "Testing your app" guide, and `docs/migrations/1.0.0-beta.14.md`
  — the upgrade from `1.0.0-beta.6`, in the order it is executed,
  including the features that left the framework and where each now
  lives in the app.

### Changed

- `NotificationType` in `@intelligo-dev/core/notifications` is open:
  `BuiltInNotificationType | (string & {})`, so a product creates its
  own notification types without a cast. `BuiltInNotificationType` names
  the framework's own.
- **Breaking:** `getBillingOverview()` returns `planName: null` for a
  workspace with no plan instead of the English `"Free"`; `planSlug`
  stays `"free"`. The `billing-settings` item renders its own translated
  `freePlan` label.
- Every registry item's actions type their results with
  `ActionResult` from `@intelligo-dev/next` and declare the package; the
  item-specific names (`ProfileActionResult`, `TeamActionResult`, …)
  remain as aliases. `InvitationActionResult`'s success carries
  `data: undefined` like the others.

- `apps/app` is regenerated with `intelligo sync` instead of a
  hand-written `shadcn add` loop.
- The reference app's web-search tool reports its tokens against the
  model it ran on, so a turn on another model no longer prices them at
  the turn's rate.

### Fixed

- `@intelligo-dev/auth`'s invite schema uses `{ message }` instead of
  zod 4's `{ error }`, which zod 3 — still inside the peer range —
  ignored. An architecture test keeps zod-4-only params out of packages
  whose peer range admits zod 3.
- The `payment-poll` item's seam `lib/local-payment.ts` answers one
  question: `priceLocalPayment(reference)` returns `{ price, grant }`
  (or null for a reference not sold this way). It replaces
  `createLocalPayment` and `checkLocalPaymentStatus`; the item's actions
  call `openLocalInvoice` / `settleLocalInvoice` themselves, and resolve
  the caller's workspace with `requireWorkspace`. An installed seam
  keeps compiling only once it exports `priceLocalPayment`.

- A local (QR-and-poll) payment that completed granted nothing and was
  recorded nowhere: `pollLocalPayment` reported `paid` and the modal
  called a client-side `onPaid`, so what was bought depended on the
  browser. The grant now happens on the server when a poll sees the
  invoice paid, and the payment is a `payments` row.
- The composition-root concept page says why composing once in
  `instrumentation.ts` is enough: registries live on `globalThis` per
  process, so no module needs an "ensure composed" import; the Edge
  runtime is its own scope and composes separately.
- `intelligo create` installs the pages it offers through
  `intelligo sync`: one `shadcn add` per item, dependencies first, from the
  registry bundled with the CLI rather than the hosted one, recorded in
  `intelligo.manifest.json`. A failure leaves a known set installed and
  prints the sync to re-run.
- `intelligo create` inside a pnpm workspace that includes the new app
  runs the dependency install from the workspace root instead of
  starting a nested lockfile in the app.
- Scaffold files a registry install replaces (`app/globals.css`,
  `components/shell/theme-provider.tsx`, `lib/utils.ts`…) move to the
  `app-scaffold` entry's `handedOver` list, so `upgrade --check` stops
  reporting them `customized` and `add app-scaffold` leaves them alone.

- `intelligo doctor` reads what an app exports the way the compiler
  would: comments are stripped before matching, `export type` /
  `export interface`, `export { a as b }` and `export { x } from "…"`
  count, and `export * from "…"` is followed into the module it
  resolves to (relative, `@/`, or a package through node resolution
  from the app root) — one it cannot read is a warning, not an error.
  Feature keys match `key:` or `"key":` only outside comments, and a
  `lib/plans.ts` that re-exports its catalogue from a workspace package
  is checked against that package's file.
- `intelligo migrate`, `migrate --check` and the core migrations README
  no longer tell a database that ran part of the pre-1.0 chain to finish
  it with `@intelligo-dev/core@1.0.0-beta.7`, a version that was never
  published. The messages name the migrations it has not run (also
  `legacyMissing` in `--json`), say that `1.0.0-beta.6` ships the chain
  only through `0042`, and point at the README's three ways forward:
  apply the missing SQL from your own copy, bring the schema to the
  baseline and record it, or start from the baseline.

## [1.0.0-beta.13] — 2026-09-21

The first version on npm since `1.0.0-beta.6`. `1.0.0-beta.7` to
`1.0.0-beta.12` were versioned but never published, and their sections
below are part of this release. The code is `1.0.0-beta.10`'s.

### Fixed

- The release's consumer check installs registry items under pnpm 9: the
  app it scaffolds accepts `pnpm add` at its root. `1.0.0-beta.12`
  stopped there.

## [1.0.0-beta.12] — 2026-09-21

Versioned but never published; it reached npm as `1.0.0-beta.13`.

### Fixed

- The release workflow runs the packed CLI with the dependencies its
  manifest declares; `1.0.0-beta.11` stopped where `create` imports its
  prompt library from a tarball extracted without them.

## [1.0.0-beta.11] — 2026-09-21

Versioned but never published; it reached npm as `1.0.0-beta.13`.

### Fixed

- A release from a hand-pushed `v*` tag runs: the release workflow's test
  step receives the vocabulary list the publishability test requires on
  a push build. `1.0.0-beta.10` stopped there.

## [1.0.0-beta.10] — 2026-09-21

Versioned but never published; it reached npm as `1.0.0-beta.13`.
`1.0.0-beta.7`, `1.0.0-beta.8` and `1.0.0-beta.9` were not published
either — the public repository's CI lacked a secret, so no release ran.
The code is `1.0.0-beta.9`'s; what this version adds is how the
packages present themselves.

### Changed

- Every package's README shows the package in use: a working call, what
  it guarantees, and the peers and tables it needs. Each opens with the
  manifest's description and links its page on `intelligo.dev/docs`,
  which is also the package's npm homepage.
- `@intelligo-dev/core`'s README lists `/attachments` and `/storage`,
  and the environment check.

### Fixed

- `@intelligo-dev/billing` no longer calls `Array.prototype.at`, which
  the ES2020 library the packages compile against does not declare.

## [1.0.0-beta.9] — 2026-09-20

Versioned but never published; it reached npm as `1.0.0-beta.13`.
`1.0.0-beta.7` and `1.0.0-beta.8` were not published either: their
sections below belong with this one, which is what the tree became
while their releases were failing. The repository is now public at
`intelligo-dev/intelligo`.

### Breaking

- **Auth guards throw `AuthGuardError`** with a `code`
  (`unauthenticated`, `no_workspace`, `forbidden`);
  `requireWorkspace()` with no session is `unauthenticated`.
  `requireFeature` throws `FeatureNotAvailableError`.
- **An unregistered model id is an outage, not a paywall:** chat answers
  503 `MODEL_UNAVAILABLE` instead of 402 `QUOTA_EXCEEDED`.
- **The workspace bootstrap is set from the composition root** with
  `setWorkspaceCreatedHandler`, and runs for the workspace signup
  creates; the app-shell layout no longer passes it.
- `deleteWorkspace` takes a `beforeDeleteWorkspace` port
  (`cancelWorkspaceSubscription` is billing's binding);
  `checkRateLimit` takes a bucket.
- `migrate` refuses an unknown flag instead of applying.
- `finance_events.claimed_at` (migration `0002`): run
  `intelligo migrate`.

### Added

- `turn.addUsage()` on the chat turn: a tool that calls a model itself
  hands over its tokens, and the turn settles them with its own.
- `intelligo create` asks which pages to install and installs them with
  the shadcn CLI once approved (`--items`, `--all`, `--yes`,
  `--no-install` for scripts).
- The team page can leave a workspace and transfer it.
- `updateBillingSettings()` changes rate, margin or currency after first
  boot; `ensurePlanRows()` writes the plans table from the registered
  catalogue.
- `doctor` checks model ids, secret strength and a localhost app URL in
  production; `migrate --check --json` names the database's state.
- One radius scale on a 0.5rem radius; `ai-markdown` loads maths and
  diagram support only when a reply has them.

### Fixed

- **Money.** Settlement is idempotent per request under the workspace
  lock, so `reconcile()` cannot charge twice; a client that disconnects
  is still charged; a turn is charged on the model admission priced;
  provider cost and margin are exact integer micros. Entitlement
  follows the subscription's status and Stripe price; a Stripe event is
  marked processed only after its handlers succeed, behind a claim
  lease; a canceled subscription is never reopened by a late event;
  delayed payments settle a credit purchase once.
- **Tenancy.** Request headers are scoped with AsyncLocalStorage — the
  shared slot handed one caller's cookie to concurrent requests.
  `PLATFORM_ADMIN_EMAILS` promotes only a verified address;
  impersonation checks both caller and target; pending invitations
  count as seats.
- **Chat.** A refused turn keeps the reply it would have regenerated;
  an approval must match the tool call the model proposed; client
  system messages are refused; uploads over the limit are refused
  before their body is read.
- **Jobs.** A failing job stops at `maxAttempts`; a job abandoned
  mid-run is claimed again.
- **A new app works end to end:** the composition root seeds the plan
  and billing-settings rows before the first request and retries a
  failed seed; the scaffold registers team seat limits, declares its
  peers, and has a tsconfig `next dev` does not rewrite.
- Installed pages keep the reader's work (onboarding saves the last
  step, invitations survive sign-in), and show translated errors.

### Changed

- Every package's `repository`, `homepage` and `bugs` point at
  `github.com/intelligo-dev/intelligo`.
- core and chat no longer peer zod, admin no longer peers react-dom,
  billing no longer depends on next or tsx.
- A release publishes only from its own release commit, after an app
  scaffolded outside the monorepo from the packed tarballs installs
  every registry item, type-checks, builds and boots.

## [1.0.0-beta.8] — 2026-09-18

The framework's schema becomes one baseline that describes structure and
nothing else, and the interface moves the way its AI parts always did.

### Breaking

- **The migration chain is one baseline.** `@intelligo-dev/core` ships
  `0000_baseline` in place of the 48 migrations that grew before 1.0, and
  `0001_reconcile_chain_built_databases`. Nothing is seeded any more: no
  document types, no billing row.
  - **Upgrading a database that ran the old chain:** run
    `intelligo migrate`. It recognises the old chain by its hashes
    (`legacy-chain.json`), records the baseline as applied without
    running it, and applies `0001`, which brings the few places where the
    old chain and the schema disagreed into line (`conversations.metadata`
    to jsonb, the invitation and finance-event foreign keys, three
    indexes). A database that ran only part of the old chain is refused:
    finish it with `1.0.0-beta.7` first.
- **Tables the framework no longer owns** are gone from the schema and
  from new databases: `competitions`, `competition_entries`,
  `shared_reports`, `user_profiles`, `ee_audit_chain`, `image_tools`,
  `image_generations`, `knowledge_articles`, `knowledge_documents`,
  `knowledge_chunks`, `document_types`, `suggestions`, `referral_codes`,
  `referrals`, `rag_documents` and `pending_extractions`, with the
  `agents.product_type` and `documents.type_id` columns. No framework
  code read them. An adopted database keeps them untouched; a product
  that uses them declares them in its own schema and migrations.
- **Billing is USD until a deployment says otherwise.** Schema defaults
  and the fallbacks in `getBillingSettings` are USD at 1.0; the old
  tugrik defaults are gone. `ensureBillingSettingsRow(config)` now
  replaces the row the old chain seeded (MNT at 3450, 4×) with the
  composition root's configuration; any other existing row is still
  left alone.
- The primitives animate with `motion/react` (ADR-0018): popover,
  dropdown menu, select, tooltip, dialog, alert dialog and sheet keep a
  controlled root internally, so their exit plays; installing one now
  installs `@intelligo/ai-motion` and `motion`. The API is unchanged.
- The `app-shell` item runs on `ai-sidebar` instead of the stock shadcn
  sidebar, and the chat history follows. `shell-config` and
  `nav-config` keep their shape.

### Added

- Registry items `popover-morph`, `select-morph`, `morphing-modal`,
  `notification-stack`, `animated-list`, `otp-input`, `file-upload`,
  `expandable-tabs` and `hold-action-button`.
- The chat renders replies in `ai-streaming-response`, the working line
  in `ai-reasoning-text`, running subagents with `ai-agent-progress`,
  and ships `FileDiffCard` and `ImageGenerationCard` tool renderers.
- Pages stagger in, the notification bell stacks unread notifications,
  deleting a workspace is held rather than clicked, onboarding steps
  slide.

### Fixed

- `intelligo migrate`, `doctor` and `upgrade` read the app's `.env.local`
  and `.env`, so the quickstart's `pnpm db:migrate` works as written.
- A scaffolded app has a root page: signed in to the dashboard,
  otherwise to login.
- Email verification is required exactly when an email provider is
  configured; production without one warns instead of locking every
  new account out.
- A scaffolded app loads Geist; every surface used to fall back to the
  system face.
- `resetMonthlyQuota` names the deployment's currency instead of relying
  on a column default.

### Changed

- Comments say what the code does, or why; history, tracker ids and
  provenance are gone from the source, and the licences of adapted
  registry code live in `packages/registry/LICENSES.md`.
- Install commands name `@beta`; `engines` is `node >=22.14`; the stripe
  peer range includes 22.

## [1.0.0-beta.7] — 2026-09-16

The chat at ChatGPT level on one runtime seam, one design
system, and a framework that no longer speaks one product's
language.

### Breaking

- The `chat` item is rewritten: `components/chat/chat-panel.tsx` becomes
  `chat-thread.tsx` (`ChatThread`, with page / panel / widget variants),
  `lib/chat-renderers.tsx` entries are `{ component, label, canvas }`
  with the full action set (`sendMessage`, `addToolResult`,
  `addToolApprovalResponse`, `openCanvas`, `closeCanvas`), and the item
  depends on shadcn's `questionnaire`, `resizable`, `sheet`,
  `hover-card` and `command`, on `motion`, Streamdown's math and
  mermaid plugins and the canvas editors. Reinstall it.
- `@intelligo-dev/chat`: `ChatTurnContext` gains `write` and
  `updateMetadata` (a custom `agent.tools` function receives them);
  `model.resolve` is optional when `streamTurn` is set; a continuation
  body must name the assistant message it continues; an edited turn
  trims the persisted path it replaces.
- `@intelligo-dev/core`: migration `0043_attachments` (stored
  attachments); `listConversations` projects `metadata`.
- `app-shell`: the shell is one screen tall and `main` scrolls inside
  it. A shell that grew with its page scrolled the window, which left
  the chat composer below the fold and the transcript with nothing to
  scroll; a page that relied on the window scrolling now scrolls `main`.
- `chat`: the page no longer renders its own history column. History
  lives in the shell's sidebar — bind `ChatHistory` as `sidebarContent`
  in `lib/shell-config.tsx`.
- Registry T3: `ai-task`, `ai-approval`, `ai-chain-of-thought`,
  `ai-sources`, `ai-inline-citation`, `ai-image` and `ai-tool` are
  removed — `ai-todo-list`, `ai-tool-approval` / `ai-approval-card`,
  `ai-agent-activity`, `ai-citations`, a plain image and
  `ai-tool-result` replace them; the `chat` item no longer depends on
  shadcn's `bubble`, `message`, `message-scroller` or `questionnaire`.
- **Money is micros with the currency attached.** Every
  amount in a public type is now `Money` from `@intelligo-dev/core/money`
  — micros (millionths of a major unit) plus an ISO code — because a
  bare number whose unit lived in a field name is what showed one
  Gemini Flash turn as "$15" on the usage page, and what let a $5
  credit pack grant 100,000 units of a currency nobody had named.
  - `executions`: ports and `ExecutionRun` gain `estimated` / `charged`
    beside the deprecated `estimatedMnt` / `chargedMnt`;
    `summarizeExecutions` and `summarizeExecutionsByDay` return
    `charged: Money[]`, one entry per currency, rather than summing
    two currencies into one number. `providerCost`, `chargeFor`,
    `estimateWorstCaseCharge`, `DEFAULT_MARGIN_BP` and
    `PROVIDER_CURRENCY` are added; `calculateChargedMnt`,
    `estimateWorstCaseChargedMnt` and `DEFAULT_USD_TO_MNT_RATE` are
    deprecated and go next release.
  - `billing`: `ResolvedBillingSettings` is a `BillingRate`
    (`currency`, `usdRateMicros`, `marginBp`), and
    `ensureBillingSettingsRow` takes it — a deployment declares what it
    bills in, and there is no default exchange rate.
    `SettlementOutcome` and `QuotaCheckResult` gain typed amounts,
    `PlanConfig.monthlyAllowance` replaces `limits.monthlyCreditMnt`,
    and `CreditBundle` is `{ grant, price }`: what the workspace
    receives and what the buyer pays, in their own currencies. Stripe
    is charged in the price's currency, and the webhook refuses to
    credit a grant the ledger is not denominated in.
  - `admin`: `chargedMnt24h` → `charged24h: Money[]`.
  - Migration **0044** adds micros and currency columns across the
    billing and execution tables and backfills existing rows as MNT at
    ×1,000,000. Run `intelligo migrate` before deploying this release.
    The old columns are still written and read; a later release drops
    them.
- Registry: `chat` and `artifacts` now draw documents through one
  `@intelligo/document-viewer` item, and `artifacts` no longer depends
  on `@intelligo/ai-code-block`. Reinstall both. `DocumentActions`
  gains required `title` and `kind` props — a download has to know
  what it is saving.
- `app-shell` ships `TimeZoneCookie`, which records the reader's IANA
  zone, and the CLI scaffold's `i18n/request.ts` returns it as
  next-intl's `timeZone`. Reinstall `app-shell` and take the scaffold
  change; without them every date on every page stays UTC.
- `@intelligo-dev/core`: `DocumentListItem` gains
  `conversationId: string | null`, read from the row's `metadata`.
  Harmless to read — but anything that _constructs_ one (a test double,
  a preview fixture) has to supply it.
- **Migration 0045 drops the money columns 0044 replaced**, and with
  them the last of the surface that named an amount after a currency.
  `credit_balances`, `credit_purchases`, `finance_events`,
  `credit_reservations`, `usage_records`, `monthly_usage`,
  `trial_credits` and `executions` lose their `*_mnt` columns, the
  legacy cents columns that predated even those, and
  `billing_settings.usd_to_mnt_rate` / `margin_multiplier_bp`.
  - **The deploy order is the reverse of 0044.** That migration was
    additive, so it ran first; this one is destructive, so deploy the
    code that has stopped writing these columns and _then_ migrate.
    Running it under the old code breaks inserts immediately —
    `credit_reservations.estimated_mnt` was NOT NULL with no default.
    The migration refuses to run at all if 0044 has not: `DROP COLUMN
IF EXISTS` would otherwise delete amounts nothing had copied.
  - Not dropped: `trial_credits.initial_credits`, `credits_used` and
    `credits_remaining`. Those count tokens rather than money, 0044
    never replaced them, and retiring them would change what a trial
    _is_ rather than what it is denominated in.
  - `executions`: `calculateCost`, `calculateChargedMnt`,
    `estimateWorstCaseChargedMnt`, `DEFAULT_BILLING_MARGIN`,
    `DEFAULT_USD_TO_MNT_RATE` and `ChargedAmount` are gone —
    `providerCost`, `chargeFor`, `estimateWorstCaseCharge` and
    `DEFAULT_MARGIN_BP` replace them, and the 65% gross-margin floor is
    pinned against the new constant. `EntitlementDecision.estimatedMnt`
    and `SettlementResult.chargedMnt` are gone; bind `estimated` and
    return `charged`. `summarizeExecutions` and
    `summarizeExecutionsByDay` no longer report `chargedMnt`.
  - `billing`: `ResolvedBillingSettings` is exactly a `BillingRate`;
    `QuotaCheckResult` and `SettlementOutcome` lose their `*Mnt`
    fields; `PlanLimits.monthlyCreditMnt` and `getPlanMonthlyCreditMnt`
    are gone (declare `PlanConfig.monthlyAllowance`, and an allowance
    in a currency the settings row does not name now reads as zero
    rather than being silently converted); `TrialConfig.initialCreditsMnt`
    becomes `grant: Money | null`; `hasActiveTrialMnt` becomes
    `getActiveTrialGrant`; `formatPrice` is gone. Admission and
    settlement do their arithmetic on amounts now, where the split used
    to be decided in whole tugrik and the typed values derived from it
    by ratio. `getQuotaThresholds` also returns `usedMicros` and
    `limitMicros`, so the quota email reads them from the one place
    that computes them.
  - `admin`: `chargedMnt24h` is gone; read `charged24h`.
  - Registry: `usage`'s `UsagePeriodSummary` and `UsageRecord` lose
    `chargedAmount`, `dashboard`'s `PlanSummary` loses
    `chargedThisMonth`, and `billing-settings` renders the top-up
    balance as an amount — `getBillingOverview` returns
    `creditBalance: Money | null` and `CreditBundles` takes
    `currentBalance` where it took a count of "credits". Reinstall the
    three items.
  - `tests/architecture/money-migration.test.ts` keeps the shape from
    coming back: no schema column named for a currency, and no
    identifier ending in `Mnt` in a published package.
- **The framework stops speaking one product's language.** A public
  framework greeted every consumer in Mongolian, and the publishability
  rule that should have caught it matches a list of private names with
  no language check at all. `@intelligo-dev/billing` loses `referral.ts`
  — a named growth program exported as public API, whose
  `grantReferralUpgrade` also picked a workspace with `.limit(1)` and no
  `ORDER BY` — along with `generation-quota.ts`, an image quota for a
  route that does not exist here whose limit function returned 0 for
  every plan, and the dead `seed-plans.ts`. `PlanConfig` drops the
  required `descriptionMn` and `featuresMn`; `checkFeatureQuota` returns
  `nearingLimit: boolean` where it returned a `warning` string it
  composed itself, because the sentence belongs to whoever owns the
  voice. `@intelligo-dev/core`'s nine email templates lose their
  `locale?: "en" | "mn"` prop and its hardcoded branch — `senders.ts`
  never passed a locale, so that branch was unreachable — and
  `BilingualText = { en, mn }` becomes
  `LocalizedText = Record<string, string>` across six JSONB columns. It
  is a `$type`, so no migration.
- `payment-poll`: `startLocalPayment` no longer takes `amount`, and
  `LocalPaymentRequest` no longer carries one. The action forwarded the
  browser's number to the payment provider, three lines under a doc
  comment explaining that this is exactly why the parameter is not in
  the signature. Your binding prices `reference` server-side.
- `@intelligo-dev/core`: `getAttachment`, `getAttachments`,
  `attachToConversation` and `setExtractedText` take the full actor and
  filter `userId` beside `workspaceId`. Conversations are user-private
  and the ids arrive in the request body, so a workspace-only
  scope traded a colleague's attachment id for a signed URL to their
  upload. `deleteAttachment` always filtered both.
- `@intelligo-dev/executions`: `listExecutions` requires `workspaceId`.
  Omitting it applied no filter, so the default reading of the
  executions table was every tenant's rows.
- **A quota row is per (user, workspace).** `user_quotas` carried
  `UNIQUE` on `user_id` alone, so someone who belongs to a paid
  workspace and a free one shared a single row between them: whichever
  wrote last set `plan`, both then read the other's limits, and the
  per-action counters in `usage` were the sum of everything that person
  did anywhere — the free tenant enforcing the paid tenant's allowance,
  every action counted twice. Migration `0046_user_quotas_per_workspace`
  replaces the constraint with a unique `(user_id, workspace_id)`, and
  `recordFeatureUsage` takes `workspaceId` as its second argument.

### Added

- `@intelligo-dev/chat`: **`agent.generation`** — how the model samples
  a turn (temperature, `maxOutputTokens`, `topP`/`topK`, penalties,
  `stopSequences`, `seed`, reasoning effort, `maxRetries`, `headers`,
  `toolChoice`, `prepareStep`, `telemetry`, `experimental_transform`,
  `onStepEnd`). Until now the `streamText` call was a closed literal, so
  setting `temperature` meant taking `streamTurn` and re-implementing
  the whole model call plus its usage promise. It is an allowlist, not a
  pass-through: the options settlement depends on — `abortSignal`,
  `onFinish`/`onEnd`, `onAbort`, `model`, `messages`, `tools`,
  `stopWhen` — stay the transport's, enforced by the type, by a runtime
  filter and by key order in the call. The one-agent `agent` shorthand
  is now derived from `ResolvedAgent`, so `stopWhen`, `activeTools`,
  `modelId`, `maxSteps`, `capability` and `featureKey` no longer require
  writing a whole `resolveAgent`. `ChatGenerationOptions`,
  `ChatAgentConfig` and `ProviderOptions` are exported.
- `@intelligo-dev/chat`: `streamTurn` (a Mastra agent, an eve session
  — the transport keeps auth, gate, admission, persistence and
  settlement), the `data-chat-*` parts vocabulary and `ChatUIMessage`
  on `/client`, `createArtifactWriter`, `models` (allow-list, plan
  gate), `sources`, `messageMetadata`, `cors`, `GET` (204) and
  `OPTIONS`, stored attachments (`createChatUploadHandler`,
  `createChatAttachmentHandler`, signed URLs for the model only),
  `sanitizeForShare`, `recordChatFeedback`, `onTurn.approval` and
  `onTurn.feedback`.
- `@intelligo-dev/core`: the storage port (`setStorageAdapter`,
  `createMemoryStorage`), the `attachments` service,
  `updateConversationMetadata`, `setConversationVisibility`,
  `getPublicConversation`, `getPublicMessages`, `clearVote`,
  `getDocumentVersions`.
- Registry: the `chat` item with edit, regenerate and response versions,
  message actions and feedback, attachments, a model picker, voice,
  slash commands and @ mentions, citations, approvals, tasks, agent
  activity for Mastra parts, a canvas beside the chat (text, code,
  sheet, image; versions; consumer-owned kinds), a sidebar with pinned
  and dated groups, rename, pin, delete with undo and keyboard
  navigation, a share dialog; `chat-panel`, `chat-widget`, `chat-share`
  and `chat-eve` items; T3 parts `ai-branch`, `ai-chain-of-thought`,
  `ai-task`, `ai-approval`, `ai-inline-citation`, `ai-image`,
  `ai-speech-input`, `ai-composer-menu`, `ai-shimmer-text`.
- `tests/architecture/design-system.test.ts`: a file that animates with
  `motion` must read `useReducedMotion`.
- `packages/registry` has a vitest project (the eve mapper, the
  composer's trigger detection).
- `@intelligo-dev/core/money` is finally the module the framework
  denominates in, and gains `displayFractionDigits`: an amount shows
  the currency's own decimals, except when that would render a real
  charge as nothing — one chat turn costs a fraction of a cent, and a
  usage page saying every request cost `$0.00` is worse than one saying
  `$0.0048`.
- Registry: `pricing` ships `lib/format-money.ts`, the one place an
  installed page turns an amount into a string (its decimals come from
  `Intl`, not a currency table). The `usage` and `dashboard` items
  render through it, so a deployment's figures read in the currency it
  actually bills in. `usage`'s action returns `charged` per period and
  per record.
- `packages/core/src/db/__tests__/migration-money.int.test.ts`: the
  0044 backfill converts a tugrik ledger at exactly a million micros to
  the unit, and a second run changes nothing.
- money
  is micros with a currency attached, a deployment declares the one it
  bills in, there is no default exchange rate, and a grant and a price
  are separate amounts.
- `@intelligo-dev/chat`: `agent.providerOptions` (and
  `ResolvedAgent.providerOptions`) reach `streamText` as-is — a thinking
  budget, `includeThoughts` — which is what makes `reasoning: true`
  show a model's thoughts.
- `app-shell`: `shellConfig.sidebarContent`, rendered under the
  navigation (it may be an async server component). `chat`:
  `ChatHistory` and `ChatHistoryNav` for it — recency groups, pinned,
  search, rename, pin, delete with undo, the open conversation
  highlighted from the URL; the first reply of a new conversation
  refreshes it. `ai-message-scroller`: a scroll-to-latest control, and
  `anchor`, which brings the reader back to the end when they send;
  following is decided by scroll direction, so a long smooth scroll or
  content growing under the reader no longer drops it.
- `app-shell`: the header carries an empty `shell-header-slot` a page
  can fill, and its separator is centred. The `chat` item's conversation
  bar (agent, title, rename, share, delete) renders into it, so a
  conversation has one header, not two; the loading skeleton follows.
  The canvas text editor spells out its typography (the theme ships no
  typography plugin, so lists had lost their numbers), and the preview
  rail stays off on a phone.
- `chat`: the agent's work reads as one activity stream. Reasoning and
  the tool calls between the reply's words fold into a single
  `ai-agent-activity` run — live while it works, then one line
  ("Searched the web ▸") — instead of a stack of cards with their JSON
  open. A call with a `query` renders as a search with its results; the
  raw input and output sit under a row the reader opens.
  `lib/message-parts.ts` holds the layout rules (tested).
  `TOOL_RENDERERS` entries gain `activity` and `sources`, `component`
  is optional (a tool without one is a row, a tool with one keeps its
  card), and `label` is finally read. `ai-agent-activity` rows take
  `status` and `details`; `ai-tool-approval` is a lighter card, and a
  decided call joins the stream from the part's own state, so the
  decision survives a reload.
- `chat`: sources read like the sites they are. A `[3]` in the reply
  is an inline pill with the site's favicon and domain (`+2` for
  adjacent markers), previewing its sources on hover, as soon as the
  search behind it settled; a finished reply ends with a favicon stack
  and a count that opens every source in a sheet. Sources come from the
  AI SDK's source parts and from tool outputs (`output.sources`, or a
  renderer's `sources`), numbered by the tool when it numbers them.
  `ai-citations` adds `CitationPill`, `CitationSources` and
  `CitationCard` and depends on `hover-card` and `sheet`. The reference
  app's `webSearch` resolves Google's grounding redirects to the pages
  themselves and numbers its sources across the conversation.
- `chat`: a document reads as a document. One `ArtifactCard` serves the
  tool's card and the streamed part: the kind's glyph, the title, what
  it is ("Code · py"), the whole card opens it, and while it is written
  the last lines arrive under a fade (from the tool's input, or the
  canvas's stream through `ArtifactStreamProvider`); a running document
  tool no longer draws a second card for the part it streams. The
  canvas header is two quiet rows — glyph, title, kind and state with
  expand and close; then a preview/code switch (HTML and SVG render in
  a sandbox), a `‹ 2 / 3 ›` version stepper with restore, copy,
  download, and "Open in Artifacts", which now lands on the document
  (`/artifacts?document=<id>`). The panel no longer draws a double
  border, the reader drags its edge (or uses the arrow keys) to resize
  it, and it can fill the page. `CanvasKind` gains `icon`, `labelKey`,
  `preview`, `previewable` and `extension`; `chat-canvas-config` exports
  `extensionOf`, `languageOf` and `fileNameOf`.
- Registry T3, ported from an MIT-licensed agents set onto Base UI and the token contract: `ai-motion` (easings,
  springs, `Disclosure`, `SwapText`), `ai-message`, `ai-message-bubble`,
  `ai-message-scroller` (reader-aware, preview rail), `ai-todo-list`,
  `ai-agent-activity`, `ai-streaming-response`, `ai-citations`,
  `ai-tool-result`, `ai-file-diff`, `ai-tool-approval`,
  `ai-approval-card`, `ai-image-generation`, `ai-reasoning-text`,
  `ai-agent-progress`, `ai-sidebar`; `ai-code-block` (stable streaming
  rows, focused lines, header), `ai-prompt-input` (one rounded field,
  auto-growing textarea, morphing send/stop) and `ai-shimmer-text`
  (token gradient sweep) are rewritten in place. The `chat` item draws
  turns without avatars — a solid bubble for the reader, plain text for
  the assistant — and scrolls, plans, asks and seeks approval through
  the new parts.
- Registry: the `artifacts` item shows a document the way it was
  written — markdown (math, diagrams) for text, highlighted code with
  line numbers for code, rows for a sheet, the image itself — inside a
  dialog that scrolls instead of spilling; the reference app's
  `saveArtifact` tool takes `kind: "text" | "code"` so the model can
  save source as source.
- Registry: `@intelligo/document-viewer`, the one place a saved
  document is drawn. `chat` and `artifacts` had each grown a copy of
  the extension table and the kind switch, and the copies had drifted:
  the library's had lost `htm` and `svg`, its `languageOf` took
  whatever followed the last dot (so an untitled note was looked up as
  a language), and the two rendered markdown through different plugin
  sets. Exports `DocumentView` and the read-only views, `extensionOf`,
  `languageOf`, `fileNameOf`, `isPreviewableTitle`, `documentKindIcon`
  and `documentKindExtension`. Editing stays with the chat's canvas,
  and each item keeps its own words for a kind.
- Registry: the `artifacts` library leads with the documents. A card
  shows the opening lines (or the image) under a fade instead of a
  title over an empty body, the filters are one segmented control
  carrying counts, and the reader is wide, with the canvas's two-row
  header, a preview/source switch for HTML and SVG, download, and a
  link back to the conversation that wrote it.
- `@intelligo-dev/core`: `saveDocument` takes an optional
  `conversationId`, stored on the row's `metadata`. Every save writes a
  new version, so a known conversation is carried forward — otherwise
  editing a document in the canvas silently unlinked it from its chat.
- `@intelligo-dev/core/request-context`: `resolveTimeZone(value)` — an
  IANA zone arrives from a browser cookie, so it is caller input:
  anything this runtime does not know becomes `UTC`.
- `@intelligo-dev/executions`: `summarizeExecutionsByDay` takes
  `{ timeZone }`, defaulting to UTC, so existing callers are unchanged.
- Tests: `queries-timezone.int.test.ts` (UTC, New York and Ulaanbaatar
  split the same three rows three different ways, against real
  Postgres) and documents integration tests for the conversation link
  surviving a new version.

### Fixed

- **`ResolvedAgent.activeTools` had done nothing since the AI SDK 7
  upgrade.** The SDK dropped the `experimental_` prefix in 7.0 and the
  transport kept passing `experimental_activeTools` — a key the
  compiler accepts inside a conditional spread and `streamText` drops
  into its rest parameter, so it failed silently rather than loudly. An
  agent that named a subset of its tools ran with all of them. If you
  set `activeTools`, it now takes effect; the transport's tests assert
  the model is offered only the named tools.
- The usage page rendered "Usage unavailable" for every workspace.
  Drizzle inlines a `sql` fragment once per clause, so binding the time
  zone turned one grouped expression into three different placeholders
  and Postgres refused the grouping; the query groups by ordinal now.
- Days were bucketed in UTC, so anyone east of it saw a chart that
  ended yesterday and their late-evening turns filed on the day before.
  `started_at AT TIME ZONE $zone` does not convert a naive timestamp —
  it declares it — so the pair `AT TIME ZONE 'UTC' AT TIME ZONE $zone`
  is what reads the stored instant where the reader sits, and the
  period window is computed in that zone too.
- The usage chart's date labels disagreed between the server and the
  browser whenever they sat in different zones, which React reports as
  a hydration mismatch. The day string is already the reader's calendar
  day, so it is parsed and formatted as UTC rather than projected
  through a zone a second time.
- The dashboard composer painted only its pill, so while the page
  scrolled the plan card and the shortcut row showed through the band
  around it. Starter cards were fixed at `h-28`, which put a one-line
  suggestion in a tall empty box, and the resume pill wrapped into a
  block on a phone.
- `privacy-settings` was written as a standalone page and kept its own
  container and a second `h1` inside the settings shell, so the tab was
  narrower than its siblings and titled twice; `profile-settings` was
  the only other tab constraining its own width.
- The notifications list titled itself in every variant, so the page
  read "Notifications" twice, one line apart. Only the bell dropdown
  names itself now.
- Pricing: the interval switch stretched across the content column as
  two large tabs, the plan grid was hard-coded to three columns (two
  plans hung against the left edge), and "Current plan" was a disabled
  default fill, which reads as the page's primary action greyed out.
- The workspace URL helper printed the stored slug back instead of the
  address it produces, and did not follow what was typed.
- The team owner's role badge was the solid primary fill, which in a
  table of members reads as an alert rather than as a role.
- The artifact reader rendered at 384px however wide it asked to be.
  `DialogContent`'s classes end with `sm:max-w-sm`, and tailwind-merge
  keeps an unprefixed `max-w-*` beside it as a different variant group,
  so the responsive rule won above 640px — which is also why the
  previous `max-w-2xl` never applied.
- **`@intelligo-dev/chat` did not resolve from npm at 1.0.0-beta.6.**
  `publishConfig.exports` replaces `exports` wholesale at publish time,
  and core's copy was missing `./attachments` and `./storage`. Both
  resolve in the workspace, neither resolved from the tarball, and
  nothing looked — the workspace never reads `publishConfig`. The
  architecture suite now asserts the two maps agree.
- Stripe's credit branch granted before checking `payment_status`.
  Delayed-notification methods fire `checkout.session.completed` while
  the money is still in flight; `async_payment_succeeded` is the event
  that says it arrived.
- Two unauthenticated remote-code-execution advisories: `next` moves to
  `~16.3.5`, since 16.2.x is affected and both are patched in 16.3.3.
  Floors also rise for `sharp`, `nodemailer`, `browserslist`,
  `baseline-browser-mapping`, `@humanfs/node` and
  `postcss-selector-parser`, each scoped to the major already in the
  tree. `pnpm audit` goes from ten advisories to one.
- `main` had not type-checked since the money slice: the site's credit
  card still passed `currentCredits` to a component that had taken a
  typed `currentBalance` since that commit. The formatting gate was
  failing on 106 files, and `packages/registry/base/ui/` now joins the
  prettierignore beside the installed copies it is the source of —
  formatting one side of that pair breaks the reference app's
  byte-for-byte check.
- The migration chain is frozen at 47 rather than 44. The unmanaged
  database the freeze was written for holds no data, so the baseline it
  waited on protects nothing, and every push had been failing that step.
- Documentation that stated counts the tree contradicts: the README
  claimed twenty-five page families and listed nineteen of
  twenty-eight, the site hardcoded the one registry count `pnpm sync`
  does not generate, and `architecture.astro` listed ten ADRs beside
  the "15 decisions" the same page rendered.
- Stripe's success and cancel URLs were built from the `Host` header,
  which is whatever the client sent. A forged one points the
  post-payment redirect — carrying `{CHECKOUT_SESSION_ID}` — at another
  domain. `NEXT_PUBLIC_APP_URL` is used when it is set, and the header
  stays as the fallback for a deployment that has not set it.
- `getBillingSettings` fell back to the shipped tugrik defaults whenever
  the database read threw, so one transient outage billed a USD
  deployment at an MNT rate for as long as it lasted. An expired reading
  of the real row is still right about the currency, so it prefers that
  and reaches the defaults only when it has never read one.
- The CLI scaffold still wrote `descriptionMn` and `featuresMn` into
  `lib/plans.ts`, which is why a generated app stopped compiling the
  moment those fields left `PlanConfig`.

### Design system

One design system.

#### Breaking

- Registry items require shadcn `base-nova` (Base UI): they compose with
  `render`, not `asChild`, and depend on the `intelligo` token contract.
  See `docs/migrations/design-system.md`.
- `@intelligo-dev/ui` is no longer used by the framework; the admin
  console dropped it.
- The chat item is rebuilt on MessageScroller, Message, Bubble and the T3
  AI parts; its seams keep their names and shapes.

#### Added

- `intelligo.dev/r/intelligo.json`: the `registry:base` preset — base-nova,
  a WCAG AA-checked neutral theme, status, layer and motion tokens.
- T3 AI parts (prompt input, reasoning, tool, code block, sources,
  suggestion, artifact) and T4 patterns (page header, stat card, status
  badge, copy button) as `@intelligo/<name>` registry components.
- `tests/architecture/design-system.test.ts`: authoring rules, the token
  contract on every surface, AA contrast.
- intelligo.dev `/components` and `/blocks`.

#### Changed

- The CLI scaffold writes base-nova, the intelligo tokens and the
  `@intelligo` registry (template 1.11.0).

#### Repository

- The repository is public. Community files: `NOTICE`, `CODE_OF_CONDUCT.md`,
  `SUPPORT.md`, issue and pull request templates, Dependabot.
- Releases publish through npm trusted publishing (OIDC) with provenance,
  only after CI passes on main; the npm token is gone.
  `scripts/npm-maintain.mjs` applies deprecations and the prerelease
  `latest` tag.
- Every package carries a description, keywords, `NOTICE` and its `src`,
  so the published source maps resolve.
- `@intelligo-dev/mastra` bounds its `@mastra/core` peer below 2.

## [1.0.0-beta.6] — 2026-09-13

The release after the layout settled: the chat item binds the transport
package, releases publish themselves, and the last generic piece the
first product still carried — the prompt sanitiser — has its home.

### Breaking

- **The `chat` registry item binds `@intelligo-dev/chat`.** Its Route
  Handler is two lines — `createChatHandler(chatServerConfig)` — and
  `lib/chat-server-config.ts` is the transport's `ChatServerConfig`:
  `executions`, `model`, `agent` (or `resolveAgent`), `prepareMessages`,
  `attachments`, `reasoning`, `deriveTitle`, `onTurn`, and a `messages`
  translator bound to this item's `route.*` keys. `lib/chat-model.ts`
  builds its stub from `@intelligo-dev/chat/testing`; `lib/chat-quota.ts`,
  `credit-status-banner.tsx` and `chat-panel.tsx` read the quota shape
  and error codes from `@intelligo-dev/chat/client`. The panel sends
  `agentId` from `chatConfig.agent` so a multi-agent deployment can
  resolve per conversation, and the banner keys its copy on the
  entitlement port's own refusal code rather than the HTTP one. Three
  `route.*` message keys are new: `attachmentRejected`, `notFound`,
  `billingNotConfigured`. Reinstall the item; keep your
  `lib/chat-config.tsx`, `lib/chat-renderers.tsx` and
  `lib/chat-server-config.ts` bindings.

### Added

- **`@intelligo-dev/core/prompt`** — `sanitizeForSystemPrompt()` and
  `detectPromptInjection()`, the sweep routed to core from the
  first product's runtime package: role markers, override phrases and
  obfuscated separators stripped from user-authored text before it is
  concatenated into a system prompt, with the pattern list exported so a
  product extends it rather than re-implements it. Dependency-free, so
  a tool or the chat transport's `prepareMessages` seam can reach it.

### Changed

- **Releases publish themselves.** A release is one commit — every
  published manifest bumped, `CHANGELOG.md` headed with the version's
  section — and merging it to main builds, runs the suite, publishes,
  pushes the tag and creates the GitHub release from that section.
  Deprecations are not part of it: `scripts/npm-deprecations.json` is
  applied by a maintainer running `node scripts/npm-maintain.mjs`, which
  the release workflow cannot do under OIDC. The hand-pushed
  tag still works as a fallback. A version with no changelog section
  does not release: the notes are the one thing a script cannot write.

## [1.0.0-beta.5] — 2026-09-12

The release that makes the package layout something a developer who did
not write it can predict. Three packages fold into subpaths under one
rule, the Next.js adapter becomes the framework's one door to
`next/*`, the page registry becomes a workspace the toolchain owns, and
the chat transport becomes a package — the UI item binds it
in the next release, once this one is on npm.

### Breaking

- **`@intelligo-dev/money` is `@intelligo-dev/core/money`.** The
  amount-plus-currency value object had its own package so that
  `executions/pricing`, a zero-import leaf, could reach it. A
  dependency-free subpath of core has the same property — `core/registry`
  already works that way — and one fewer package to install, version and
  explain. The npm name is deprecated; the API is unchanged.
- **`@intelligo-dev/http` is `@intelligo-dev/core/request-context` plus
  `@intelligo-dev/next`.** The contract — `getRequestHeaders()`,
  `setRequestContextSource()`, `withRequestHeaders()` — is a
  dependency-free subpath of core. The Next.js binding is its own
  package, the framework's one door to `next/*`, and it also mounts
  Better-Auth's route handlers: `@intelligo-dev/auth/next` is
  `@intelligo-dev/next/auth`. One adapter package per host framework is
  what `@sentry/nextjs`, `@clerk/nextjs` and `@payloadcms/next` do, and
  it leaves `auth` importing nothing that is not authentication.
- **`@intelligo-dev/billing-core` folds into `@intelligo-dev/billing`.**
  It existed so plan types could be imported without Stripe or
  `server-only`, and nothing ever imported it without also importing
  `billing`. Subpaths do the same job: `@intelligo-dev/billing/plans`,
  `/plan-registry`, `/payment` and `/quota-types` import neither, and
  an architecture test walks their imports to keep it so. `/plans` and
  `/payment` already existed as re-exports; the other two are new.

### Added

- **`@intelligo-dev/chat`** — the AI-SDK-native chat transport as a
  package: `createChatHandler(config)` returns `{ POST, DELETE }` over
  Web `Request`/`Response`. The registry's `chat` item shipped this as a
  434-line Route Handler consumers install verbatim and may not edit —
  which is a function, not template source. The seams a real product
  had forked the route to get are now config: `resolveAgent`,
  `prepareMessages`, `attachments`, `reasoning`, an async `deriveTitle`,
  `persist`, `onTurn` telemetry and a localised `messages` translator.
  It also persists the user's turn, which the route never did: without
  `originalMessages`, `createUIMessageStream`'s `onFinish` sees only
  the reply. The name was on the dissolved-packages list; this release
  reuses it for the part of the old package that was never UI.

### Changed

- **The page registry is the private workspace `packages/registry`.**
  It was a top-level directory outside every workspace: not in turbo,
  not linted by `pnpm lint`, never type-checked in place. It is now
  `@intelligo-dev/registry` with `private: true` — where a Turborepo
  keeps tooling workspaces — with `build` (shadcn) and `lint` tasks of
  its own. The architecture rules that assumed everything under
  `packages/` ships to npm now read `private`, as `pnpm publish -r`
  already did. Item source, `registry.json` and `requires.json` are
  unchanged; only the path moved.

## [1.0.0-beta.4] — 2026-09-12

The first release aimed at the second product rather than the first.
Every change here answers a defect an audit of the framework and its one
consumer turned up, and most of them are things that are invisible in
this repository and only break in somebody else's.

### Breaking

- **Shared-identity dependencies are peers.** `drizzle-orm`, `zod`,
  `react`, `react-dom`, `better-auth` and `stripe` move from
  `dependencies` to `peerDependencies` across eight packages. Two copies
  of any of them silently breaks a consumer: `instanceof` fails across
  zod copies so the schemas `auth` exports will not validate their data,
  two drizzle copies mean the `organization` table object a package
  references is not the one their query builder sees, two React copies
  throw "invalid hook call", and `Stripe.Event` in
  `createStripeWebhookHandler`'s options is typed against a Stripe the
  consumer does not have. pnpm's hoisting and this repository's
  `overrides` hid all of it.
- **`next` is no longer a peer of `core`, `billing` or `ui`.** None of
  them imports it. Every consumer — including a queue worker, a cron
  runner, or an API that only wanted `core/db` — was made to install
  Next 16, and a product on another framework was locked out for
  nothing.
- **`@intelligo-dev/auth` no longer imports `next/headers`.** Bind a
  request-context source from the composition root:
  `setRequestContextSource(nextRequestContext)`. Without it, anything
  that resolves a session throws `RequestContextUnavailableError` naming
  the two lines that fix it.
- **The model registry is open.** `MODEL_CONFIGS` and
  `MODEL_OUTPUT_BUDGET` are replaced by `registerModel`/`registerModels`
  and `DEFAULT_MODELS`; `ModelId` is `string`. Call
  `registerModels(DEFAULT_MODELS)` from the composition root. Pricing an
  unregistered id now throws instead of guessing.
- **`@intelligo-dev/agents/documents` is removed** (it was already dead;
  use `@intelligo-dev/core/documents`).

### Added

- **`@intelligo-dev/money`** — an amount with its currency attached, in
  micros. Nothing depends on it yet; it is the type the money layer
  moves onto next. Micros rather than minor units because a chat turn on
  a cheap model costs about $0.0019 of provider time, which whole cents
  round with a 35% error.
- **`@intelligo-dev/http`** — where request-scoped headers come from.
  `@intelligo-dev/http/next` is now the only file in the framework that
  imports `next/*`, and an architecture test keeps it that way.
- **`@intelligo-dev/core/registry`** — registries that survive a
  bundler duplicating the module they live in.
- **The `chat` item tells you about credit before you spend it.** A
  server-rendered quota read, a banner for blocked and running-low, and
  a composer that disables while blocked. The one product on this item
  had patched three shipped files to add exactly this.
- **`intelligo doctor` checks that the composition root registers model
  prices**, since a root that does not leaves admission refusing every
  request with `unknown_model`.

### Fixed

- **Every package ships its licence.** `"license": "Apache-2.0"` is
  metadata; §4(a) requires the terms to travel with the distribution,
  and all eleven published tarballs went out without them. They now
  carry a LICENSE and a README, declare `engines`, and no longer ship a
  tsbuildinfo.
- **Registries survive a duplicated module.** Next's server build can
  instantiate a package twice, so the composition root wrote to one copy
  of a registry and the request path read another — silently. The one
  product to hit it saw "No billing product configured" from a page that
  rendered fine, and worked around it with an import side effect
  the framework forbids.
- **Admission refuses an unpriceable model instead of 500ing.** A new
  `unknown_model` refusal code, so a deployment that forgot to register
  a model gets a 402 that says why.
- **`@intelligo-dev/billing-core` is under test at all.** It had no
  vitest project, so it was invisible to `pnpm test` — the package
  holding the plan, feature, trial, seat, rate-limit and payment
  registries.
- **The CLI works on Windows.** `new URL(...).pathname` yields
  `/C:/Users/...`, so `create` and `doctor` could not find their own
  templates.
- **The scaffold writes `proxy.ts`.** Next 16 deprecated the
  `middleware` file convention and says so on every build.
- **Registry: no page redirects from inside a streamed segment.** The
  `auth-login` item shipped a `loading.tsx` for the whole `(auth)` group
  beside a login page that redirects a signed-in user; `onboarding` and
  `checkout` shipped one beside their own redirecting pages. A server
  `redirect()` thrown behind a Suspense boundary arrives mid-stream and
  trips React #310 in `next/link`'s `useOptimistic`, so the page fell
  into its error boundary instead of moving (vercel/next.js#78396). The
  three loading files are gone from the items and the reference app, and
  `tests/architecture/streamed-redirects.test.ts` fails on any page that
  calls `redirect()` under a `loading.tsx`.

## [1.0.0-beta.3] — 2026-08-31

### Fixed

- **Published `dist` imports carry explicit extensions.** tsc emitted
  the sources' extensionless relative specifiers (`./components/button`)
  verbatim, which Next resolves but Node's ESM loader and vitest's
  resolver do not: a consumer's `tsx` script or test importing
  `@intelligo-dev/ui` failed with "Cannot find module …/dist/components/button".
  Every package build now runs `scripts/fix-esm-extensions.mjs` over
  `dist`, and CI fails on an extensionless relative import in any
  built package.

## [1.0.0-beta.2] — 2026-08-31

### Fixed

- **`@intelligo-dev/core`: `sessions.active_organization_id` has a
  migration.** The schema has carried the column since workspace
  switching landed, but no migration created it — every environment
  was provisioned by `db:push`, so a database built from the chain
  refused the first sign-in. Migration 0042 adds it (`IF NOT EXISTS`),
  and a new architecture test (`tests/architecture/migration-drift`)
  fails when a schema column has no migration.

- **`@intelligo-dev/billing`: purchased credits are spendable.** The
  Stripe checkout handler credited the legacy `balance` column;
  admission reads and settlement debits `balance_mnt`, so a customer's
  purchase showed on the billing page and was ignored by enforcement.
  Purchases now land in `balance_mnt` / `total_purchased_mnt`, the
  billing overview reports that column, and a real-database test
  drives purchase → admission.
- **`@intelligo-dev/billing`: one charge, one debit.** `recordTokenUsage`
  incremented the monthly allowance counter _and_ decremented the
  top-up (or trial) balance by the full charge; admission sums both
  pools, so a workspace holding both lost twice the charge per turn.
  Settlement now funds the plan allowance first and sends only the
  remainder to exactly one of trial / top-up; `monthly_usage.charged_mnt`
  is the allowance consumed, `usage_records.charged_mnt` the full
  charge. `recordTokenUsage` returns a `SettlementOutcome`
  (`chargedMnt`, `planMnt`, `topupMnt`, `trialMnt`) which the
  execution row records.
- **`@intelligo-dev/billing`: admission reads balances under the lock.**
  `checkQuota` read the balance snapshot before taking the
  per-workspace advisory lock, so a settlement landing in between let a
  second request pass against funds already consumed. The snapshot is
  now read after the lock, and settlement takes the same lock, so the
  window is closed. `checkQuota` without `requestId` is still a
  read-only estimate.
- **`@intelligo-dev/cli`: `intelligo migrate` applies by content hash, not
  by journal timestamp.** The framework's journal `when` values are not
  monotonic (entries 12–41 were hand-numbered below entry 11), and
  drizzle's migrator applies only entries whose timestamp exceeds the
  last applied row's — so on an already-migrated database a later
  hand-numbered migration was skipped silently while the CLI reported
  it applied. `migrate` now selects exactly the migrations `--check`
  reports pending, runs their statements in one transaction and records
  them in drizzle's own table with the journal's `when`, so records
  from either tool remain interchangeable. The CLI no longer depends
  on `drizzle-orm`.
- **`@intelligo-dev/admin`: impersonation can be stopped.**
  `stopImpersonation` required a platform-admin session, but during
  impersonation the cookie is the target's session; a non-admin target
  never passed, and the admin waited out the 30-minute cap. The stop is
  now authorized by the session's own `impersonatedBy` stamp, which is
  also the actor the audit event records; it refuses a session that is
  not impersonating and one impersonating a different user.
- **`@intelligo-dev/auth`: switching workspaces sticks.**
  `ensureUserWorkspace` set the first-listed workspace active on every
  authenticated render, undoing every switch as soon as the layout
  re-rendered. A valid active workspace is now kept; only a missing or
  stale one is replaced.
- **`chat` registry item: whole-run billing, abort accounting, no
  free turns.** The route read `result.usage` — the last step's usage,
  so a multi-step tool turn was billed for one step — and passed no
  `abortSignal`, so a closed tab ran the model to completion unbilled
  to anyone's benefit and could settle zero tokens as `succeeded`. It
  now captures `totalUsage` from streamText's `onFinish`, aborts the
  model with the request, settles the completed steps on `onAbort`, and
  fails (releasing the hold) if the stream ends without usage.
- **`intelligo create`: a fresh scaffold can chat.** The scaffold's
  feature matrix registered only `assistant`; the `chat` item gates on
  `chat` and an unregistered key is denied, so every message returned 403. `app-scaffold` 1.6.0 registers `chat` for every plan.
- **`intelligo upgrade --check` no longer misreports substituted files.**
  The manifest recorded hashes of placeholder-substituted content while
  the check hashed the raw template, so `package.json` and
  `lib/intelligo.ts` read `outdated` forever and `conflict` the moment
  the composition root was edited. The manifest now records the
  variables a feature was generated with and the check hashes the
  template as it would be written for that app.
- **`@intelligo-dev/core`: Neon deployments get a driver that can run
  transactions.** The client chose `drizzle-orm/neon-http` for any Neon
  URL. That driver has no session, so `db.transaction()` throws — and
  quota admission (advisory lock + reservation) and usage settlement
  are transactions, so every metered request on Neon was refused with
  a driver error. Neon URLs now use `drizzle-orm/neon-serverless`
  (WebSocket; Node 22's global `WebSocket` is picked up automatically),
  and `INTELLIGO_DB_DRIVER=pg | neon-serverless` forces a choice.
  `neon-http` is refused by name. Found by the Phase 1 documentation
  audit; the selection rule is now a pure, tested function.

### Changed

- **The registry is hosted by `apps/site`** at `https://intelligo.dev/r/<item>.json`;
  the GitHub Pages workflow is gone. CI now fails when the site's
  committed copy of the registry drifts from `registry/`.
- **One auth secret name.** `env.ts` required `AUTH_SECRET`, `doctor`
  and the scaffold required `BETTER_AUTH_SECRET`, and `betterAuth()`
  named neither. `BETTER_AUTH_SECRET` is canonical everywhere;
  `AUTH_SECRET` is accepted as a legacy alias with a warning; the auth
  instance passes `secret` explicitly. The scaffold's composition root
  now calls `assertEnv()` once, so a missing `DATABASE_URL` or secret
  fails on the first request rather than inside a handler. A missing
  `CRON_SECRET` is a warning, not a production error — the framework
  ships no cron route; the maintenance route checks it itself.
- **`@intelligo-dev/billing`: `checkQuota` splits into `estimateQuota`
  and `reserveQuota`, and refusals carry a code.** One name meant two
  things depending on an optional argument — a read-only estimate that
  must never gate a run, and an atomic reservation. They are now two
  functions with two result types (`QuotaEstimate` never carries a
  reservation; `QuotaAdmission` always does when allowed). `checkQuota`
  remains as a deprecated wrapper for one release. Every refusal now
  carries `code: "insufficient_credits" | "allowance_depleted" |
"billing_not_configured"` beside the human-readable `reason`; the
  code travels through `EntitlementDecision`, `ExecutionRun` and
  `ExecutionRefusedError.reasonCode`, and both reference routes map it
  the same way (402, or 503 for an unconfigured deployment — the
  assistant route answered 429 before). An unconfigured deployment is
  refused rather than thrown at (`BillingNotConfiguredError`).
- **`@intelligo-dev/auth`: `requireRole` accepts multi-role members** —
  Better-Auth stores roles as a comma-separated string; a member holding
  `owner,admin` was refused by every role gate. `getWorkspaceContext`
  treats a Better-Auth `FORBIDDEN` on the session's active organization
  (a removed member) as "no active workspace" and falls back, instead
  of letting the provider error escape.
- Documentation and comments brought back in line with the code: the
  execution schema/queries now describe `settling` (and its two
  readings); the `settleUsage` port no longer promises retries; stale
  notes claiming `sessions.activeOrganizationId` and the organization
  tables are absent are gone; `validate.ts`/`check-db` recommend
  `intelligo migrate` rather than `db:push`; the README counts
  twenty-five page families and names `intelligo.dev/r` as the hosted
  registry.

### Added

- **`registry/requires.json`** — the machine-readable form of what item
  descriptions said in prose: for every item, the sibling items it
  imports from (install them first), the scaffold files it imports, the
  names the composition root must export, and the feature keys it
  gates on. The architecture suite asserts it matches the code exactly,
  CI derives the install order from it (replacing a hand-ordered
  string), and `intelligo doctor` checks every installed item against a
  bundled, byte-verified copy — including the `chat` item's feature key,
  which used to be a 403 discovered after install.
- **`createStripeWebhookHandler()` in `@intelligo-dev/billing`**, and a
  `POST /api/webhooks/stripe` route in the scaffold and the reference
  app. The framework shipped webhook _handlers_ but no receiver; the
  only implementation lived in a private product, acknowledged a
  throwing handler with 202 (Stripe never retried — the event was
  lost) and wrote its `finance_events` row after the handlers. The
  receiver records the receipt first, claims it with an
  `UPDATE … WHERE processed_at IS NULL` so concurrent duplicates run
  the handlers once, answers 500 on a handler error (Stripe retries)
  and releases the claim, and 400 on a bad signature.
- **`intelligo add maintenance`** — the cron the code's comments
  assumed. A `CRON_SECRET`-gated `GET /api/cron/maintenance` that
  reconciles stale executions through `executions.reconcile`, drops
  expired reservations and rate-limit buckets, expires trials and sends
  their reminders, and prunes week-old jobs; `doctor` errors when the
  route exists without a 32-character `CRON_SECRET`. The reference app
  mounts it. (`app-scaffold` 1.7.0 also adds `@intelligo-dev/jobs`, the
  webhook route, and the secrets to `.env.example`.)
- **`executions.reconcile(executionId, { abandonRunningAfterMs? })`** — a
  way out of `settling`. The lifecycle claimed a row and, if the charge
  threw or the process died before the final status flip, left it
  `settling` forever; `fail()` only moves `running` rows, so nothing
  could finish it. `reconcile` asks the new `findSettlement` port
  whether the ledger already holds the charge (confirming the row if
  so), otherwise re-runs `settleUsage` from the usage the claim now
  records on the row, and — when given a cutoff — fails a `running` row
  the stream abandoned and releases its hold. Every step is the same
  compare-and-swap the lifecycle uses. `@intelligo-dev/billing` exports
  `findSettlementByRequestId`; the reference composition root binds it.
- **`audit_events` is append-only at the database** (migration 0041):
  the same `P0001` trigger `user_memory_audit` has had since 0018, and
  `workspace_id` is `SET NULL` on workspace delete instead of cascading
  — the trail outlives the tenant. Covered by the real-database
  trigger suite.
- **`intelligo migrate`** applies the framework's migration chain with
  drizzle's migrator, into the default records table `migrate --check`
  reads; it refuses a push-provisioned database (tables, no records)
  and a database ahead of the checkout. The scaffold ships a
  `drizzle.config.ts` for the consumer's own chain (`__app_migrations`)
  and `db:generate` / `db:migrate` / `db:check` scripts.
- **`apps/site`** — intelligo.dev, the public site and the hosted page
  registry at `/r`, now lives in this repository; its content is
  generated from the tree by `pnpm --filter site sync`.

## [1.0.0-beta.1] — 2026-08-29

The first public release, published to npm under the `beta` dist-tag
as `@intelligo-dev/*`.

### What ships

- Eleven packages: `core`, `auth`, `billing-core`, `billing`,
  `executions`, `audit`, `jobs`, `mastra`, `admin`, `cli`, `ui` —
  Apache-2.0, ESM, TypeScript strict, each with unit tests and, where
  it touches money or tenancy, real-database integration tests.
- A shadcn-compatible page registry of 26 items, i18n-native and
  installed unmodified.
- A reference application (`apps/app`) that is the registry's canonical
  installed result and CI's proof that a product can be built without
  touching a framework file.
- Ten architecture decision records and the architecture tests that
  enforce them.

### Changed

- **Package scope is `@intelligo-dev`.** Every package, import,
  registry dependency and CLI template moved from `@intelligo/*` to
  `@intelligo-dev/*`.
- `@intelligo-dev/core` ships its migration chain (`src/db/migrations`)
  in the tarball, and the CLI's `doctor` and `migrate --check` resolve
  it from a consumer's `node_modules` as well as from a framework
  checkout.
- The CLI reads its own version from its manifest; `intelligo create`
  emits `^<version>` for the framework dependencies of a scaffolded app.
- `@intelligo-dev/billing` no longer exports `./plugin-adapter`, whose
  source had already been removed.

### Fixed

- `deleteTrailingMessages` deleted the anchor message as well: it
  compared `created_at` against a JS `Date` the driver had truncated to
  milliseconds. The comparison now happens in SQL, and `saveMessages`
  stamps each row of a batch one millisecond apart so "the messages
  after this one" is well defined.
- `exportIdentity` records its own audit row before reading the trail,
  so an export contains the export.

### Infrastructure

- Release workflow: a `v*` tag publishes every package, with the npm
  dist-tag derived from the version (`-beta.N` → `beta`, plain → `latest`).
- Registry workflow: `registry/public` is built and served from GitHub
  Pages, so items install by URL.
- CI runs the real-database service suites in a dedicated job against a
  pushed schema, and the packed-package check caught the stale export
  above.
- Security floors raised through `pnpm.overrides` for `nanoid`, `hono`,
  `@hono/node-server`, `js-yaml` 3 and `ip-address`.

---

## Pre-release history

### [0.15.0] — 2026-08-29 · V2: an application framework and operational platform

Two hundred commits, almost all in the last five days of August,
re-positioned the project from a product monorepo into a framework.
Everything a consumer touches today dates from here.

#### Decisions

- **0001** Intelligo is an application framework and operational
  platform, not a starter kit; the public repository starts from a clean
  commit.
- **0002** The consumer owns the application — routes, pages, AI code,
  product data; Intelligo supplies services, contracts and generated
  source. The `/admin/*` console is the one Intelligo-owned surface.
- **0003** No universal agent, tool, workflow or memory abstraction. AI
  frameworks are used natively; Intelligo records only the execution
  boundary.
- **0004** One PostgreSQL database with exactly one owner per table; the
  credit ledger is canonical.
- **0005** One service layer behind two thin transports (Server Actions,
  Route Handlers); one explicit composition root; import-side-effect
  registration is banned.
- **0006** Public / private / undecided package allowlists, kept in one
  file the audit and the extraction both read.
- **0007** The execution boundary is a lifecycle with ports, not a
  wrapper; terminal transitions are idempotent; unrecorded usage is
  never reported as success.
- **0008** `agents`, `ai` and `chat` dissolve into `executions`, `core`,
  `audit`, `jobs` and consumer source; none is published.
- **0009** Conversation and document persistence are public `core`
  capabilities.
- **0010** Registry items are i18n-native and installed unmodified;
  product variance flows only through consumer-owned config and message
  files.

#### Added

- **`executions`** — `createExecutions(ports)`; `begin(...)` takes the
  workspace, user, capability and model and returns a run handle with
  `complete()` / `fail()`. Ports `checkEntitlement`, `settleUsage`, `releaseHold` are
  optional: unbound, the lifecycle still records. The row is claimed
  before charging; `complete`/`fail` are idempotent compare-and-swaps;
  a settlement failure emits `execution.settlement_failed` and leaves
  the row `running`; a sweep reports abandoned runs. The
  `executions/pricing` leaf module holds the model registry
  (`MODEL_CONFIGS`, `ModelId`), per-token cost math, output budgets and
  the FX/margin defaults. Exercised against a real database.
- **`audit`** — append-only events with a Postgres trigger guard, the
  memory-audit contract, and `registerAuditSink` as the audit
  extension point.
- **`jobs`** — Postgres-backed queue (`FOR UPDATE SKIP LOCKED`, retries,
  backoff) and failed-job views. No Redis.
- **`mastra`** — an optional structural bridge from a native Mastra
  agent to the execution boundary; `@mastra/core` is a peer that is
  never imported.
- **`admin`** — the `/admin/*` console behind a single platform-admin
  gate (`users.role`, seeded from `PLATFORM_ADMIN_EMAILS`): users and
  workspaces, credits, executions/usage/cost, audit activity, failed
  jobs, integration health, controlled and audited impersonation.
- **`cli`** — `create` (a registry-ready scaffold: shadcn, Tailwind 4,
  next-intl, a composition root wired to the execution boundary),
  `add`, `doctor`, `migrate --check`, `upgrade --check`. Generated files
  are tracked by content hash so an upgrade refuses to clobber what you
  customized.
- **`auth`** — ports-based team, workspace, profile and onboarding
  services with typed errors; the full invitation lifecycle with pre-
  and post-verification; sole-owner protection; ownership transfer;
  `sessions.activeOrganizationId`; platform admin separated from
  workspace owner.
- **`billing`** — atomic credit reservations (closing the quota
  check-then-charge race), per-bucket rate limiting, generic action
  quotas, and a checkout + billing-overview service shaped per role.
- **`core`** — public `conversations` and `documents` modules; the
  `identity` privacy module (`listFacts`, `deleteFact`,
  `exportIdentity`, `getAuditTrail`); a first-class Loops email provider
  behind a template seam; repository-root `.env` fallback.
- **Page registry** — `registry.json` in the official shadcn schema,
  sources under `registry/base/<item>/**`, built with the registry
  build script: smoke, route-error, app-shell, settings-shell,
  dashboard, auth-login, auth-signup, auth-password-reset,
  auth-email-verification, onboarding, invitation-accept,
  workspace-settings, team-settings, profile-settings,
  privacy-settings, pricing, checkout, billing-settings,
  feature-gating, payment-poll, usage, notifications, chat, artifacts,
  language-switcher, trial-banner. Consumer-owned seams:
  `lib/shell-config.tsx`, `lib/nav-config.ts`, `lib/chat-config.tsx`,
  `lib/chat-renderers.tsx`, `lib/onboarding-steps.ts`,
  `lib/billing-config.ts`, `lib/dashboard-config`,
  `lib/feature-catalog.ts`, `lib/workspace-bootstrap.ts`,
  `lib/document-patterns.ts`.
- **Reference app** — signup → verify → login → shell → dashboard →
  team → billing → usage → notifications → chat (stub model) →
  artifacts, built only from the packages and registry items; its bound
  seams are unit-tested and the product loop is walked in Playwright.
- `CreditBalance` and `MemberTable` in `ui` as the level between a
  service and a page.

#### Changed

- Chat runs through the execution boundary; usage is recorded even when
  the client disconnects.
- The model registry and cost math moved from `ai` to
  `executions/pricing` (a model id that ran on one provider and billed
  at another's rate is now an architecture-test failure).
- Product plan catalogues and feature matrices left the public billing
  packages; products register into the plan registry.
- Middleware no longer touches the database from the edge.
- The migration chain replays from an empty database.
- better-auth 1.4 → 1.6.
- **Breaking for registry consumers:** the dashboard item's `stat-card`,
  `recent-activity` and `quick-links` components were removed; the
  onboarding item's copy fields were renamed to `*Key` and answers now
  persist; CLI template features superseded by registry items are
  deprecated.

#### Removed

- `agents`, `ai`, `chat` are deprecated and dissolving: never
  published, and no public package or registry item may depend on
  them — CI-enforced.
- Product-specific catalogue, payment stubs and seed scripts left the
  public packages.

#### Infrastructure

- Architecture tests: dependency direction, model-id registration,
  registry hygiene (schema shape, no orphans, no private or dissolved
  imports, declared dependencies, resolvable message keys), the
  public-export audit (licence metadata, governance files, no private
  vocabulary, no credentials, no deployment identifiers), protected
  routes, e2e project coverage.
- CI as a gate: typecheck, lint, unit and integration suites, `doctor`,
  packed-package compatibility, "a generated app builds and boots",
  every registry item installs into the generated app, formatting,
  migration-chain replay, `migrate --check` on an unmanaged database.
- Public extraction tooling: one allowlist, an extraction script
  with a whole-tree credential audit, and an overlay of public-only
  files. LICENSE (Apache-2.0), SECURITY, CONTRIBUTING, TRADEMARK,
  CODEOWNERS.

### [0.14.0] — 2026-06-30 · Concurrency safety and deployment

- Rate limiting rewritten as `INSERT … ON CONFLICT DO NOTHING` against a
  unique bucket constraint, removing the check-then-insert race; trial
  deduction simplified on top of it.
- `chat`'s `ToolPart` aligned with AI SDK 6 state handling; document
  actions take a version timestamp.
- Security headers emitted from the proxy middleware.
- OpenNext / Cloudflare Workers deployment scripts; `next-intl` 4.9.

### [0.13.0] — 2026-05-22 · Architecture-review remediation and `billing-core`

- **`billing-core`** extracted: plan definitions, the plan registry,
  the payment-provider interface and quota types; `billing` re-exports
  them.
- A `definePlugin()` plugin system in `core` with billing and chat
  adapters — later superseded by the explicit composition root, but
  the origin of "registries are populated, never
  self-registering".
- Credit purchase via packs re-enabled; `WorkspaceRole` union type.
- Ad-hoc route handlers (document, suggestions, export) folded into
  server actions; the billing bootstrap side effect removed from the
  domain package.
- **Fixed:** the quota grace-period race (`FOR UPDATE`), an idempotent
  credit-purchase webhook, an atomic single-round-trip trial deduction,
  double workspace creation on signup, the Stripe API version,
  cost-based quota-threshold notifications; `as any` casts replaced
  with typed interfaces.
- RAG ingestion parallelised through `embedBatch`, an LRU on
  `embedText`, HNSW on `rag_documents`, composite and partial indexes on
  extraction queues and member lookups.
- Probabilistic rate-limit cleanup replaced by a scheduled route; CI
  runs the test suite.

### [0.12.0] — 2026-04-30 · Packages, cost-based billing, and a security sweep

- **`agents`** extracted from the application (later dissolved): memory
  and identity API, conversation windowing, prompt sanitizer, retry,
  tool middleware, five built-in tools; a renderer registry in `chat`.
- **Identity graph** in `core`: `user_facts`, `user_memories`
  (pgvector), `user_profile_snapshots`, and an append-only
  `user_memory_audit` enforced by Postgres triggers; a RAG layer with
  `rag_documents` and a `Collection` abstraction.
- **Cost-based billing in a configurable local currency**: a
  `billing_settings` table caching FX rate and margin, cost columns on
  usage records, a tested gross-margin invariant, trial credits with
  deduct/active-check helpers, cost-based `checkQuota`, a per-request
  usage audit with 30-day rollups and a cross-workspace admin view with
  a margin-drift validator.
- Feature-based quota enforcement and a generic plan registry so
  products register their own plans; a payment-provider interface with
  a mock provider; `withAuth()` / `withRole()` route wrappers; a typed
  wrapper over Better-Auth's organization plugin; `document_types` and
  `documents.metadata`.
- Logger moved to pino, all server-side `console.*` routed through it;
  `cn()` consolidated in `ui/utils`.
- **Security (thirty-plus fixes):** tenant scoping pushed into SQL
  `WHERE` clauses across conversation, document, suggestion, export and
  persistence paths; auth and membership checks on invitation
  accept/reject; Zod on payment bodies; magic-byte upload verification
  with sanitized names and randomized paths; CSP without `unsafe-eval`
  in production; PII scrubbed from every Sentry event with the logger's
  redact list; constant-time `CRON_SECRET` comparison and length floors
  on secrets; Stripe webhook metadata capped; credit balances floored
  with `GREATEST`; emails normalized before the trial-abuse check;
  prompt-injection sanitization at every system-prompt concatenation;
  cron and mock-payment guards; email-verification gating only when a
  provider is configured; Dependabot advisories patched.
- **Performance:** React Compiler enabled and manual memoization
  removed; artifact editors and markdown lazy-loaded; a 60 s
  `hasFeature` cache invalidated on checkout; the four `checkQuota`
  reads parallelised; streamed messages persisted in one
  order-preserving upsert; `DISTINCT ON` and batch updates in hot
  queries; Suspense boundaries around usage pages.
- Vitest workspace merged into one root config with a first wave of
  unit tests (auth helpers, feature quota, chat middleware, persistence,
  webhooks, validators, every server action) and a shared Drizzle mock;
  Playwright scaffolding; `docker-compose.yml` with pgvector; CI on
  Node 22 with `globalEnv` declared in `turbo.json`.

### [0.11] — 2026-03-20 · Image generation helper

- `generateImage()` in `ai` over an AI SDK image model (size and quality
  options, base64 result).
- A per-agent monthly session quota — the third quota kind after tokens
  and generations.
- Route `maxDuration` raised to 300 s for long tool pipelines; legacy
  agent scaffolding removed from the repository.

### [0.10] — 2026-03-19 · Batch quotas

- `checkGenerationQuota(…, count)` for batch generation; trending and
  seasonal columns on image tools; the cron-authenticated route pattern
  reused for a scheduled recalculation.
- Next.js `cacheComponents` enabled; a seed default model corrected to a
  registered id.

### [0.9] — 2026-03-19 · Generation quota and image hardening

- A generation quota module in `billing` (daily, per plan, reset at UTC
  midnight, failed generations excluded, separate from token billing).
- `image_tools` and `image_generations` schema; `agents.product_type`.
- `validateImageUpload` (size cap, MIME allowlist, decode check) and
  `stripExif` on every uploaded and generated image.
- `billing` joins the Vitest workspace.

### [0.8] — 2026-03-19 · The package split

Includes the untagged "0.7 Architecture & Security" milestone.

- **`auth`**, **`billing`**, **`ai`** and **`chat`** extracted from
  `core`. `ensureUserWorkspace` took an `onWorkspaceCreated` callback so
  auth never imports billing — the origin of "ports over
  dependencies". `core` slimmed to db, email, notifications, logger and
  env; `ui` reduced to a shadcn-only design system with a `tokens.css`
  design-token layer; the dead `types` package deleted.
- Cost-aware usage recording: `calculateCost(model, tokens)` and a
  `usage_records.cost` column; credit deductions became model-aware.
- Embedding helpers `embedText()` / `embedBatch()`; an HNSW index on
  knowledge chunks; `user_profiles`; agents gained `feature_key` and
  `color` so gating, navigation and onboarding are data-driven.
- **Security:** `workspace_id` on documents and suggestions with every
  read filtered by workspace (closing a cross-workspace access hole);
  `detectPromptInjection()` / `sanitizeForSystemPrompt()` applied before
  system-prompt concatenation; strict chat request metadata; feature
  gating on the chat transport.
- Vitest across packages (46 tests), Sentry (client, server, edge) and a
  zero-dependency structured analytics event.

### [0.6] — 2026-02-21 · Internationalization, agents as data, onboarding

Includes the untagged "0.5 Polish & i18n" milestone.

- next-intl with a `[locale]` route segment, middleware composed with
  Better-Auth, localized email templates, Stripe `preferred_locales`.
- An `agents` table (bilingual copy, prompt key, model, tools, base
  path) replacing static configuration; conversation windowing with
  LLM summarization; a four-step onboarding wizard with trial
  provisioning on completion.
- Chat UI simplified (votes and visibility removed), per-product
  sidebar navigation, reduced-motion skeletons, per-route loading and
  error boundaries.

### [0.4] — 2026-02-17 · Trials, flags and production hardening

- A 14-day trial lifecycle with expiry processing, warning and expiry
  emails and a cron route; 5% grace overage; feature flags read from the
  database; a checkout-success page that tolerates the webhook race.
- Fail-fast env validation from a Next `instrumentation` hook,
  `/api/health`, security headers, error boundaries, a structured
  logger with PII redaction, soft-deleted accounts refused at sign-in.
- Webhooks always answer `202`; token usage awaited so serverless
  functions never exit mid-write.

### [0.3] — 2026-02-10 · The SaaS core

Includes the untagged "0.2 Core Platform" milestone.

- Drizzle over Neon PostgreSQL with migrations; Better-Auth with the
  Drizzle adapter, and its **organization plugin as multi-tenant
  workspaces** — personal workspace auto-provisioned by a database hook,
  workspace-scoped query helpers, switcher, team and invitation flows.
- Stripe: plans, subscriptions, credit balances and purchases, Checkout
  and Customer Portal, and **webhooks made idempotent through a
  `finance_events` ledger**.
- A transactional quota engine, trial credits with per-email and per-IP
  abuse limits, database-backed sliding-window rate limiting, and a
  composable auth → rate-limit → quota guard.
- Email provider abstraction (Resend, Loops, console) with React Email
  templates; notifications with history; feature flags with
  `FeatureGate` and `UpgradePrompt`.
- AI SDK 6 with a `provider/model` registry, a conversation and
  knowledge schema on pgvector with an HNSW index, a streaming chat
  transport, and an artifacts system (text, code, sheet, image) in
  `ui`.

### [0.1] — 2026-02-06 · Foundation

- Turborepo and pnpm workspaces; `core`, `ui` and `types` package
  skeletons; shadcn/ui and Tailwind; GitHub Actions running build,
  type-check and lint.

[1.0.0-beta.6]: https://github.com/intelligo-mn/framework/releases/tag/v1.0.0-beta.6
[1.0.0-beta.5]: https://github.com/intelligo-mn/framework/releases/tag/v1.0.0-beta.5
[1.0.0-beta.4]: https://github.com/intelligo-mn/framework/releases/tag/v1.0.0-beta.4
[1.0.0-beta.3]: https://github.com/intelligo-mn/framework/releases/tag/v1.0.0-beta.3
[1.0.0-beta.2]: https://github.com/intelligo-mn/framework/releases/tag/v1.0.0-beta.2
[1.0.0-beta.1]: https://github.com/intelligo-mn/framework/releases/tag/v1.0.0-beta.1
[0.15.0]: #0150--2026-08-29--v2-an-application-framework-and-operational-platform
[0.14.0]: #0140--2026-06-30--concurrency-safety-and-deployment
[0.13.0]: #0130--2026-05-22--architecture-review-remediation-and-billing-core
[0.12.0]: #0120--2026-04-30--packages-cost-based-billing-and-a-security-sweep
[0.11]: #011--2026-03-20--image-generation-helper
[0.10]: #010--2026-03-19--batch-quotas
[0.9]: #09--2026-03-19--generation-quota-and-image-hardening
[0.8]: #08--2026-03-19--the-package-split
[0.6]: #06--2026-02-21--internationalization-agents-as-data-onboarding
[0.4]: #04--2026-02-17--trials-flags-and-production-hardening
[0.3]: #03--2026-02-10--the-saas-core
[0.1]: #01--2026-02-06--foundation
