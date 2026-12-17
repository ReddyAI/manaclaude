# Codex handoff log

Append an entry after each Codex task. Keep this file free of secrets, personal details and real account data. Claude's log is separate.

## 2026-11-11 — deterministic clocks and pre-link review

### Changes

- Started from `main` at `f842021` (PR #9), on `codex/fix-sync-clock-and-handoff`.
- `backend/src/api/app.ts`: added an optional injected clock and passed it to manual sync. The first-sync test was supplying a fixed date to its fixtures, while the HTTP route used the real clock.
- `backend/test/first-sync.test.ts`: supplies that clock through the HTTP client, retains the expected cursor date `2026-11-05`, and checks the successful-sync timestamp too.
- `backend/src/api/link.ts` and `backend/src/link/service.ts`: pass the same optional clock through link contexts, session expiry, callbacks, completion and key checks. This lets the link tests use one consistent time instead of mixing a test timestamp with real time.
- `backend/test/link.test.ts`: pins the clock and adds a login-expiry regression that crosses midnight and New Year. An expired callback must fail before making any provider request or creating a connection.
- `backend/test/edits.test.ts`: replaces a receipt fixture's current timestamp with a fixed timestamp.
- `AGENTS.md`: short entry point to `CLAUDE.md`, with the current tool, ownership, branch, validation, privacy, Plaid and credential rules.
- `docs/handoff/codex-log.md`: this change record and the review findings below.

Defaults: production still uses the real clock unless a caller injects one. Tests use `2026-11-05T12:00:00.000Z`; the expiry regression intentionally uses a different year. The commit uses generic agent author metadata. No dependencies or lockfile changes. No changes to mobile, shared code, workflows, root configuration, the Plaid switch or credential encryption. The review findings are **not fixed in this PR**.

### Validation and review coverage

- Node 24, npm 11, `EXPO_OFFLINE=1` for Expo. `npm run check` passed: typecheck, lint, formatting and **767 tests** (shared 118, connectors 345, backend 168 including deploy-script tests, mobile 136).
- Targeted clock/link/edit tests passed: 27 tests. Provider responses are invented and in memory; no real provider account was linked and no Plaid service, including Sandbox, was called.
- Audited date usage in backend, connectors, shared and mobile tests. Connector/shared assertions already use fixed dates. Backend fixture and link-clock dependencies were corrected here. A separate, local-only run of all mobile tests with the date set to `2027-02-01T12:00:00Z` produced **135 passes and one recap failure**; see finding 17. Mobile files remain Claude-owned.
- Seven local-only diagnostic checks reproduced findings 2–5, 7–8 and 9 using invented records, fake fetches and local D1. These checks assert the observed defects, so they are not included as permanent passing regression tests.
- Local startup reproduced finding 1. A local-only wrapper exporting just the default handler allowed API/authentication, dataset, MCP and web smoke checks during setup; it is ignored and is **not a production fix**. A successful dry-run bundle does not establish that the real Worker entry can start.
- Read the requested rulebook and project documents. Traced Settings > Backend URL/token validation, Add account, Sophtron, SimpleFIN, SnapTrade, Zerodha Kite, Coinbase and WazirX linking; first/continued/manual/daily sync; Repair; pull to refresh; CSV/OFX/QIF/PDF preview and commit; and the Cloudflare workflow against `docs/setup.md`.
- Pull to refresh intentionally reloads the backend dataset; it does not contact each provider. SimpleFIN's claim flow and Coinbase/WazirX key probes were reviewed with the existing fake-provider tests. OFX and PDF share the account-resolution/commit issues below. PDF extraction through live Workers AI and real provider contracts were not exercised.

### Open problems, highest priority first

1. **Worker entry fails runtime startup, blocking deployment after the test gate is fixed.** Files: `backend/src/index.ts:21`, `backend/wrangler.toml`, `backend/deploy/config.ts`, `.github/workflows/deploy-worker.yml`. The entry exports the string `SYNC_CRON`. Local workerd rejects it with `Incorrect type for map entry 'SYNC_CRON': the provided value is not of type 'function or ExportedHandler'`. The generated deploy configuration uses the same entry. Suggested fix: move the constant into a non-entry module or use a dedicated entry exporting only supported handlers; add an actual runtime startup/health smoke check. Local reproduction confirmed; a remote deployment was not attempted.

2. **Plaid disabled does not prevent syncing an existing Plaid connection.** Files: `backend/src/sync/run.ts` (`syncConnection`, `skipReason`, `syncDueConnections`), `backend/src/link/service.ts` (`plaidEnabled`). The flag is checked by linking, but manual sync and cron can still invoke the adapter when a saved connection exists. Reproduced with the flag off and an in-memory fetch counter. Suggested fix: enforce the disabled state before every sync/probe provider call, including forced sync and cron, and assert zero outbound attempts in tests. Keep the deployed switch off.

3. **Statement imports can ignore the selected destination and relabel amounts with another currency.** File: `backend/src/imports/service.ts` (`resolve`, `matchAccount`, `toTransaction`). A name/mask match is tried before the explicitly selected account. Selecting an INR account while a named QIF matches a different USD account routes the row to the USD account. Commit copies the numeric amount and sets its currency to the destination's currency without checking for a mismatch. The same resolution is shared by OFX and PDF. Suggested fix: honor an explicit destination for a single-account file; require explicit mapping for multi-account files; reject currency mismatches instead of silently changing the money's meaning. Wrong destination reproduced locally.

4. **Linking the same bank through different providers creates duplicate accounts.** File: `connectors/src/sync/accounts.ts` (`planAccountSync`). Matching uses provider `externalId`, so the same invented name/mask with a different provider ID creates another account and duplicates balances/history. Conversely, equal IDs from unrelated providers can be treated as a conflict because provider namespaces are not checked. A repair that obtains new provider account IDs has the same identity problem. Suggested fix: namespace provider IDs and add an explicit, user-confirmed mapping to an existing account when linking or repairing; preserve its transactions and selected provider. Do not silently merge by name alone. Duplicate creation reproduced locally.

5. **Selling the last holding can leave it in the investment portfolio.** Files: `backend/src/sync/apply.ts:194`, `connectors/src/sync/investments.ts`. Investment reconciliation is skipped when both holdings and activity arrays are empty. A successful snapshot of an empty portfolio therefore leaves old holdings behind. Suggested fix: represent snapshot completeness separately from an unavailable/partial response, then reconcile all covered investment accounts, including empty ones. Reproduced with a holding followed by an empty snapshot.

6. **A second device can overwrite backend settings with its own defaults.** Files: `apps/mobile/src/data/backend/sync.ts` (`refreshDataset`, `watchSettings`), `apps/mobile/src/data/settingsStore.ts`. Dataset settings are loaded into the finance store but never into the settings store. Changing one setting sends all server-backed settings from the local store; a fresh device can re-enable backend AI after it was disabled elsewhere, or overwrite money policies. Suggested fix: hydrate settings from the authenticated backend before enabling writes, and send only intentional changed fields with a defined conflict policy. Static trace; Claude-owned follow-up.

7. **A first ordinary CSV import cannot create its destination bank account.** Files: `apps/mobile/src/features/import/ImportScreen.tsx`, `packages/shared/src/import/csv.ts`, `backend/src/imports/service.ts` (`resolve`, `commitImport`). An ordinary Date/Description/Amount CSV has no account metadata. On an empty database, “From the file” yields `needs_account` rows but no `accountsToCreate`; pressing Import reports success with zero added and every row skipped. There is no manual non-cash bank-account creation step in this flow. Suggested fix: offer a new statement account with name, type and currency, require a resolved destination before commit, and report unresolved rows as an actionable error. Reproduced with one invented CSV row.

8. **New statement accounts can use the wrong currency/date convention, with no usable correction controls.** Files: `backend/src/imports/service.ts` (`parseFile`), `apps/mobile/src/features/import/ImportScreen.tsx`, `apps/mobile/src/features/import/importApi.ts`. Without an existing destination, currency defaults to USD and ambiguous dates to month-first. A named QIF containing `03/04/2026` consequently creates a USD account dated March 4, even when the intended statement is INR/day-first. CSV can warn “Change it”, but the UI only offers three column selectors when mapping is missing; it exposes no date-format, currency, debit/credit or preamble controls. Suggested fix: require currency/date confirmation for ambiguous new accounts and expose the backend's mapping options even after automatic mapping. QIF defaults reproduced locally; missing controls confirmed by inspection.

9. **An interrupted first sync can stop retrying until the next daily boundary.** Files: `backend/src/sync/apply.ts` (`markConnectionError`), `backend/src/sync/run.ts` (`syncDueConnections`). A failed attempt sets `lastSyncAt` to now and changes status to `error`; cron selects `syncing` or connections whose last attempt predates the daily boundary. The next five-minute run skips the unfinished first sync, contrary to the “finishes within a few minutes” setup guidance. Suggested fix: preserve incomplete-sync state and schedule bounded retries/backoff separately from successful daily freshness. Reproduced with a fake failed first request and the next cron invocation.

10. **Sophtron completion is not replay-safe.** Files: `backend/src/api/link.ts` (`sophtronStatus`), `apps/mobile/src/features/link/SophtronFlow.tsx` (`follow`, `Waiting`). The session moves to `done` before connection creation, and later polls return `done` without connection IDs. The UI requires those IDs and otherwise keeps waiting. A lost success response, overlapping polls or a failure during finalization can strand the flow. Suggested fix: persist and replay the completion result, make finalization recoverable, and serialize polling rather than overlap requests every three seconds. Static trace.

11. **SnapTrade Repair can report success after a cancelled or unsuccessful login.** Files: `backend/src/api/link.ts` (SnapTrade complete route), `apps/mobile/src/features/link/BrowserFlow.tsx`. The repair branch loads authorizations but does not check that the saved authorization is present and enabled before calling `markRepaired`. The phone flow also calls complete after a closed browser window. Suggested fix: distinguish cancellation and verify the exact saved authorization is repaired before changing status. A failed repair must retain an actionable error and the existing connection. Static trace.

12. **Kite's daily sync can miss later trades permanently.** Files: `backend/src/sync/run.ts` (`lastDailyBoundary`, `syncDueConnections`), `connectors/src/adapters/zerodha_kite/index.ts` (`syncKite`). Normal daily freshness starts at 06:30 UTC, noon IST, but Kite `/trades` returns only that day's fills. After a successful noon sync, later fills are not fetched automatically that day; the next day's endpoint cannot recover them, and the token also expires daily. Suggested fix: schedule a provider-specific after-market sync while the daily token is valid and offer historical statement reconciliation. Confirm the provider's current expiry/session rules when implementing. Static trace against the adapter's documented API contract.

13. **WazirX trade history and cost basis are incomplete.** File: `connectors/src/adapters/wazirx/index.ts` (`syncWazirx`). Trade requests are generated only for nonzero holdings and choose a single INR-or-USDT market per asset; fully sold assets and other traded pairs are omitted. Each market fetches only 1,000 rows without pagination. Past USDT trades are converted using today's rate, changing historical cost and gains. Suggested fix: discover all relevant traded markets, paginate history, and retain native trade currency with historical FX. Keep balances distinct from history completeness. Static trace; live service availability was not tested.

14. **Coinbase Advanced Trade activity has an unverified coverage gap.** File: `connectors/src/adapters/coinbase/index.ts` (`SKIP_TRANSACTION_TYPES`, `mapCoinbaseTransaction`, `syncCoinbase`). `trade` and `advanced_trade_fill` ledger rows are explicitly discarded, while the alternative history calls are the v2 buys/sells endpoints. There is no Advanced Trade fills request. If those fills are absent from the buys/sells responses, holdings can look current while purchase dates, lots and realized gains are missing. Suggested fix: verify this contract with sanitized fixtures for each supported account type, add the correct paginated fills source, and deduplicate by trade identity. The discarded types are confirmed in code; their presence in other provider responses needs verification.

15. **Changing or forgetting backend credentials can let an older request repopulate the screen.** Files: `apps/mobile/src/data/backend/sync.ts:106`, `apps/mobile/src/data/backend/datasetCache.ts`, `apps/mobile/src/features/settings/sections/BackendSection.tsx`. The singleton in-flight dataset promise is not keyed to URL/token and is not cancelled on configuration changes. Its response can overwrite sample data after “Forget token”, or replace data for a newly selected backend; the cache is also not scoped to that backend. Suggested fix: associate requests and cache with a configuration generation/identity, cancel or discard obsolete responses, and clear appropriately on forgetting credentials. Static trace; Claude-owned follow-up.

16. **Deployment can remain green when the deployed API is unreachable.** File: `.github/workflows/deploy-worker.yml` (health-check step). After all retries fail, the step prints a warning and exits successfully. The web job can proceed despite a broken backend. Suggested fix: fail after a bounded propagation window and check an authenticated API route as well as health, while keeping tokens out of logs. Static trace; workflow changes need separate authorization.

17. **Mobile recap tests depend on the real month and will break later.** File: `apps/mobile/src/features/recaps/__tests__/recaps.test.tsx:12`. Sample data follows today's date, but the month-switch test always clicks “October 2026”; after that month leaves the screen's rolling list, the test fails. Reproduced with the full mobile suite dated February 1, 2027: one failure, 135 passes. Other mobile tests also use `todayLocal()`/unseeded sample data, including budgets, recurring, planning, investments and transaction tests. Suggested fix: Claude should pass a shared fixed date to sample factories and the tested date-dependent code, using a fixed test clock where a screen reads the clock directly. Keep the intended assertions; do not replace them with the current month. No mobile edits were made under the current ownership restriction.

### Handoff

Fix the startup blocker and the applicable data-integrity/linking findings before treating this as ready for real accounts. Coordinate mobile and shared changes with their owners. This PR is for the clock correction, agent instructions and review record only; it must not be merged by the coding agent.

## 2026-11-11 — Worker startup and sync recovery after PR #10

Started from merged `main` at `cdf983a`, on `codex/worker-startup-and-sync-recovery`. This task addresses findings **1, 2 and 9** above. The other findings remain open.

### Changes and files

- `backend/src/index.ts` now exports only the supported Worker handlers at runtime. The factory and cron constant moved unchanged to `backend/src/worker.ts`; `backend/test/worker.ts`, `backend/test/fx.test.ts` and `backend/test/first-sync.test.ts` import the factory there. This removes the startup failure without changing the production entry path or cron configuration.
- `backend/deploy/test/runtime.test.ts` boots the configured production entry in a real local Worker runtime and checks health and API authentication. It retains the entry, compatibility settings and local storage bindings from Wrangler configuration, omitting the remote Workers AI binding. This test runs with the existing backend/deploy tests in CI and before deployment; no workflow change was needed.
- `backend/src/sync/policy.ts`, `backend/src/sync/run.ts` and `backend/src/link/service.ts` share the existing Plaid switch check. Disabled manual/forced sync returns a clear skipped report before reading credentials or changing connection state. Cron excludes disabled Plaid connections. The outbound transport also refuses a disabled connector before invoking even an injected fetch, covering link/probe callers as well. The flag's configured value is unchanged.
- `backend/migrations/0004_sync_retries.sql` and `backend/src/sync/retries.ts` add persistent retry metadata separate from credentials, transactions and provider cursors. Failed attempts atomically update connection health and retry timing. `backend/src/sync/apply.ts` resets that metadata in the same data batch as a successful sync part and includes the extra write in its query budget.
- `backend/src/sync/run.ts` makes due retries eligible independently of daily freshness, recovers errors from before the migration, and preserves immediate continuation after partial success or explicit Repair. `connectors/src/sync/run.ts` carries a numeric provider Retry-After through to the scheduler instead of discarding it.
- `backend/test/sync-recovery.test.ts` covers disabled manual/forced/cron/transport paths, first-sync recovery, delays across midnight, rate limits, Retry-After, preserving partial transactions and cursor, Repair, manual retry, and pre-migration errors. `backend/test/helpers.ts` clears retry state between tests. `backend/test/sync.test.ts` checks all eligible connections across budgeted cron invocations rather than requiring both to fit in one invocation; the expected connections and statuses are unchanged and each invocation is checked against the Free-plan limit.

### Defaults and rollout

- Consecutive automatic failures wait **5 minutes, 15 minutes, 1 hour, 6 hours, then 24 hours** between attempts; subsequent failures stay at 24 hours. A longer numeric provider Retry-After wins. The schedule persists across Worker invocations. A successful partial or complete write resets the backoff.
- Sync now remains an explicit immediate retry. Repair queues immediate continuation. A login requiring Repair, a disconnected connection, or disabled Plaid is not automatically contacted. Healthy connections retain the existing daily boundary.
- Migration `0004` is additive and contains no account data or secrets. The existing workflow applies it before deploying the Worker. Existing errored connections without retry rows become eligible after five minutes from their last attempt.
- No changes to `CREDENTIALS_SECRET` usage, encrypted credential storage, `PLAID_LINK_ENABLED` configuration, shared/mobile code, root configuration, workflows, dependencies or lockfile. Generic agent commit metadata is used. No live provider accounts, Plaid endpoints or remote Cloudflare resources were exercised.

### Validation

- Targeted sync/recovery/first-sync tests: **36 passed**, including the existing two-year history fixture and per-invocation database query limits.
- The new runtime startup test passed. A standard `wrangler dev --local` invocation now starts the actual configured entry without the old ignored wrapper. Local migration `0004` applied successfully; API health, bearer authentication, dataset loading and MCP OAuth/tool smoke checks passed against that Worker with invented data.
- `npm run check` passed: typecheck, lint, formatting and **780 tests** (shared 118, connectors 345, backend 146, deployment/runtime 35, mobile 136).

### Next work

The remaining import destination/currency, duplicate-account, stale-holding and link-completion findings still need their own changes before real accounts are linked. Mobile fixes remain Claude-owned; shared and workflow edits still need explicit authorization. The older ignored onboarding wrapper is unnecessary after this change, but the environment draft was not edited or republished.

## 2026-11-12 — Statement safeguards and Monefy CSV import

Started from merged `main` at `9c1b00b`, on `codex/safe-statement-and-monefy-imports`. This implements the backend portion of the approved import work after PR #11. Findings **3 and 7** are guarded on the backend; **8** is only partially addressed because the correction controls belong to the mobile owner.

### Changes and files

- `backend/src/imports/service.ts`: an explicitly selected destination takes precedence over file name/mask matches. Multi-account files cannot be silently collapsed into one selected account; ambiguous name/mask matches require selection. Currency is captured at preview and checked again on save. Unresolved destinations, unacknowledged parse errors, ambiguous Monefy dates and empty periods produce errors instead of zero-row success. Currency-less QIF requires a selected account or explicit currency. Rejected destinations/currencies do not leave unlisted uploads in R2; a failed database record write removes its uploaded original.
- `backend/src/imports/monefy.ts`: recognizes the eight-column comma/decimal-point Monefy export, including its two identically named currency columns and UTF-8 BOM. Imports the original signed amount once; retains the converted amount, category text and description in notes. Supports quoted multiline descriptions and Unicode. Detects two-digit numeric dates without consulting today's date. Row identities preserve identical-row multiplicity and remain stable when export conversion rates change. English transfer labels are reported as unsupported, pending a verified transfer-export contract.
- `backend/src/imports/categories.ts`: preserves exact Monefy category labels, creating missing categories instead of fuzzy matching. Existing category treatment wins; a new label with negative rows is an expense category, otherwise income. Monefy categories/notes are marked as user edits. Import-time rules and automatic ATM/transfer inference are not applied to Monefy history.
- `backend/src/imports/safety.ts`: inclusive date-range validation, destination-currency checks, stored import-identity matching, and possible duplicate candidates. Amount/date similarity never silently skips a row. Candidates include same account, currency and signed amount within three days; descriptions are deliberately not proof of identity.
- `backend/src/imports/service.ts`: core account/category/transaction/split/mapping/completion writes now share one atomic D1 batch. Rechecks stored identities and duplicate candidates at commit, with a guard inside the batch for a concurrent sync. New account IDs are deterministic, preventing concurrent attempts from creating separate accounts for the same import name/currency. Failed batches roll back; abandoned commit leases can be reclaimed after five minutes using an injectable clock. Discard/undo cannot interrupt a saving import. Post-save transfer failures preserve committed status and return/store a warning.
- `backend/src/api/app.ts`: accepts the additive backend fields below. `backend/test/import-safety.test.ts` adds invented fixtures and regression tests; `backend/test/imports.test.ts` now asserts explicit review of a possible PDF/sync overlap instead of the previous amount-only automatic skip.

### Defaults and API handoff for Claude

No mobile, shared model, root config, workflow, dependency or lockfile edits. No provider calls, remote deployments, environment publication, flag changes or credential-encryption changes. Uploaded source material stays outside Git; no actual filenames, account labels, categories, descriptions, dates, amounts or source-file statistics are included here or in fixtures.

The API remains `format: 'csv'`; the backend adds optional fields without changing shared types:

| Request or response           | Field                      | Meaning                                                                                                                                                                                           |
| ----------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/imports` multipart  | `fromDate`, `toDate`       | Optional inclusive `YYYY-MM-DD` bounds. Neither means all parsed history. Invalid/reversed dates are rejected. These bounds do not change bank sync or cron.                                      |
| Same request                  | `accountMappings`          | JSON object from exact source account labels to existing account IDs. Use this for multi-account exports; `accountId` remains a single-account selection.                                         |
| Same request                  | `currency`                 | Three-letter uppercase fallback for formats without currency. Existing destination currency takes precedence.                                                                                     |
| Same request                  | `preferDayFirst`           | Existing boolean text option, now validated. Ambiguous Monefy dates require a fresh preview with explicit `true` or `false` before saving.                                                        |
| Preview                       | `sourceFormat`             | `monefy` when the dedicated reader recognized the file.                                                                                                                                           |
| Preview                       | `dateRange`                | `{ from, to, excluded }`; omitted bounds are null, excluded counts successfully parsed rows outside the requested dates.                                                                          |
| Preview                       | `duplicateCandidates`      | `{ line, transactionIds }[]`. Render both sides for review. Candidates remain `decision: 'new'`, not `existing`.                                                                                  |
| Preview                       | `requiresDateConfirmation` | Prevent save until the user confirms date order through a fresh preview.                                                                                                                          |
| `POST /v1/imports/:id/commit` | `keepLines`                | Explicitly keep candidate lines as distinct new transactions. Existing `skipLines` omits selected lines, including parse errors the user acknowledges. Keeping and skipping one line is rejected. |
| Commit response               | `warnings`                 | Saved transactions can have a transfer-processing warning; also recorded in the import record's `error`. Do not invite another import when status is committed.                                   |

- New Monefy accounts default to manual `other_asset` accounts, balance zero and `includeInNetWorth: false`, because an expense export does not establish current balances or bank account types. The preview explains this. Existing mapped accounts retain their settings and balances.
- A matching stored file identity is skipped; a possible cross-source duplicate requires keep/skip. This does not yet merge Monefy notes/categories into a bank transaction. Skipped source details remain in the original file/preview, not the retained bank transaction.
- Save plans above 20 D1 write statements are rejected with a request for a shorter period, leaving room for the Free-plan query limit. Batches are never split into partial commits. Files still have the existing 20 MB upload cap; large previews can encounter D1 value limits and should use shorter periods.
- An import whose response is lost after commit remains visible as committed through `GET /v1/imports/:id`; a repeat commit returns the existing conflict response. Undo removes its transactions and retains the original file. Created accounts/categories remain, as before for accounts.

### Validation

- Targeted import, safety and build-check suites: **70 passed**, including CSV, OFX, QIF, mocked PDF, explicit account/currency handling, repeated identical purchases, repeat/expanded-period imports, Unicode/multiline notes, overlapping sync, rollback at split/completion writes, interrupted lease recovery and post-save transfer failure. A 1,200-row import is measured against the Workers Free query limit.
- `npm run check` passed: typecheck, lint, formatting and **808 tests** (shared 118, connectors 345, backend 174, deployment/runtime 35, mobile 136).

### Remaining work and limits, highest impact first

1. **Mobile review controls are required before full history migration.** Files: `apps/mobile/src/features/import/ImportScreen.tsx`, `apps/mobile/src/features/import/importApi.ts`, `packages/shared/src/api/index.ts`. The current screen has no date range, per-account mapping, date-order or keep/skip controls. A candidate, ambiguous date or bad row now blocks safely, but cannot be resolved in that screen. Suggested fix: Claude adds the review flow using the contract above; shared edits need explicit user authorization. Include manual destination creation and surface commit warnings. Do not tell the user that selective import is available on the phone yet.
2. **Automatic bank sync still has a separate amount-only manual/file matching path.** File: `connectors/src/sync/transactions.ts` (`pickUnlinked`). It can claim an unlinked generic imported/manual row by amount and date without confirming identity. Monefy rows carry an import identity, so this path does not claim them; a later bank sync can consequently add overlapping history alongside Monefy. Suggested fix: design persisted cross-source reconciliation with confirmation and metadata preservation, then change sync matching and account mapping together. This PR changes file-import matching only; selecting date periods does not solve every overlap.
3. **Monefy transfer and locale coverage needs verified examples.** File: `backend/src/imports/monefy.ts`. The supported header/decimal/delimiter contract is specific; recognized English transfer labels are blocked. Other localized or custom transfer labels cannot reliably be inferred from an expense category. Income is tested with invented data; the original sample does not establish transfer semantics. Suggested fix: verify sanitized income/refund/transfer exports and add explicit transfer pairing/category treatment before claiming complete migration support across locales.
4. **CSV identity is not a bank-issued transaction ID.** Files: `backend/src/imports/monefy.ts`, `packages/shared/src/import/fingerprint.ts`. Exact re-exports are repeat-safe and duplicate rows in one export keep multiplicity, but independent exports containing indistinguishable purchases cannot prove whether they represent the same history. Changed descriptions/categories become review candidates rather than updates. Suggested fix: show source coverage and review candidates, preserve decisions, and add metadata-merging support. Do not promise amount/date matching is conclusive.

Earlier findings **4–6 and 10–17** remain open. Finding **8** also remains open for the remaining date/currency UI and format defaults. Bank sync date selection and export enhancements are separate follow-up work.

## 2026-11-12 — Audited PR inventory and next-chat handoff

The user requested a check that the log describes every completed PR and clearly identifies the work Claude should take over. Compared GitHub's PR bodies, commit lists and changed-file lists with the entries above and the implementation. Every changed file was already named in its corresponding entry (excluding this log's self-reference): **8 files in PR #10, 17 in PR #11 and 8 in PR #12**. This entry adds the missing consolidated status, individual commit references, implementation qualifications and an ordered handoff. It changes documentation only.

GitHub already showed PR #12 as merged when this audit began. Its merged code cannot be extended with another commit. This documentation follow-up starts from latest `main` at `18d51f9` on `codex/audit-handoff-for-next-chat`; PR #12's description is also updated to point to this handoff. Historical entries above describe what was true at the end of each task. Use the status table below for the current backlog.

### What shipped in each PR

| PR and state at audit                                                     | Implementation commit(s)                                                                           | Exact delivered scope and validation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#10](https://github.com/ReddyAI/manaclaude/pull/10), merged as `cdf983a` | [`6c100cd`](https://github.com/ReddyAI/manaclaude/commit/6c100cdf3f08dffa6f8524d73fcb3f1ba68cc32a) | Propagated the injected clock through the manual-sync HTTP route and link/probe/session/callback/repair paths. Kept the first-sync cursor expectation at `2026-11-05`; asserted the successful timestamp; added the New Year expiry regression; fixed the receipt fixture timestamp. Added `AGENTS.md` and the original 17-finding review. No finding from that review was fixed in #10. Full check: **767 tests**.                                                                                                                                                                               |
| [#11](https://github.com/ReddyAI/manaclaude/pull/11), merged as `9c1b00b` | [`c6dfd6a`](https://github.com/ReddyAI/manaclaude/commit/c6dfd6a269f0f098ad72b0f32eb1dff13bb24a5b) | Fixed the Worker entry exports and added a real local runtime/authentication test. Enforced the existing disabled-Plaid gate before credentials/state/provider work and in cron/transport. Added migration `0004_sync_retries.sql`, persisted bounded retry timing, honored numeric Retry-After, cleared retries atomically on progress and included retry work in the D1 query budget. Updated the factory imports and sync/recovery tests. Fixes findings **1, 2 and 9**. Full check: **780 tests**.                                                                                            |
| [#12](https://github.com/ReddyAI/manaclaude/pull/12), merged as `18d51f9` | [`403277b`](https://github.com/ReddyAI/manaclaude/commit/403277bd1e3faebd054c53c7b79baea9553e37cb) | Added the Monefy reader, category preservation, inclusive file-import periods and explicit source-account mappings. Guarded selected destinations, currencies, unresolved rows, parsing errors and ambiguous Monefy dates. Replaced silent amount/date reconciliation with keep/skip review. Made core D1 saves atomic, guarded concurrent sync changes, rechecked stale previews, bounded batch size and added abandoned-lease recovery, discard/undo protections and post-save warnings. Added the API fields and regression tests described in the preceding entry. Full check: **808 tests**. |
| #12, final correction in the same merged PR                               | [`caa8171`](https://github.com/ReddyAI/manaclaude/commit/caa81717b7fa4205ce0c681cc509113602ff56a7) | Deferred saving the original upload until account/currency validation produces a preview, while retaining originals for recorded parser failures. Added cleanup when inserting the import record fails. Added CSV/OFX/PDF assertions that a currency rejection does not leave an unlisted R2 upload. Updated this log and reran the full **808-test** check.                                                                                                                                                                                                                                      |

GitHub CI succeeded on the recorded implementation heads for all three PRs. PR #11's APK and web checks also succeeded. These are historical observations, not a claim that production providers or every phone flow were validated. PR #9 and earlier application features were inherited from Claude's work, not implemented by these Codex PRs. Detailed file-by-file change descriptions and test coverage remain in the preceding three entries.

### Precise boundaries of the import implementation

- `fromDate`/`toDate` affect one file preview and its commit. They do not select bank history, pause bank automation, schedule imports or define multiple periods in one request. Several file periods can be previewed/imported separately.
- Monefy identity is a hash of source account label, normalized date, original minor-unit amount/currency, category, description and identical-row occurrence. Conversion values are excluded. This is an application-generated import identity, not a Monefy transaction ID. New account IDs include source format, normalized account name and currency. Neither mechanism supplies cross-provider account identity or a bank/Monefy merge.
- Amount parsing follows the shared currency minor-unit rules. The original file retains export text/precision. Category classification for a new Monefy label considers the new rows being committed; a positive-only label defaults to income and is not proof that a refund is income. Existing exact category treatment is retained. A category-review step and verified refund/transfer examples remain useful before broader migration support.
- Explicit keep means insert a distinct transaction; explicit skip means omit that source row. Skip does not copy notes/categories onto the retained bank transaction. Possible duplicates remain `decision: 'new'`; the extra `duplicateCandidates` field requires client support. Import-time Monefy rule/ATM/transfer inference is disabled, not the app's entire transfer system.
- The five-minute lease allows a later commit request to recover an abandoned save. It is not a scheduled background import retry. The injected commit clock is propagated from API dependencies; preview creation still uses the normal current timestamp.
- The atomic batch covers D1 import data and its completion record. R2 storage and subsequent ATM/transfer processing are separate operations. A post-save warning does not create a new background retry job. Check the stored import status after an uncertain response; do not blindly import again. Undo removes import transactions but retains its original file and created accounts/categories.
- **Fresh ordinary CSV destination creation is still incomplete.** `backend/src/api/app.ts` exposes cash-account creation, but no general manual bank-account creation route. The import UI cannot solve this just by adding a text field. Codex needs to add a reviewed backend contract for a new manual destination, or the user must select an existing account. Named Monefy accounts can already be created by the import commit.
- The private CSV was inspected outside Git. No source rows, actual account labels, descriptions, original filename, personal profile or uploaded-file statistics were committed. A new agent should use the invented tests and the format contract; it must not assume it can access attachments or local files from this conversation.

### Current status of the original review

| Original finding                                   | Current status                                                       | Next responsibility                                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1 — Worker startup                                 | Fixed in #11; real local entry tested                                | No repeat implementation needed.                                                      |
| 2 — Disabled Plaid sync                            | Fixed in #11; configuration remains off                              | Keep the flag and credentials contract unchanged.                                     |
| 3 — Import destination/currency                    | Backend safeguards implemented in #12                                | Claude exposes the mapping/review controls.                                           |
| 4 — Duplicate/provider account identity            | Open                                                                 | Codex backend/connectors, with Claude's confirmation UI.                              |
| 5 — Empty investment snapshots retain holdings     | Open                                                                 | Codex backend/connectors.                                                             |
| 6 — Device defaults overwrite backend settings     | Open                                                                 | Claude mobile settings hydration and intentional writes.                              |
| 7 — First ordinary CSV destination                 | Zero-success bug blocked in #12; destination creation still missing  | Codex supplies the manual-account API; Claude supplies selection/creation UI.         |
| 8 — Currency/date defaults and correction controls | Partially addressed for QIF/Monefy; broader controls/defaults remain | Claude UI plus Codex format-default validation where needed.                          |
| 9 — First-sync retries                             | Fixed in #11                                                         | Existing daily boundary is otherwise unchanged.                                       |
| 10 — Sophtron completion replay                    | Open                                                                 | Codex persists/replays completion; Claude serializes polling and handles retry.       |
| 11 — SnapTrade cancelled Repair                    | Open                                                                 | Codex verifies the saved authorization; Claude distinguishes cancellation.            |
| 12 — Kite end-of-day coverage                      | Open                                                                 | Codex provider scheduling/history design and verified contract.                       |
| 13 — WazirX history/cost basis                     | Open                                                                 | Codex market coverage, pagination and historical-currency handling.                   |
| 14 — Coinbase fills coverage                       | Open; alternative-provider-response coverage unverified              | Codex verifies the contract before implementing fills reconciliation.                 |
| 15 — Stale response/cache after backend change     | Open                                                                 | Claude scopes requests/caches to the backend identity and rejects obsolete responses. |
| 16 — Deployment health failure can stay green      | Open                                                                 | Workflow edit requires explicit user authorization.                                   |
| 17 — Recap test tied to current month              | Open                                                                 | Claude fixes the screen/test clock and sample-date inputs.                            |

The four additional import limits in the preceding entry also remain open: missing phone review controls, the separate amount-only matching path during automatic bank sync, incomplete Monefy transfer/locale coverage, and ambiguity when exported rows have no genuine source IDs. Passing CI does not close these findings.

### Ordered plan for Claude and the next chat

1. **Resume from GitHub and confirm the next scope before implementing.** Read `CLAUDE.md`, `AGENTS.md` and this complete log, fetch latest `main`, and verify this documentation follow-up is merged. Each agent has its own cloud checkout; there is no shared laptop folder or shared `/workspace`. Keep one task/PR at a time and never push to or merge `main`. No environment configuration should be republished as part of resuming.
2. **Claude: stabilize backend settings and data loading** (findings 6 and 15). Hydrate server-backed settings before enabling writes; send only intentional changes. Bind requests/cache to the selected URL/token configuration and ignore old responses after changing/forgetting credentials. Acceptance: delayed responses cannot restore another backend's data, and a second device cannot overwrite server settings merely by changing one setting.
3. **Claude: implement the import review UI** in `apps/mobile/src/features/import/{ImportScreen.tsx,importApi.ts}` using the preceding API table. Show inclusive dates and excluded counts; map each source account; expose currency/date-order and CSV mapping controls; review parse errors and every duplicate candidate; send `keepLines`/`skipLines`; handle changed-preview conflicts with a new preview; surface saved-with-warning outcomes and undo. Update shared types only after explicit authorization, or use additive mobile-local types. Coordinate with Codex before offering creation of an ordinary non-cash statement account.
4. **Validate the complete import journey with invented data on Android and web.** Include repeated genuine purchases, repeat/overlapping-period imports, different currencies/accounts, ambiguous dates, CSV/OFX/QIF and mocked PDF, cancellation, interrupted save and undo. Verify excluded rows never save, mismatched currency never relabels, and no success message appears for unresolved rows. Backend tests already cover their portion; the UI journey has not yet been tested end to end. Full-history migration should wait for these controls and the applicable overlap decisions.
5. **Claude: fix the remaining mobile clock and link handling** (findings 17, then mobile portions of 10 and 11). Use a fixed clock for time-sensitive tests. Serialize Sophtron polling and distinguish a cancelled browser flow from successful Repair. The associated backend completion/authentication fixes remain Codex work and must be coordinated, not assumed fixed by PR #10's clock changes.
6. **Codex: continue the backend/connectors backlog.** Prioritize cross-provider account mapping and explicit bank/manual/file reconciliation (finding 4 and the additional import overlap finding), manual destination creation (7), empty holding snapshots (5), and recoverable Sophtron/SnapTrade completion (10/11). Then address provider-specific investment history gaps (12–14). Preserve user notes/categories during a confirmed merge and retain provenance so undo and re-import remain understandable.
7. **Plan the remaining requested features separately.** Bank-history period selection/per-account manual versus automatic behavior, verified Monefy transfers/refunds/locales, and export enhancements were discussed but not delivered in #10–#12. Confirm provider history limits and the desired export contents before implementation. No background continuation was scheduled; continuing work requires an active task/chat.

Ownership is unchanged: Claude owns `apps/mobile/`; Codex owns `backend/` and `connectors/`. This handoff does not authorize shared/root/workflow edits or reassign backend work to Claude. Keep separate handoff logs. Never call Plaid (including Sandbox), change its enablement flag, alter `CREDENTIALS_SECRET` usage, or commit private data. Test with invented fixtures and run `npm run check` before every push.

This audit adds no application behavior, migration, dependency or environment changes. Validation: `npm run check` passed (typecheck, lint, formatting and **808 tests**: shared 118, connectors 345, backend 174, deployment/runtime 35, mobile 136). The changed-file inventory was also checked against the three original log entries, with no missing file references. No new tests were added for this documentation-only task.

## 2026-11-12 — Phase 1: general manual-account API for import destinations

Read `CLAUDE.md`, `AGENTS.md` and this log in order. Verified GitHub reports PRs **#10, #11, #12 and #13 merged**, fetched their commits, and started `codex/manual-account-import-foundation` from latest `main` at `24d7195` (the #13 merge). Used the existing manaclaude cloud checkout without republishing environment settings. This task implements the missing general manual-account creation API only; the previously completed startup, retry and import safeguards remain in place.

Before pushing, fetched again and verified Claude's phone-safety **PR #14** merged as `5009636` (implementation `c8adbe0`). Updated this branch onto that latest main and reran the full check. Its settings hydration, request/cache isolation and fixed mobile test clock are delivered by Claude and are not reimplemented here; read Claude's separate log for details and phone verification.

### Exact changes and defaults

- `backend/src/services/accounts.ts`: validates manual creation, stores explicit opening/current balance information, returns persistent balance provenance, and handles retry identity. A required current-balance choice distinguishes a confirmed zero from unknown. Opening balances never become synthetic income/expense transactions or an inferred current balance. Known readings create daily balance snapshots; where opening and current readings share a date, current wins in the snapshot and both values remain available through the account and opening metadata.
- `backend/migrations/0005_manual_accounts.sql`: additive `manual_account_details` table with a unique creation key, normalized request hash, opening reading and current-known flag. Account, metadata, key and snapshots write in one atomic D1 batch. A late failure rolls all of them back. Concurrent requests use the unique key to choose one winner; the other request replays it or reports a payload conflict. No existing account is rewritten or backfilled.
- `backend/src/api/app.ts`: authenticated `POST /v1/accounts/manual`; `GET /v1/accounts` includes the additive metadata below. `backend/src/services/dataset.ts` includes the same metadata in `GET /v1/dataset`. A left join keeps account loading at one query, without a query per account. Existing accounts have no new metadata property.
- `backend/test/manual-accounts.test.ts`: 48 cases for supported account types, unknown/zero/explicit balances, signs, snapshots, validation/authentication, concurrent/lost-response retries, conflicting key reuse, preserved later edits, rollback, query counts, cash compatibility and the create → partial CSV import → repeat → currency rejection → undo journey.
- `backend/test/helpers.ts`: clears the new table before accounts when resetting local test databases. This log is the only documentation file changed. No connector changes were needed.

The existing cash API and automatic cash-target behavior are unchanged. The general route rejects `type: 'cash'` and directs callers to `/v1/accounts/cash`; it cannot accidentally make an unknown-balance import destination into the cash quick-add target. Cash deletion/editing remains Phase 5 work.

### Exact request contract for Claude

`POST /v1/accounts/manual`, `Authorization: Bearer <existing app token>`, JSON body. Entirely invented example:

```json
{
  "idempotencyKey": "b1309553-5329-4772-b642-cae13ecf551a",
  "name": "Orchard savings",
  "type": "savings",
  "currency": "INR",
  "subtype": "nre",
  "openingBalance": { "amount": 20000, "date": "2025-01-01" },
  "currentBalance": { "amount": 45000, "asOf": "2026-11-12T12:00:00.000Z" },
  "includeInNetWorth": true
}
```

- `idempotencyKey`: required, 1–200 ASCII letters/digits/underscores/hyphens; generate a UUID **once per creation intention and persist it with the original request until the outcome is known**. Retry the same request/key after timeout, a lost response, reload or double tap. Do not generate a fresh timestamp or key on each retry. Keys are scoped to this manual-creation API/database and do not expire. A new key creates a distinct account even if its name matches another account; this is not name-based account reconciliation.
- `name`: required, trimmed, 1–100 characters after trimming.
- `type`: required: `checking`, `savings`, `credit_card`, `brokerage`, `retirement`, `crypto`, `loan`, `mortgage`, `property`, `vehicle`, `other_asset` or `other_liability`. No default type and no linked connection are inferred. Cash keeps its existing route/contract.
- `currency`: required, exactly three uppercase letters, following the existing ISO-code convention. Both balance amounts use this account currency; no conversion or second currency field is accepted. The validator checks the code's shape, not an exhaustive ISO registry.
- `subtype`: optional, defaults to `null`; otherwise a trimmed 1–100-character label. Use applicable existing labels such as `nre`/`nro` for the chosen bank account, `demat` or `401k` where applicable. The shared model deliberately permits custom subtype strings, so the backend preserves the label without inferring or changing account type/currency from it. It does not impose a new exhaustive subtype taxonomy.
- `openingBalance`: optional or `null` (default). If provided, both `amount` and a real calendar `date` in `YYYY-MM-DD` are required. This records an explicitly supplied historical balance, not a transaction, a bank-history cutoff or proof of complete history. It sets `account.openedOn` to that date. Otherwise `openedOn` is `null`.
- `currentBalance`: **required**: either `null` for unknown or an object with both `amount` and `asOf`. `asOf` is a valid ISO UTC timestamp ending in `Z`, normalized to millisecond precision in responses. Omission is rejected. If both readings are supplied, opening date cannot be later than the UTC calendar date of the current reading. Readings need not be recent; callers must display their dates rather than claim freshness.
- All amounts are signed **safe integer minor units**, never floating-point major units. Asset balances mean what is held; liability balances mean what is owed as a positive number, with a negative value allowed for a credit. These are the existing `Account.balance` signs, not the transaction debit/credit sign rule. No sign inversion is performed.
- `includeInNetWorth`: optional; defaults to `true` only when a current balance was explicitly supplied, otherwise `false`. Explicit `true` with unknown current balance is rejected. Explicit `false` with a known balance is allowed.
- Unknown JSON keys at the top level or inside a balance object are rejected, including provider IDs and nested currency fields. No institution, mask, provider attachment, automatic sync or account-edit operation is part of this endpoint.

### Exact response, replay and read contracts

First creation: **201**, `{ "account": <AccountWithManualBalance>, "replayed": false }`. Matching retry: **200**, `{ "account": <current stored AccountWithManualBalance>, "replayed": true }`. Retry never resets the balance, name or other later account edits. The hash uses normalized values: trimmed names/subtypes, normalized timestamp, `null` defaults and effective net-worth setting. A successful retry does not insert snapshots again.

The `account` contains all existing `Account` fields, plus this optional additive property on accounts created by this route:

```ts
manualBalance?: {
  currentKnown: boolean;
  openingBalance: { amount: number; date: string } | null;
};
```

With a known current balance, `account.balance`/`balanceAsOf` hold the explicit amount/timestamp. With unknown current balance, the existing shared model still requires a number and timestamp, so these fields contain **compatibility placeholders**: `0` and the creation timestamp. **Claude must render unknown (not ₹0/$0 or a fresh balance) when `manualBalance.currentKnown === false`.** It remains excluded from net worth. Missing `manualBalance` means a legacy/provider/cash account, not proof of unknown or known provenance. This PR does not relabel older import-created accounts.

The same account shape is returned by `GET /v1/accounts` (`{ accounts: [...] }`) and in `GET /v1/dataset.accounts`. The creation key and request hash are never exposed by either read. Opening snapshots appear in the existing `balanceHistory`; neither opening nor current readings create transactions. Unknown current balance creates no current snapshot. There is no assumption that opening plus the imported rows reconciles to current.

Other new-account defaults: `institutionName`, `availableBalance`, `creditLimit`, `mask`, `connectionId`, `externalId` and `interestRate` are `null`; `hidden` and `isDefaultCash` are `false`; `createdAt`/`updatedAt` use the creation clock. Account IDs are server generated.

Errors keep the existing `{ error, message }` envelope: **400 `invalid_body`** for schema validation (malformed/missing JSON is 400 `bad_request`); **401 `unauthorized`** for missing/wrong authentication; **409 `idempotency_conflict`** when the key was used with different normalized details. A generic storage failure is **500 `internal`**; retain the original request/key for retry. The defensive **409 `account_missing`** result means the key exists but its account cannot be loaded; do not automatically create another. A 409 is not permission to silently rotate the key: reload/review the prior intention first.

### Import integration and rollout dependencies

1. Claude owns the phone form, retry-state persistence, unknown-balance display, optional additive shared API types and existing import review controls. No `packages/shared/` or mobile files were edited here. The new form should collect explicit currency/type and a known-or-unknown current balance, with optional opening information; it must not populate current balance or a sync cutoff from the last Monefy row.
2. Create the manual destination **before** previewing a plain CSV. Use the returned ID in the existing `accountId` multipart field, or map a Monefy source label through existing `accountMappings`. If a preview already exists without a destination, request a fresh preview with the chosen ID. The new endpoint itself does not preview or commit a file. The existing currency, date, parse-error and duplicate-review safeguards remain enforced.
3. Applying migration `0005` before this Worker version is required. The existing deployment preparation applies additive migrations; no workflow/configuration changes are included. Rollback to the previous Worker can leave the unused table in place. The migration does not need a shared/mobile change to apply, but the UI must adopt the metadata before offering unknown-balance creation to the user.
4. A first creation without a race uses at most **5 D1 queries** with both readings (one retry lookup plus four batch statements); a matching retry uses two reads, and recovering a concurrent winner can add those two reads after a failed batch. Account list remains **one query**. Production CPU and current platform quotas are **not verified** by these tests. Existing multi-year sync and 1,200-row import query-budget coverage is retained.
5. Backend finding 7's missing creation API is supplied here; the phone import/account-creation flow is still Claude's dependency. Claude's Phase 1 settings hydration, cache/request isolation and deterministic mobile dates are merged in #14. No real linking or physical-phone test was performed in this task. No real providers or Plaid endpoints were called; no private data was added. `PLAID_LINK_ENABLED`, `CREDENTIALS_SECRET` usage, root configuration, workflows, dependencies and lockfile remain unchanged by this PR.

### Coordination with Claude's open import PR #15

Before opening this backend PR, discovered [Claude's open PR #15](https://github.com/ReddyAI/manaclaude/pull/15) at `a0ccc4d`, based on the same main. It includes a **proposed** manual-account contract that is not compatible with the explicit balance/retry contract above. Read its shared declarations, `NewAccountForm.tsx` and `importApi.ts` to identify the exact integration dependency; no files on Claude's branch were edited and no Phase 2 backend work was started.

- Claude should align `ManualAccountRequest` in `packages/shared/src/api/index.ts` with required `idempotencyKey` and nullable `currentBalance`, plus optional `subtype`/`openingBalance`. Its proposed scalar `balance`, `mask` and `institutionName` fields are not accepted by this endpoint. A limited UI list of supported non-cash account types is fine; the backend supports the full list documented above.
- `NewAccountForm.tsx` currently submits only name/type/currency and optional mask, and tells the user the balance starts at zero. That request will receive **400 `invalid_body`** here even without a mask. Replace the zero assumption with a known/unknown choice, expose applicable subtype and optional opening details, collect the date for a known current balance, and persist the original creation request/key for uncertain responses. Scope pending creation to the backend identity as with the phone-safety work. A retry must keep the original timestamp as well as the key.
- `importApi.ts` probes the route using an empty POST and interprets 400 as support. This endpoint correctly answers 400 without creating an account, so the probe alone will enable the incompatible form. Update the form and types before relying on that probe for end-to-end testing. Handle first creation **201**, matching replay **200**, and the `replayed` result. Adopt `account.manualBalance` in the read/display types and show unknown when `currentKnown` is false.
- PR #15 proposes **409 `account_exists`** for a repeated name. That is not this API's policy: names are display labels and cannot prove account identity. Matching keys replay; changed payloads under the same key return **409 `idempotency_conflict`**; distinct keys can create same-name accounts. Offer an existing-account picker instead of silently attaching by name. Creation happens before the ordinary CSV preview, not as part of its commit.
- The rest of #15's import review work is outside this focused backend PR. It must not be interpreted as verification of backup/restoration, production quotas/CPU, Monefy transfers or bank overlap reconciliation. Those migration prerequisites remain outstanding.

### Validation and plain phone-testing instructions

- Targeted manual-account, import-safety, API, imports and build-check suites: **125 passed**, including all **48** new tests. Backend typecheck and scoped lint passed. Tests use invented data and local D1/R2. A failed initial test run exposed two test-harness mistakes (query meter invocation and the existing undo URL); those assertions were corrected to exercise the actual interfaces, then all targeted tests passed.
- Full `npm run check` passed after updating to main `5009636`: typecheck, lint, formatting and **883 tests** (shared 118, connectors 345, backend 222, deployment/runtime 35, mobile 163). The real Worker startup/authentication test passes. In this cloud executor the first run hit ESLint's default Node heap limit; the next run passed application tests but Wrangler could not create its global settings directory outside the writable sandbox. The final successful command used process-local `NODE_OPTIONS=--max-old-space-size=6144`, `XDG_CONFIG_HOME=/tmp/manaclaude-test-config`, `WRANGLER_LOG_PATH=/tmp/manaclaude-wrangler`, `WRANGLER_SEND_METRICS=false` and `EXPO_OFFLINE=1`. No repository or published environment settings were changed for these test accommodations.

After this backend PR and Claude's corresponding UI are merged/deployed:

1. In the import account picker, create an invented INR savings account with subtype NRE. Choose **current balance unknown** and, optionally, an opening balance of ₹200 dated January 1, 2025. Check that its current balance displays as unknown and it is excluded from net worth.
2. Import a small invented CSV into it. Check selected account, INR, dates and expense signs in preview. Saving, repeating the same file and undoing the import must not turn its balance into a calculated number. A file with explicit USD rows must fail instead of changing their currency label.
3. Repeat with a second invented account and an explicitly entered current balance of ₹450 with its date. Imports and undo must leave that balance/date intact; the opening reading must not appear as spending or income.
4. Double-tap create or interrupt the response and retry after reopening the form. With the saved original request/key, one account should exist. A changed request using that same key must show a conflict instead of making another account.
5. Use cash quick-add as before. Confirm the existing default cash account receives the entry and its balance moves by that amount. The manual bank account must not become the cash target.

Before Claude's UI lands, these new phone controls do not exist; use the automated API tests as the verification record. Stop after opening this focused Phase 1 PR and reporting dependencies. Phase 2 has **not started**: private database/file backup and demonstrated restoration, realistic invented workloads, bounded/resumable nightly work, production CPU/quota verification and a reviewable deployment health-check proposal are still prerequisites for a large real-history migration. Monefy transfer semantics remain unverified; per-account bank history, overlap/gap review, provider identity and reconciliation remain Phase 3 work. Incomplete Monefy history is never an automatic bank-sync cutoff, and transaction-date choices must not suppress current balances or investment cost-basis history.

## 2026-11-13 — Phase 2: private recovery bundle and local restoration

Read `CLAUDE.md`, `AGENTS.md` and this log in order. Verified PRs #10–#14 and **#16 merged**, and initially started `codex/private-recovery` from main `3b2b187` (#16). During this task, verified **#15** merged as `3804a7a` and **#17** as `e6e824f`, then updated this branch to latest main `e6e824f` before the final checks. Their mobile/shared changes are inherited from main; this PR does not implement or modify them. The recovery implementation is independent of Claude's import UI. Used the existing manaclaude cloud environment without publishing or changing its settings; no previous-chat attachment was needed.

### Delivered scope and defaults

- Inspected the existing recovery/export surface first. `GET /v1/dataset` and `loadDatasetIntoDb` omit backend operational records and cannot serve as full backups. The existing statement vault and receipt download routes already return the original bytes. Cloudflare/Wrangler already supplies a full D1 SQL export. Reused these instead of adding another financial export format or a public restore API.
- `backend/recovery/cli.ts`: operator commands `backup`, `verify`, and **`restore-local` only**. Backup consumes an existing complete native D1 SQL export, downloads every database-referenced original through the existing authenticated routes, and writes a versioned private bundle. It never calls a connector or changes a source record. Restore creates an inert local D1/R2 store, rehydrates the schema/records/indexes and original object keys, and verifies the result before writing `verified.json`. There is no remote restore, overwrite, deployment, cron, provider or AI operation.
- `backend/recovery/data.ts`: reads the SQL in an in-memory SQLite database with file attachment, virtual tables, views, triggers and unrelated PRAGMAs forbidden; checks SQLite integrity, foreign keys and the core account/category/import/receipt/split/transfer references. Rejected transfer links may intentionally retain deleted endpoints after undo and are preserved. Active `committing` imports are rejected: resolve the interrupted save before taking a new snapshot. The expected application table/column inventory comes from the existing migrations; partial or incompatible exports fail.
- All **34 application tables** are included, plus `d1_migrations` when present. This includes settings, account/balance history, transaction edits/notes/categories, transfer links, split locks/children, receipt links, imports/previews/mappings, manual balance provenance/retry keys, connection ciphertext, sync cursors/retries, link sessions, investments, rules and other operational records. It preserves stored amounts/unknown balances; it never calculates a new balance from history. SQLite/Cloudflare internal bookkeeping is excluded by the native export/inspection path.
- Every row in `imports` is covered regardless of status, including undone/discarded/failed originals. Every `receipts` row is covered whether attached or unmatched. Files are named `object-000000`, etc. locally; source filenames/keys never become filesystem paths. The manifest retains record kind/ID, original R2 key, MIME type, bytes, SHA-256 and application metadata. Statement custom metadata (`importId`, `sha256`, truncated original `fileName`) is reconstructed from the database using the existing upload contract; receipt metadata is its original MIME type. R2 upload timestamps, object versions/ETags and unrelated custom metadata are not retained. Unreferenced R2 orphan objects and OAuth KV grants are outside this financial-record recovery path; MCP clients must authorize again after a replacement deployment.
- The bundle contains `database.sql`, numbered objects and `manifest.json` written last. Its format is `manaclaude-recovery-v1`. The capture result prints only counts and the manifest SHA-256. Keep that digest separately in a trusted private record: `verify`/`restore-local` require it, so editing the manifest alongside a corrupt object is not sufficient to pass verification. The SQL file has a byte count/hash; every table has a row count and a deterministic hash over schema, columns and all row values. Each original has its own byte count/hash. Restore re-exports the new D1 database and compares all table inventories and indexes, then reads every restored R2 object and compares bytes/hash/MIME/application metadata.
- Statements must match their **pre-existing database size and SHA-256** before capture can succeed. Receipts have no historical stored hash: capture establishes their baseline and checks the supported PNG/JPEG/GIF/WebP signature against MIME. This detects missing, changed or corrupt bundle bytes and obvious invalid receipt signatures; it does **not** prove that a receipt was undamaged before capture, decode every image, or validate the financial content of an original statement. Inspect original receipt readability during the actual production drill.
- Explicit limits: Node **24.10+** and npm 11; tested with Node 24.22.1. SQL up to **64 MiB**, each original up to **20 MiB**, one download at a time with a **60-second** timeout. No redirects; HTTPS required except loopback for disposable tests. Restores use batches of at most 100 rows per table on local D1. Current foreign-key parents precede children in the schema's table order. Unsupported schemas/BLOBs/unsafe integers fail rather than silently lose information. This is a bounded operator tool, not a scalable/resumable migration service or evidence of production Worker CPU/quota capacity.
- Private destinations must be absolute, new directories outside Git (including resolved parent symlinks); existing directories are refused. Directories use mode 0700, bundle files 0600 and the CLI sets umask 077. Bundle member symlinks are rejected. This is **not archive encryption**: use a durable private encrypted filesystem for a real backup and keep it outside Git/CI artifacts/chat. Failure during capture removes its newly created partial bundle. Restore verifies the whole bundle before creating a destination; a later failure can leave a partial local directory **without `verified.json`**. Discard that disposable target and choose a new one; do not call it verified or retry over it. Controlled diagnostics distinguish missing input, HTTP/authentication failure, schema/relationship problems and checksum mismatches; raw SQL/provider errors are not printed.
- `backend/recovery/test/recovery.test.ts`: disposable source and restored D1/R2, actual existing API download handlers on loopback, invented accounts/history/files and an invented SimpleFIN connection with no provider call. Uses the unchanged credential encryption/decryption helpers with invented values. The test also invokes the documented CLI directly with Node.
- `backend/recovery/tsconfig.json`, the backend-only typecheck script in `backend/package.json`, and `backend/vitest.deploy.config.ts` include the operator code and Node recovery tests in `npm run check`. No dependency/lockfile changes. No edits to mobile, shared code, root configuration, workflows, connectors, provider switches or credential implementation. This entry is the only documentation change.

### Consistent-capture prerequisite

**The D1 export and R2 downloads are not an atomic cross-service snapshot.** Before the SQL export, the operator must establish a controlled read-only maintenance window: block all app/MCP mutations and link callbacks, pause all scheduled jobs, and drain in-flight writes (including `waitUntil` work). Keep downloads readable. Keep writers stopped until capture has completed; use the export and API origin for the **same deployment/database/bucket**. `--writers-stopped` records the operator's assertion; it does not pause or prove the absence of writers. No maintenance switch or scheduling feature is introduced here. If this window cannot be established, do not claim a consistent production backup; resolving that operational prerequisite remains necessary.

### Recovery instructions

Use the matching checked-out recovery code/migrations with installed dependencies. Record the recovery commit, actual deployed Worker revision, source D1/bucket identities, capture time and writer-stop confirmation privately. Keep the deployed **`CREDENTIALS_SECRET` value unchanged and recoverable in a separate secret manager**: database `connection_credentials` contains only ciphertext/IVs, and the same secret is required to decrypt them. The bundle neither contains nor asks for that secret. Changing it makes existing credentials unusable; generating a replacement value is not a restoration. Keep other required Worker/provider secrets separately as well. Reconstituting OAuth grants, deploying replacement resources and a production cutover require a separate reviewed operation; do not point this drill at production or start a restored application's scheduler.

1. Choose a private **durable** parent outside every checkout. The examples use environment selectors `RECOVERY_PRIVATE_ROOT`, `RECOVERY_WRANGLER_CONFIG` (the existing deployment configuration), `RECOVERY_API_ORIGIN` (the matching Worker HTTPS origin), and later `RECOVERY_MANIFEST_SHA`. Supply Cloudflare export authentication and `APP_API_TOKEN` privately through the normal credential/environment mechanism; never put secret values on command lines or in this log. For this task's invented demonstration, the test itself creates and removes storage under the system temporary directory. Temporary cloud storage is **not** durable production backup storage.
2. After establishing the maintenance window, export the whole D1 database, without table filtering or schema/data exclusions. Run from the repository root. These are operator instructions, **not commands executed against production in this task**:

   ```bash
   umask 077
   mkdir -m 700 "$RECOVERY_PRIVATE_ROOT"
   npx wrangler d1 export manaclaude --remote \
     --config "$RECOVERY_WRANGLER_CONFIG" \
     --output "$RECOVERY_PRIVATE_ROOT/source.sql" \
     > "$RECOVERY_PRIVATE_ROOT/export.log" 2>&1
   node backend/recovery/cli.ts backup \
     --sql "$RECOVERY_PRIVATE_ROOT/source.sql" \
     --api-url "$RECOVERY_API_ORIGIN" \
     --output "$RECOVERY_PRIVATE_ROOT/bundle" \
     --writers-stopped
   ```

   Stop if export exits nonzero; do not capture an old/partial SQL file. Wrangler can print a signed export URL, so its log is deliberately private. Store the returned `manifestSha256` separately as the trusted `RECOVERY_MANIFEST_SHA`. Missing originals, wrong authentication, statement hash/size mismatches or invalid receipt signatures fail the capture; recover the missing original or resolve the source problem and repeat a fresh complete capture. Do not omit the file or update its expected checksum to make verification pass. Only resume writers once a valid capture exists and the maintenance owner confirms it is safe.

3. Verify, then restore into a **new disposable local path**, also outside Git. Verification and restore need no app/provider secret or remote access:

   ```bash
   node backend/recovery/cli.ts verify \
     --bundle "$RECOVERY_PRIVATE_ROOT/bundle" \
     --manifest-sha256 "$RECOVERY_MANIFEST_SHA"
   node backend/recovery/cli.ts restore-local \
     --bundle "$RECOVERY_PRIVATE_ROOT/bundle" \
     --manifest-sha256 "$RECOVERY_MANIFEST_SHA" \
     --output "$RECOVERY_PRIVATE_ROOT/restore-drill"
   ```

   Success writes `restore-drill/verified.json`, an explicitly **local-restoration-only** report tied to the manifest digest and table counts/hashes. `restore-drill/wrangler.json` describes local-only D1/R2 bindings with persistence under `restore-drill/state`; it has no app entry, cron, AI or secrets. The CLI offers no remote restoration command. Inspect the restored accounts, explicit balances/as-of dates and unknown flags, notes/categories, split parents/children, transfer sides, statement/download associations and receipt images before signing off the actual drill. Never upload this report or any manifest containing private inventory to the public repository. Preserve the bundle and trusted digest securely; the disposable restore can be removed afterward.

### API contract for Claude

There are **no new mobile/shared API types, routes or UI requirements**. Capture reuses `GET /v1/vault/:id/file` and `GET /v1/receipts/:id/image`, with the existing `Authorization: Bearer <APP_API_TOKEN>` authentication and original content type. The tool reads import/receipt IDs and object keys from the D1 export, rather than from a potentially partial UI dataset. Neither endpoint mutates records or contacts providers. Existing API response shapes, manual account behavior and `CREDENTIALS_SECRET` usage are unchanged. Do not expose this operator recovery function as a phone restore button or interpret a local verification report as proof that a production backup exists.

### Validation and migration status

The automated recovery demonstration uses two invented INR accounts: ₹450 current/₹200 opening balance with explicit dates, and an unknown current balance. It preserves six transaction rows including a ₹100 split into ₹40/₹60, a ₹50 transfer between the accounts, an imported purchase, Unicode/multiline notes, categories, receipt association and manual creation/split retry identities. Three statement originals (committed, undone, discarded) and one PNG receipt are compared byte-for-byte after restoration. All **35 tables** (34 application tables plus the migration journal), every stored field, indexes, application dataset, object keys/MIME/application metadata, connection ciphertext/cursor/retry and link-session state are compared. Decryption with the original invented secret succeeds; a different invented secret fails. The source is not overwritten, no production provider is called, and temporary data is removed by the tests.

Failure tests cover missing files through the actual API, wrong authentication, corrupt statement/receipt bytes, corrupt SQL/manifest, omitted inventory, unsafe SQL, broken references, active import commits, symlinked bundle members, existing/Git destinations, insecure origins, redirects and unsupported remote restore. The direct Node CLI is exercised too. Validation commands are the targeted recovery suite and the repository-wide `npm run check` (typecheck, lint, format and every suite), on updated main `e6e824f`. Cloud checks use process-local `NODE_OPTIONS=--max-old-space-size=6144`, `XDG_CONFIG_HOME=/tmp/manaclaude-test-config`, `WRANGLER_LOG_PATH=/tmp/manaclaude-wrangler`, `WRANGLER_SEND_METRICS=false`, `EXPO_OFFLINE=1`; no published settings are changed. The full gate passed; final counts are recorded below.

**1. Recovery implemented and demonstrated with invented data:** delivered by this PR; the passing round trip verifies records and originals in separate disposable D1/R2 stores. This does not attest to live production schema, data, file availability, credentials or quotas.

**2. Actual private production backup established and verified:** **NOT DONE.** The selected cloud environment reports no configured production secrets/identities, and no production database/bucket access or matching Worker token was supplied. No Cloudflare export credential or deployed-resource configuration is available here. An ignored development `.dev.vars` file exists, but was not treated as production access; its values were never printed or changed. No real SQL export, real file download, production mutation or remote restoration was attempted. The exact remaining step is for an operator with authorized production D1 export access and the matching Worker token to establish the maintenance window, run the capture/verify/local-restoration commands above into durable private storage, inspect real receipt readability and restored data, and retain the private report plus separately protected manifest digest and original `CREDENTIALS_SECRET`. Only that completed production-data drill can satisfy this second prerequisite.

Before a large real-history migration, still require that actual private backup/drill, production CPU/quota validation with realistic invented workloads, bounded/resumable jobs, the separately authorized deployment health-check correction, verified Monefy transfer/refund/locale behavior and bank-history overlap/account-identity reconciliation. Claude's merged #15 supplies import review/manual-account alignment and #17 supplies phone link safety; neither establishes these backend/operational prerequisites. Scheduling, automatic retention and broader export convenience remain Phase 6. Stop after this one focused PR; do not start the next task, merge it, deploy, or migrate real history.

Final validation: **`npm run check` passed on main `e6e824f`: 966 tests** — shared 118, connectors 345, Worker 222, Node deployment/runtime/recovery 46 (including **11 recovery cases**), mobile 235. Typecheck, lint and formatting passed. The 35-table/four-original local restoration, direct Node CLI, existing real Worker startup/authentication smoke test and Claude's merged mobile suites all pass. `git diff --check` passed; the change inventory is confined to `backend/` and this log. No real production backup was established by these checks.

## 2026-11-13 — Phase 2: bounded, resumable automatic historical FX backfill

Started `codex/bounded-fx-backfill` from latest main **`03405d0`** after reading `CLAUDE.md`, `AGENTS.md` and this log. GitHub confirms **#15 (`3804a7a`), #16 (`3b2b187`), #17 (`e6e824f`) and #18 (`03405d0`) merged**; the fetched main also contains #10–#14. There were no open PRs at the initial and pre-validation overlap checks. During final validation, Claude opened **PR #19** (single-row import selection, alerts and stored statements). Inspected its body and complete 35-file changed-path list: only mobile, Claude's log and `docs/setup.md`, with no overlap or dependency on this PR. It remains independent; no changes from that unmerged branch are included here. Used the existing manaclaude environment and its Node 24.22.1/npm 11.9.0 without publishing settings or relying on previous-chat attachments. This is one backend change, independent of Claude's mobile work.

### Reproductions and design choice

Before changing production code, two local tests reproduced the defects using invented transactions and fake responses: a transaction dated 2020-01-01 caused a single request extending into 2026, and one early EUR rate suppressed all backfill despite missing INR/interior history. These diagnostic assertions passed against the old code; the committed regression tests assert the corrected behavior, including replacing a partial INR rate. Existing bulk writes already reduced statements per row, but did **not** bound the fetched range or complete invocation.

A sparse time-series response does not establish whether an interior date or currency was omitted. Automatic backfill now uses Frankfurter's **dated endpoint** for each requested date in a bounded chunk, with one quote currency per request. Its returned date is the preceding published date on weekends/holidays. Keep that provider date; never synthesize one rate per calendar day. Validation requires USD base, amount 1, the requested quote with a finite positive rate, and a real provider date no later than requested and at most seven days earlier. A longer closure/stale response fails safely instead of claiming coverage. This relies on the provider's dated-response semantics; fabricated plausible-but-wrong provider data cannot be detected. No live contract/provider call was made.

### Exact changes, defaults and progress

- `backend/src/fx/backfill.ts`: the FX-specific bounded runner. **One currency and at most 28 requested calendar dates per invocation**, at most 28 serial HTTP requests, at most 28 distinct rate rows (weekend duplicates collapse). Each body has a **4,096-byte streaming cap before JSON parsing**, including without Content-Length; the fetch loop has one **30-second abort deadline**, and redirects are refused. A partial chunk is not committed. Provider errors, empty/malformed/truncated/oversized bodies, missing currencies/dates, wrong base/amount, negative rates, future dates and overly old dates leave coverage unchanged.
- `backend/migrations/0006_fx_backfill.sql`: additive `fx_backfill_progress` keyed by quote, storing the verified interval's inclusive `start_date` and exclusive `next_date`; singleton `fx_backfill_scheduler` stores the cyclic currency cursor, lease token and expiry. Base/source are fixed to USD/`frankfurter_ecb`. New indexes on account currency and transaction currency support minimum seeks; the existing transaction-date index supplies the oldest date. Migration starts with **no inferred coverage**, regardless of existing rate rows. Index construction itself touches existing data when an operator eventually applies the migration; it was applied only to disposable invented-data databases here.
- Currency discovery uses the existing default quotes plus account and transaction currencies, via indexed minima and the fixed default array. It returns one next currency instead of loading every account, transaction, rate or currency. Wraparound costs one extra query. USD takes a no-fetch visit. Unsupported currencies (including an unsupported default) remain pending, rotate after failure and cannot starve other currencies; they are never silently certified complete. There is no currency-support claim for provider-unavailable currencies/periods.
- **Two-minute global FX lease**, atomically acquired with an insert/update returning the cursor. An overlapping invocation does one lease statement and returns without provider calls. No heartbeat or general job framework. Every rate/checkpoint write checks the lease token; the caller also refuses an expired lease before committing. A replacement owner fences a delayed old worker, including its attempted release.
- The existing `bulkInsertSpecs` and `runSpecs` commit **rate upsert, checkpoint and cursor/release in one D1 batch**. A checkpoint failure rolls back rates too. A successful commit with a lost answer leaves both rates and checkpoint committed; retry begins at the next date. Primary key `(base, quote, date, source)` prevents duplicate rates and keeps OXR separate. A handled failure releases the lease and rotates to the next currency without advancing coverage; an abrupt interruption leaves the cursor unchanged, and after expiry its replacement retries the same unfinished range. Failure of cleanup leaves an expiring lease, not false progress.
- Each visit rechecks the oldest transaction. Newly imported older history restarts that currency at the earlier date, retaining and safely replaying previously stored rates. This deliberately re-verifies the previously covered interval after catching up rather than maintaining multiple disjoint intervals. Imports concurrent with a fetch are detected on the next visit. New account/transaction currencies get independent coverage. Existing incomplete legacy rates cannot fool the checkpoint.
- `backend/src/fx/service.ts`: retains the existing import location for `backfillMissingHistory` and the Frankfurter URL while delegating automatic backfill to the new module. Latest OXR/ECB fetches, source preference, stored rate shape, shared historical/cross-currency/transfer conversion policies are unchanged. **No mobile/shared/API contract change is required from Claude.** The explicit `POST /v1/fx/backfill` range helper remains unchanged and does not advance these checkpoints; it is not a resumable/bounded operator migration API, and remains a separate unbounded manual path. Its `{from,to}` / `{stored}` contract is not repurposed to mean job completion.
- `backend/src/worker.ts`: reuses the existing hourly FX and daily execution paths and passes **the scheduled UTC day minus one day** as the complete-history horizon, avoiding an unfinished publication day and real-clock drift in delayed cron delivery. Lease time uses the runtime clock (injectable for tests). All cron expressions and latest-rate/sync behavior remain unchanged. The existing hourly FX path now performs one historical step after OXR (including when OXR is unconfigured or fails); the daily path retains one step after ECB. No new schedules, deployment changes, retention, UI or AI-job rewrites.
- `backend/test/helpers.ts` resets the two new tables. `backend/test/fx-backfill.test.ts` covers the defects, multi-year convergence, atomic interruption before/during/after writes, overlap/expiry/stale-owner fencing, malformed/partial provider replies, older imports before/after/in-flight completion, transaction-currency discovery, failure rotation, indexed query plans, query counts and the actual scheduled path. `backend/recovery/test/recovery.test.ts` extends #18's drill as described below. No connector edits were needed.

### Measurements and practical limits

All query counts use the existing `meterDb`, counting **each statement inside a batch**, including checkpoint and lease work. Automatic backfill uses **7 statements normally, 8 with currency wraparound, at most 9 with failed/lost batch-response cleanup**; overlap is 1, no transactions is 3, already-current non-wrap currency is 5. Reads use primary-key/indexed minimum lookups and return bounded rows; no historical rate inventory is materialized. Index traversal and network/database latency are not constant time and are not production CPU measurements.

The invented fixture has **1,463 USD/INR transactions**, two accounts with explicit balances and an explicit balance snapshot, spanning 2020-01-01 through 2022-01-01. Fake responses model weekends and New Year's Day. All nine default quotes complete over **270 invocations**, **6,588 fake HTTP requests**, maximum **8 D1 statements per invocation**. Accounts, all transaction fields/notes and balances/snapshots compare unchanged. A representative local run took **1,749 ms for the loop**, excluding fixture construction and runtime startup. This is local fake-provider wall time, **not evidence of production CPU, rate limits or quota safety**. The loop holds the horizon fixed to demonstrate eventual completion.

The existing hourly FX path plus the daily pass deliberately limit throughput: 28 date/currency checks per productive invocation, divided across defaults/relevant currencies, with USD/current/unsupported visits consuming a turn. With nine defaults plus USD, the fixed two-year fixture needs **270 invocations**, roughly **11 days** at the existing 24 hourly FX events plus one daily event (assuming successful runs); a moving real-world horizon adds work. More currencies, provider failures, throttling or missed invocations extend that time. This is safe incremental catch-up, **not fast full-history migration readiness**. Provider-unavailable early history or repeated failures remain pending; no rate or conversion is invented. Higher throughput needs separate measured work; this PR adds no cron expression or operator controls. The two cron paths share the same lease, so overlap remains bounded.

**The whole nightly invocation remains unbounded.** The hourly handler with one invented OXR quote and a historical step uses **9 D1 statements** (7 when OXR fails), including all lease/checkpoint work. The actual daily handler measured **25 D1 statements** on the small one-transaction fixture. A separate disposable diagnostic ran that same handler, including `waitUntil`, on the **1,463-transaction** fixture with AI disabled and measured **1,488 statements**. That diagnostic was not retained as a test asserting undesirable behavior. Merchant cleanup still loads all unmatched transaction/merchant rows and writes per transaction; disabling AI does not disable that rule-based work. Categorization loads candidate transactions, transfer links/categories/merchants and may write per candidate. Recurring detection/alerts have date windows but unbounded row counts/writes. Recaps load transactions, accounts, balance snapshots and **all FX rates**, and may run on weekly/monthly boundaries. Latest-rate discovery also enumerates account currencies and its writes scale with that set. These paths do not share a whole-invocation budget. Chunking their batches is not a bound on the invocation. They are explicitly outside this focused FX change and still block a production-scale safety claim.

### Recovery, validation and migration prerequisites

Migration **0006 must precede this Worker code** through the existing migration mechanism; no remote migration/deployment was performed. Rolling back the Worker can leave the additive tables/indexes in place, but the old automatic backfill is unbounded again. Neither checkpoint nor lease is a financial backup. Coverage assumes rates/state are restored consistently; unsupported manual deletion of rates under a retained checkpoint is not automatically audited/repaired.

The #18 recovery tests now round-trip **37 tables** (36 application tables plus migration journal) and the same four originals. They seed a committed INR checkpoint/rate and an abandoned lease, compare every restored field/index/file, then invoke the runner **only on the new disposable restored target**. It resumes from the saved next date, replaces the expired lease and advances only the target; source state remains unchanged. The unchanged credential helpers still decrypt with the original invented secret and reject a different one. `CREDENTIALS_SECRET` usage is untouched. Use recovery code/migrations matching the captured schema; older 35-table bundles need their matching pre-0006 recovery checkout, not a claim that the new schema was backed up.

Targeted validation passed: initial 46-test FX/scheduler/query-budget/sync-recovery run, the 11-case recovery suite, then the expanded 24-case FX run including lost-response query accounting and lease expiry. Further regression cases cover in-flight older imports, an empty database and the whole hourly path after successful/failed OXR responses. Final repository-wide validation is recorded below. Checks use only process-local `NODE_OPTIONS=--max-old-space-size=6144`, `XDG_CONFIG_HOME=/tmp/manaclaude-test-config`, `WRANGLER_LOG_PATH=/tmp/manaclaude-wrangler`, `WRANGLER_SEND_METRICS=false` and `EXPO_OFFLINE=1`. One initial full-check attempt stopped at the lint gate because measurement logging used `console.info`; this was corrected to the repository-allowed method. No saved environment settings changed.

**A verified private production backup has NOT been established.** PR #18 and this extension demonstrate restoration with invented local data only. Before a real-history migration, an authorized operator must establish the stopped/drained-writer window, capture actual D1 plus referenced originals into durable private storage, verify and restore to a new local target, inspect the restored private data/files, and retain the private report/trusted manifest digest. Preserve the original `CREDENTIALS_SECRET` separately. Also still required: realistic production CPU/quota validation, bounding the remaining nightly work and other migration paths, the separately authorized deployment health-check correction, verified Monefy transfer/refund/locale behavior, and bank-history overlap/account-identity reconciliation. No real providers (including public FX/Plaid), production writes, private data, deployment, real-history migration, provider-switch edits or credential changes were used here. Stop after opening this one focused PR; do not merge or start another task.

Final validation: **`npm run check` passed: 994 tests** — shared 118, connectors 345, Worker 250 (including 28 new FX cases), Node deployment/runtime/recovery 46 (including 11 recovery cases), mobile 235. Typecheck, lint, formatting and the actual Worker startup/authentication test passed. Main remained `03405d0` at the final fetch. The complete check is rerun on the final reviewed files before the branch push. `git diff --check` passes; only `backend/` and this log change. No mobile/shared, root configuration, workflows, dependency/lockfile, provider switch or credential implementation changes.

## 2026-11-13 — Item 1: bounded, resumable nightly maintenance

Started `codex/bounded-nightly` from latest main **`372d1fe`**. Verified on GitHub that **#19 merged as `8d1de36` and #20 as `372d1fe`**. Read `CLAUDE.md`, `AGENTS.md`, this log and Claude's log, including every backend-request section. `AGENTS.md` now records the requirement to read both logs at the start of every task. This PR implements queue item 1 only. Account editing, link completion, imports, vault/alerts APIs and all later queue items remain separate work.

### Scheduling, checkpoints and limits

- `backend/migrations/0007_nightly.sql` adds seven operational tables: `nightly_state`, `nightly_guard`, `nightly_names`, `nightly_rows`, `nightly_groups`, `nightly_categories` and `fx_latest_progress`, plus indexes for the bounded reads. Apply **0007 before this Worker**. No existing financial records are rewritten by the migration; building indexes does touch existing tables. No remote migration or deployment was performed.
- `backend/src/nightly/` implements a persisted sweep: rebuild name indexes, merchant cleanup, categorization, build the analysis index, recurring detection, alerts, weekly/monthly recaps, then bounded scratch cleanup. A sweep keeps its original UTC day until it finishes. A later event starts another sweep for the most recent 06:30 UTC boundary. The scratch tables are private backend operational data, not an API or backup.
- `backend/wrangler.toml` adds **`2-57/5 * * * *`**, a separate maintenance event at minutes 2, 7, ..., 57. `worker.ts` handles exactly one maintenance step there. Sync retains its existing five-minute event; hourly OXR/history and daily ECB/history retain their schedules. The daily handler no longer calls the unbounded `runDailyJobs` through `waitUntil`. Maintenance therefore does not spend the same invocation allowance as connector sync or the up-to-28-request historical FX step. This configuration uses four cron triggers. Cloudflare currently documents five per Free account; other Workers' account-wide usage must fit too.
- Each maintenance step acquires a **two-minute fenced lease**. An overlapping caller spends one D1 statement and does nothing. Effects, partial aggregates, cursor and lease release commit in one D1 batch, preceded by a constraint guard. A stale/replaced/expired owner cannot commit effects or move the cursor. A failed batch rolls everything back; an interrupted owner is replaceable after expiry. A lost successful commit response leaves the cursor advanced, so retry does not add an aggregate twice. Failure cleanup releases only the caller's own token.
- The runner counts every D1 statement, including statements inside batches and Workers AI usage accounting, and rejects an oversized write plan before applying any effects. The maintained ceiling is **38 statements including failure cleanup**, leaving headroom below Free's 50. The largest ordinary write-heavy pages are **eight transactions**. Catalog/index/median/aggregate/cleanup pages are **16 rows**; categorization vocabulary is **64 categories per step**. Reads use stable keys and targeted indexes, not OFFSET or whole-table materialization. Transaction/merchant/recurring optimistic guards prevent writes over user changes made while a step was running.
- `nightly/ai.ts` permits **one model completion per step**, with a 32,768-character prompt ceiling, 65,536-character completion ceiling, 128 KiB HTTP-response ceiling and 30-second deadline. Existing AI-off, unavailable, exhausted-allowance and failed-call rule/template fallbacks remain. Anthropic's existing SDK may retry the one completion request (up to three HTTP attempts); this still fits the invocation's reserved headroom. No model/provider was contacted in validation.

### What each stage does

- **Merchants:** indexed pages of unmatched, non-parent transactions; rule cleanup and at most one AI call; lookup only the normalized merchant names needed for this page. Upsert touched aliases and changes with the cursor in the same guarded batch. Never overwrite user-edited names or merchant fields. The normalized name catalog is rebuilt and cleared in bounded pages, so deleted names do not accumulate indefinitely.
- **Categorization:** indexed pages of uncategorized/AI-set transactions, only their transfer links/merchants and each relevant merchant's latest correction. A large category vocabulary is walked across separate invocations; retain at most eight best proposals until all category pages have been considered. User corrections and merchant defaults outrank model proposals. No permanent first-64-category cutoff. Final writes still use `mergeRespectingUserEdits`, and a changed candidate restarts its vocabulary pass. The prompt's few-shot context is the relevant corrections rather than a scan of every merchant or transfer link.
- **Recurring:** build JS-normalized group keys in bounded pages, then inspect one group per event. The scheduled window is the pinned day minus 800 days through the pinned day; future rows are excluded. A usable series has at most 214 gaps in that span: at least 75% must be at least five days apart, the loosest existing weekly tolerance. Reading **216 usable rows** therefore proves the group cannot satisfy the existing detector; it is rejected as a whole, never accepted from a truncated prefix. Smaller groups use the existing detector on their complete history. Existing decisions/categories survive; price alerts retain the existing unique key. Transaction associations use one bulk update, not one statement per occurrence. Changed/deleted source groups wait for the next sweep.
- **Alerts:** exact historical merchant medians are found with a counted, indexed **16-row amount cursor**, retaining a scalar median rather than an unbounded amount array. Process four recent charges per step. Separate indexed lookups for unidentified and pending/posted charges avoid repeatedly scanning large groups of distinct bank-issued IDs. Duplicate/unusual thresholds and messages reuse `findAlerts`; no automatic merge or dismissal occurs. The existing `(type, transaction_id)` uniqueness makes replay safe. Analysis uses the sweep's boundedly constructed snapshot; new or changed history is reconsidered on the next sweep.
- **Recaps:** stable transaction-ID pages (a date edit cannot cause the same row to count twice), targeted categories/transfer links and indexed FX pair/date seeks. Shared `summarizeSpending`/`reportTreatment` still decide what counts. Category totals accumulate in D1; refund floors apply only after all pages, then keep the top five categories and three largest charges. Account pages select only the latest applicable balance snapshots; recurring counts are paged. No all-history FX, account, balance-snapshot or transaction inventory is loaded into Worker memory. The completed facts use the existing template/AI presentation and recap response shape. Weekly/monthly period checkpoints catch up missed periods after a pause; a period already in progress is never replaced at midnight. There is no database-wide read lock: edits during a sweep can make a published recap stale until a later sweep, but immutable ID cursors prevent double counting due to moved dates.
- `ai/jobs/{merchants,categorize,recurring,recap}.ts` expose bounded input/save hooks to reuse existing algorithms while collecting their writes for the scheduled atomic batch. Existing explicit/manual callers retain their synchronous behavior. Recurring association writes also use the existing bulk helper for manual calls; their behavior and return shapes are unchanged.

### Latest FX and whole-handler budget

`backend/src/fx/latest.ts` is the scheduled latest-rate path. It selects/stores the nine default quotes plus **at most one cyclic discovered currency**, using indexed minima from accounts/transactions/defaults and one persisted cursor per source. It never loads the complete currency inventory. The latest request does not filter its URL by account symbols: a provider-unsupported default or extra symbol therefore cannot reject the supported rates too. Select only the bounded desired quote set from the bounded provider response; unavailable quotes stay absent. A provider failure advances discovery without certifying coverage, so one failed visit cannot permanently starve later discovery. OXR keeps its existing endpoint and credential use; both providers have a 32 KiB streaming response cap, a 30-second timeout and no redirects. Validate dates/base/rates, retain source/publication timestamps and refuse an older latest response overwriting a newer one. Atomic upsert/cursor writes prevent partial progress. No new historical-coverage claims are inferred from latest rates.

Latest FX costs at most five D1 statements normally, six after a lost batch response and cleanup, and one HTTP request. Together with #20's history step the worst planned FX invocation is **15 D1 statements plus 29 external requests**, conservatively 44 combined, including both cleanup paths. The existing small-fixture complete daily/hourly tests now measure 11 statements after success (hourly failed OXR: 10). The explicit `POST /v1/fx/backfill` and other manual FX helpers are unchanged and remain outside these automatic-work bounds.

### API contract for Claude

**No HTTP route, request body, response shape, status/error code or retry contract changes in this PR.** No additions to `packages/shared/src/api/` are needed. In particular, `/v1/categories`, `/v1/rules`, `/v1/ai/ask`, `/v1/ai/status` and `PATCH /v1/transactions/:id` are unchanged. Existing manual AI-job and recap routes retain their current complete-call semantics; they are not repurposed as maintenance-step/status routes. The new checkpoints are internal, and the status API remains a later queue item. The app continues to receive completed merchant/category/recurring/alert changes and completed recap objects through its existing reads. Partial recap totals are never exposed as a completed recap.

### Validation, measurements and rollout

- Twenty-one new regression cases cover the whole scheduled handler on 1,463 invented transactions, preserved financial fields, exact recap facts with FX/refunds/transfers/balance snapshots, cross-page recurring/duplicate detection, exact medians spanning multiple pages, all category vocabulary pages, AI accounting, source edits, overlap/expiry/fencing, failures before/during/after commit, recap replay, date edits, long-pause recap catch-up, distinct provider IDs, query plans and latest-FX discovery/oversized replies and unsupported symbols.
- The final invented USD/INR workload spans two years and uses 1,463 transactions, two accounts and a fixed historical FX rate. It finishes in **806 maintenance events**, maximum **18 D1 statements**, **222 rows read** and **151 rows written** in any measured invocation. Across the complete sweep: **31,069 rows read and 19,578 written**, including index/control work reported by local D1. Accounts/amounts/currencies/dates/notes/user categories stay intact. The eight-distinct-merchant Workers AI test separately asserts one model call, persisted usage accounting and no more than 27 statements. The 38-statement bound is also checked on every step of the regression fixtures.
- At 288 maintenance events/day, that first fixed-fixture sweep takes about **67 hours (2.8 days)** with no retries or missed events. This intentionally trades initial catch-up speed for small steps; new imports, larger data, additional categories, AI failures or missed events can take longer. Rules still work with AI disabled. These numbers are not a claim that a multi-year backlog finishes in one night.
- `backend/test/d1-work.ts` measures local row work, including batches; `meterDb` counts statements. A representative local loop took 4.5 seconds, excluding startup/fixture construction. This is fake-provider/local wall time, **not a measurement of production CPU**. Cloudflare's current [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) include 10 ms Free CPU and 50 subrequests; [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) include 50 queries/invocation and 500 MB/database. The shared account-wide daily read/write/AI/storage quotas still include sync, imports, API traffic and other Workers. The measured fixture and structural bounds do not prove arbitrary production workloads stay under every shared quota or CPU ceiling. Production telemetry remains required before real-history migration.
- Recovery now round-trips **44 tables** (43 application tables plus migration journal) and four invented originals. It preserves an abandoned nightly lease/checkpoint, resumes it on the disposable restored target and verifies the source is unchanged. Recovery's existing SQL restrictions stay intact; no triggers or recovery-policy changes were added. Use recovery code/migrations matching the captured schema. As before, an actual private production backup/drill has **not** been established.
- Changes are confined to `backend/`, this log and the permitted `AGENTS.md` instruction update. No edits to mobile, Claude's log, shared packages, workflows, dependencies/lockfile, the Plaid switch or `CREDENTIALS_SECRET` implementation. No real provider/Plaid calls, private data, deployment or migration. Applying the additive migration and deploying the four-trigger Worker are rollout requirements; neither was performed here.

**Final validation: `npm run check` passed — 1,082 tests** (shared 118, connectors 345, Worker 271 including 21 new nightly/latest cases, Node deployment/runtime/recovery 46, mobile 302), plus typecheck, lint and formatting. The actual Worker startup/authentication test and the 44-table recovery/resume test pass. The full check is rerun on the committed files before pushing. Main remained `372d1fe` at the final fetch. Checks use only process-local `NODE_OPTIONS=--max-old-space-size=6144`, `EXPO_OFFLINE=1`, `XDG_CONFIG_HOME=/tmp/manaclaude-test-config`, `WRANGLER_LOG_PATH=/tmp/manaclaude-wrangler` and `WRANGLER_SEND_METRICS=false`; no environment settings changed. `git diff --check` passes. Stop after opening this one PR; do not merge or begin queue item 2.

## 2026-11-13 — Item 2: unconnected account editing and removal (Claude G)

Started `codex/account-editing` from latest main **`f095391`**, after reading `CLAUDE.md`, `AGENTS.md`, both complete handoff logs and every Claude backend-request section, including the new D/E entry. GitHub verifies **#21 merged as `f095391` and #22 as `23fa3e3`**; #19/#20 remain in main. This implements queue item 2 only. Claude's F work is independent and no unmerged F code is assumed. **Claude can build G once this PR is merged and migration 0008/the corresponding Worker are deployed.** Codex does not merge it.

### Implementation and defaults

- New backend services: `account-editing.ts`, `account-deletion.ts`, `cash-deletion.ts`, and `account-writes.ts`. Route wiring is in `api/app.ts`; shared API declarations remain Claude-owned. Account detail and deletion preview each read one consistent D1 snapshot. A SHA-256 version/token binds the reviewed state. An ephemeral CHECK guard plus all effects commit in one D1 batch; a concurrent change aborts the whole batch. No stored lease or partially completed deletion.
- Migration **`0008_account_management.sql` must precede this Worker**. It adds `manual_balance_overrides` (explicit provenance and cash baseline generation), `cash_entry_effects` (the actual quick-add balance effect), `deleted_manual_accounts` (creation-key tombstones), and `account_write_guard` (empty outside an atomic write), plus dependency indexes. It backfills cash effects only for eligible legacy manual entries. If a legacy entry's amount was edited, its original effect is unknowable and is recorded as NULL, rather than guessed. Existing amounts/balances are not recalculated. Migration is local-test-only here; no deployment or remote migration.
- `services/accounts.ts` joins edited provenance into all account reads without per-account queries. Opening readings and original creation hashes remain intact. Existing/import-created accounts gain `manualBalance` only after an explicit current-balance choice; a rename alone does not reclassify old zero balances. Current balance edits never create income/expense transactions. Historical snapshots survive an unknown choice; an explicit reading upserts that UTC day's snapshot, as creation does.
- Removal is deliberately **empty-account-only for every kind, including cash**. It never cascades through financial history. Undo an import using its existing route, or remove eligible hand-entered cash entries individually, then request a fresh deletion preview. Provider-identified/connected accounts, investment/recurring/goal/rule references and any saving import block removal. Even disabled rules and cancelled recurring items count. This PR does not add deletion/reassignment routes for those dependencies. A sum above 2,000 snapshots/direct import references/saved layout references refuses synchronous cleanup. A nonzero balance by itself is not a blocker: the preview includes that account/balance for confirmation.
- Empty account removal deletes its snapshots and balance metadata; clears nullable direct references on retained import records and saved layouts. **All statement originals, immutable historical preview JSON, import history/status/counts, categories and rules stay.** Old previews referring to a removed account must be made again with a live destination; a missing destination is not silently recreated by commit. A deliberately new import can create a new file-named account under the existing import rules. A deleted manual creation key is retained permanently: retrying that original creation cannot resurrect the removed account.
- Cash deletion reverses the **recorded quick-add effect**, which can differ from the transaction's subsequently edited amount. Existing `PATCH /v1/transactions/:id` remains unchanged: it does not maintain cash balances. Setting a current cash balance (known or unknown) starts a new baseline generation, so deleting any entry already stored at that moment cannot alter that explicit balance. This is based on when the balance was set, not the entry's transaction date or the entered as-of date. Future quick-adds record effects in the new generation. Baseline changes cost constant row work, not one write per historical transaction. Unknown cash remains unknown/zero-placeholder across quick-adds, ATM recording and deletion.
- Quick-add and ATM fallback selection now consistently prefer an existing default wallet, then oldest `createdAt`, then lowest ID, within the currency and among unconnected/provider-unidentified cash accounts. Deleting an explicitly default cash wallet promotes that next wallet and clears other default flags for its currency. Deleting a nondefault leaves flags alone. Deleting the last wallet creates nothing immediately; the next quick-add/ATM need creates `Cash (CCC)` under the existing behavior. No balances/history move to the replacement.
- To support deletion safely, existing writers recheck references at write time: cash quick-add, import commit, splits, receipt attachment, manual links and automatic/ATM link insertion. Deleted accounts/transactions cannot be recreated as dangling references by those stale in-flight operations. Public shapes stay unchanged; the additional race errors are below. No changes to category/rule/Ask AI/status or transaction-PATCH request/response contracts.

### API contract for Claude

All routes below require `Authorization: Bearer <APP_API_TOKEN>`. All JSON errors are exactly `{ "error": string, "message": string }`; treat `error` as the stable code and display `message` without parsing it. Common errors on every route: **401 `unauthorized`** (missing/wrong token), **503 `not_configured`** (Worker app token unset), **500 `internal`** (unexpected storage/server failure). JSON-body routes also return **400 `bad_request`** for absent/malformed JSON and **400 `invalid_body`** for schema rejection. No provider is called by these account routes.

`AccountWithManualBalance` means the **entire existing shared `Account`** (all fields, not a partial patch), plus the existing optional metadata:

```ts
type AccountWithManualBalance = Account & {
  manualBalance?: {
    currentKnown: boolean;
    openingBalance: { amount: number; date: string } | null;
  };
};
```

`Account` fields are exactly `id`, `name`, `institutionName`, `type`, `subtype`, `currency`, `balance`, `balanceAsOf`, `availableBalance`, `creditLimit`, `mask`, `connectionId`, `externalId`, `includeInNetWorth`, `hidden`, `isDefaultCash`, `interestRate`, `openedOn`, `createdAt`, `updatedAt`, using their existing shared types/nullability. No creation key, hash, effect, generation or internal guard leaks into responses. Every monetary value is signed safe-integer **minor units in account currency**. Account assets mean what is held; liability balances mean positive money owed, negative credit. Changing kind does not invert balances or transaction signs. All timestamps are ISO UTC strings; current balance inputs require a valid `Z` timestamp and normalize to milliseconds. Dates are real `YYYY-MM-DD` dates. **When `manualBalance.currentKnown` is false, render Unknown; the number 0 and timestamp are compatibility placeholders, not a reading.** Missing metadata retains the existing legacy/cash/provider behavior.

#### GET /v1/accounts/:id

No request body. **200** exactly `{ account: AccountWithManualBalance, version: string }`. `version` is an opaque lowercase 64-hex token for the whole account/provenance state, not a timestamp or a value clients compute. Additional error: **404 `not_found`**. Retry is a fresh read. Call before opening an edit form, and keep its version with the form's values. This route also reads provider accounts, although their writes below are refused.

#### PATCH /v1/accounts/:id

Exact JSON body (at least one change besides `expectedVersion`; omitted keys retain their values):

```ts
{
  expectedVersion: string; // required token from GET detail or a successful PATCH
  name?: string;          // trim, 1–100 characters
  type?: 'checking' | 'savings' | 'credit_card' | 'cash' | 'brokerage' |
    'retirement' | 'crypto' | 'loan' | 'mortgage' | 'property' | 'vehicle' |
    'other_asset' | 'other_liability';
  currentBalance?: { amount: number; asOf: string } | null;
  includeInNetWorth?: boolean;
}
```

Top-level and nested unknown keys are rejected. Currency, subtype, opening balance/date, provider fields, default-cash flag and hidden flag cannot be changed here. Subtype is preserved when kind changes. Both `connectionId` and `externalId` must be null. Non-cash kinds can change to another non-cash kind unless holdings/investment activity exists; cash cannot convert to/from another kind. Balances retain creation's safe-integer/sign/date rules. A stored opening reading cannot be later than the new current reading's UTC day. Null means unknown and forces exclusion from net worth unless explicitly requesting true (which is rejected). Otherwise omission of `includeInNetWorth` **preserves the existing switch**, including when unknown becomes known; G should offer the switch explicitly. No automatic currency conversion or balance inference from history. Explicit current balance clears `availableBalance` because it is no longer a provider reading.

**200** exactly `{ account: AccountWithManualBalance, version: string }`, containing current persisted state and the new version. Additional errors: **404 `not_found`**; **409 `account_connected`** for any provider identity; **409 `account_kind_conflict`** for cash conversion or investment history preventing kind change; **409 `account_changed`** for a stale version or a write-time race; **400 `invalid_body`** for unknown+net-worth or opening/current chronology as well as schema validation.

Retry: this is an optimistic absolute edit, **not a creation idempotency key**. After timeout/500/lost response, GET the detail. A successful original request invalidates its old version, so resending it returns 409 rather than overwriting a later change. If reloaded values already match the intended edit, show them as saved; otherwise present the reloaded values and require a deliberate new save with their version. Do not silently fetch a new version and resend old form values. Two writes in the same millisecond still get distinct updated timestamps/versions.

#### GET /v1/accounts/:id/deletion-preview

No body; no mutations. **200** exactly:

```ts
{
  accountId: string;
  account: AccountWithManualBalance; // authoritative account to show in confirmation
  previewToken: string;             // opaque 64-hex token; required by DELETE
  allowed: boolean;
  blockers: Array<'account_connected' | 'account_not_empty' | 'account_in_use' |
    'import_in_progress' | 'account_delete_too_large'>;
  counts: {
    transactions: number; balanceSnapshots: number; holdings: number;
    investmentActivities: number; recurringItems: number; goals: number;
    rules: number; imports: number; savedLayouts: number; savingImports: number;
  };
  removes: { accounts: 1; balanceSnapshots: number; manualBalance: boolean };
  detaches: { imports: number; savedLayouts: number };
  defaultCash: null | {
    wasDefault: boolean;
    nextAccountId: string | null;
    createsOnNextUse: boolean;
  };
}
```

Counts include split children/parents, hidden records and disabled/cancelled dependencies. `imports`/`savedLayouts` count direct nullable references to detach; they are **not files to delete**. `savingImports` is the database-wide count of `committing` imports (a multi-account import may identify a destination only in preview JSON). `manualBalance` reports whether metadata exists to remove. A blocked preview still returns 200 and its whole explanation; `removes`/`detaches` describe what deletion would do **if allowed**, not work already performed. `account_in_use` means any holdings, investment activities, recurring items, goals or account-rule conditions. `account_delete_too_large` means `balanceSnapshots + imports + savedLayouts > 2000`. `defaultCash` is null for non-cash; otherwise it reports the next quick-add/ATM target after deletion, or creation on next use if no wallet remains. Additional error: **404 `not_found`**. Retry safely recomputes it; a token does not reserve/lock the account.

#### DELETE /v1/accounts/:id

Exact JSON body `{ previewToken: string }`; required 64-hex token, unknown keys rejected. **200** exactly `{ deletedAccountId: string, defaultCash: <the preview's defaultCash shape> }`. All removal/detachment/default selection effects are atomic. No undo endpoint for account deletion.

Additional errors: **404 `not_found`**; **409 `account_delete_refused`** if any current preview blocker is present (GET preview for the full reasons); **409 `account_changed`** if the token is stale or state changes during the write. Refusal takes priority over a stale token when the account currently cannot be removed. Common body/auth/server errors above also apply. Retry never removes an additional account: the same ID is gone after success and then returns 404. After an uncertain result, GET detail; 404 confirms that ID is absent. If it remains, obtain and display a new preview before another delete; never silently replace the token and delete.

#### DELETE /v1/transactions/:id

No body. Only an unconnected, provider-unidentified **cash** account and a hand-entered transaction (`source: 'manual'`, no provider IDs, import ID/fingerprint, split parent/children/lock or transfer pointer/non-rejected link) qualify. Automatic ATM deposits do not qualify even though their source is manual. Reject/unlink transfers and undo splits first. A transaction's `kind` alone is not a link. Imported/provider/non-cash history cannot be deleted through this route.

**200** exactly:

```ts
{
  deletedTransactionId: string;
  reversedBalanceAmount: number; // signed amount actually subtracted from cash balance
  account: AccountWithManualBalance;
}
```

Example: a quick-add expense of -500 reduced cash from 10000 to 9500; deleting it reports `reversedBalanceAmount: -500` and restores 10000. Even if its displayed amount was later edited to -900, the reversal is -500. If a new explicit balance was set after the entry was stored, reversal is 0. Unknown balances stay unknown and report 0. The current snapshot history is not rewritten; snapshots remain explicit historical readings. The entry's alerts and rejected link records are removed. Receipts pointing at it become `matchedTransactionId: null`, `status: 'needs_review'`; their records, images and parsed contents stay. Other transactions, merchant/category/rule/learned-example records and recurring schedules stay. Completed historical recaps are not synchronously regenerated.

Additional errors: **404 `not_found`** for a missing transaction/account; **409 `cash_delete_refused`** for an ineligible entry/dependency; **409 `cash_balance_unknown`** when a legacy amount edit makes the original effect unknowable (set the cash account's explicit current balance, known or unknown, then retry); **409 `cash_balance_overflow`** if reversal would exceed safe integers; **409 `account_changed`** on concurrent changes. Retry after success returns 404 and never reverses twice. After timeout/500, GET the transaction: 404 confirms absence; if it still exists, reload it/account and try again deliberately. No delete replay key or automatic repeating cash insertion.

#### Existing reads and creation/cash compatibility

- **GET `/v1/accounts`**: no body, **200 `{ accounts: AccountWithManualBalance[] }`**. **GET `/v1/dataset`**: no body, **200 the existing `FinanceDataset`**, with `accounts` carrying the same extended account objects; all other fields are unchanged (`balanceHistory`, `transactions`, `transferLinks`, `categoryGroups`, `categories`, `tags`, `merchants`, `rules`, `budgets`, `goals`, `recurring`, `securities`, `holdings`, `taxLots`, `activities`, `prices`, `receipts`, `fxRates`, `connections`, `connectorSlotsUsed`, `settings`, `recaps`). Only common errors apply. Retries reload persisted edits/removals. List remains one D1 query.
- **POST `/v1/accounts/manual`** keeps the exact request/201-or-200 response and every error documented in the PR #16 entry above. The existing **409 `account_missing`** now intentionally covers an original creation key whose account was removed; changed normalized payload with that key still yields **409 `idempotency_conflict`**. Original retries never resurrect it. Do not rotate the key automatically. A new, deliberate creation needs a new key.
- **POST `/v1/cash`** retains exact body `{ amount: number, currency: string, categoryId?: string | null, name?: string, date?: string, notes?: string | null, accountId?: string }` and **201 `{ transaction: Transaction }`**, using the existing complete shared `Transaction` shape. Currency is three uppercase letters, amount nonzero safe minor units, name max 200, notes max 2000, date optional existing date validation/default-today behavior. Existing **400 `bad_request`** covers noncash/missing selection, wrong currency, invalid/nonzero amount and now unsafe resulting balance. Body errors/common errors remain; **404 `not_found`** can occur if the account disappears during the read; **409 `account_changed`** now refuses an in-flight account change/deletion/provider attachment. A successful quick-add to unknown cash stores the entry but keeps the account unknown/excluded. This pre-existing insertion route has **no idempotency key**: never blindly retry an uncertain successful insert. Reload transactions first. `POST /v1/accounts/cash` is unchanged.

#### Existing writers: deletion-race guards, unchanged success shapes

These are integration safeguards, not new screens. The exact existing shared `Transaction`, `TransferLink`, `Receipt`, `SplitLineInput` and import result types remain in effect. Their normal request/response bodies do not change. Common errors and JSON-body errors above apply where a JSON body is required.

| Method/path                           | Exact body → successful response                                                                                                                                           | Domain errors and retry                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/transactions/:id/split`     | `{ idempotencyKey: string, lines: SplitLineInput[] }` → 201 `{ parent: Transaction, children: Transaction[], replayed: false }`, matching replay 200 with `replayed: true` | 404 `not_found`; 400 `bad_request`/`invalid_split`; 409 `split_conflict` now also covers a parent deleted after reading. Same original key replays an existing split; after a missing parent, reload instead of making another split. Lines remain 2–50, each `{amount,categoryId,name?,notes?,tagIds?,kind?}` under the existing field limits.                                                                                                                         |
| `POST /v1/transactions/:id/link`      | `{ otherTransactionId: string }` → 201 `{ link: TransferLink }`                                                                                                            | 404 `not_found`, 400 `bad_request`, 409 `conflict`. Missing endpoints cannot create a dangling link. Retry uses the stored pair; an already active pair may return the existing conflict, so reload links first.                                                                                                                                                                                                                                                        |
| `POST /v1/transfer-links/:id/confirm` | no body → 200 `{ link: TransferLink }`                                                                                                                                     | 404 `not_found`, 409 `conflict`; repeated confirmed link returns it, rejected pair stays refused. A deleted endpoint cannot be activated.                                                                                                                                                                                                                                                                                                                               |
| `POST /v1/transfer-links/run`         | no body → 200 `{ linked: number, suggested: number }`                                                                                                                      | Only common errors; retry matches remaining eligible pairs and skips stored pairs. A stale candidate with a deleted endpoint is skipped.                                                                                                                                                                                                                                                                                                                                |
| `POST /v1/receipts/:id/attach`        | `{ transactionId: string }` → 200 `{ receipt: Receipt }`                                                                                                                   | 404 `not_found`; new 409 `account_changed` when the transaction disappears during attachment. Retry the same existing pair after reload; never recreate a deleted transaction.                                                                                                                                                                                                                                                                                          |
| `POST /v1/receipts/:id/split`         | `{ idempotencyKey: string }` → 201 `{ parent: Transaction, children: Transaction[], replayed: boolean }` (including existing replay)                                       | 404 `not_found`, 400 `bad_request`/`invalid_split`, 409 `split_conflict`. Uses the same parent-deletion guard and original-key replay as normal splitting.                                                                                                                                                                                                                                                                                                              |
| `POST /v1/imports/:id/commit`         | `{ skipLines?: number[], keepLines?: number[] }` → 200 the existing `ImportCommitResult` (including optional warnings; full contract in #12/#16 above)                     | Existing 404 `not_found`; 400 `bad_request`, `invalid_body`, `import_parse_errors`, `import_account_required`, `import_currency_mismatch`, `import_duplicates_require_review`; 409 `conflict`, `import_preview_changed`. The last now also covers a destination disappearing during the write. After an uncertain save read `GET /v1/imports/:id`; a committed import stays committed, and a repeat commit remains 409. A missing destination requires a fresh preview. |

Receipt uploads that attach/match and split-by-receipt use the same guarded helpers; original upload/matching responses remain unchanged. No request/response shape changes to `PATCH /v1/transactions/:id`, `/v1/categories`, `/v1/rules`, `/v1/ai/ask` or `/v1/ai/status`. G should add types in `packages/shared/src/api/` from this contract; Codex has not touched that file or any mobile file.

### Validation and remaining limits

Invented-data tests cover unknown/known/zero/signed balances and snapshots, strict input validation, read-back through both account endpoints, legacy/import-made account editing, original creation retries after deletion, stale versions/tokens, write-time races, full rollback, import/undo/file retention, dependency refusals, deterministic default-cash promotion/recreation, recorded cash reversals after amount edits and balance resets, unknown cash, receipt/image preservation and alert cleanup. Queries are metered inside batches; individual operations remain below Free's 50-query limit. Deletion of an account with 1,500 snapshots is tested without loading those snapshots into JS; above the declared cleanup cap it refuses instead of partially deleting. SQL dependency scans and production CPU still depend on actual data size; this is not production CPU/quota certification.

Recovery now round-trips **48 tables** including the migration journal, retains edited provenance, a deleted creation identity and an actual cash entry's effect/generation, plus the four invented originals and saved nightly checkpoint. It resumes only on the disposable restored target. Use recovery code/migrations matching the backup schema; no private production backup/drill, real history migration or deployment was performed.

Changes are confined to `backend/` and this log. No mobile/Claude log/shared/root/workflow/dependency/lockfile edits; no Plaid or real provider calls; no provider-switch or `CREDENTIALS_SECRET` implementation changes. Queue item 3 (Sophtron replay and SnapTrade authorization verification) and the later queue remain untouched. Final whole-repository validation is recorded below.

**Final validation: `npm run check` passed — 1,202 tests** (shared 118, connectors 345, Worker 313 including 42 account-management cases, deployment/runtime/recovery 46, mobile 380), plus typecheck, lint and formatting. The final gate passed on the final implementation; only this validation note was appended afterward and checked for formatting. Initial targeted checks passed 135 cases; the expanded account suite passed 42, and the 48-table recovery suite passed 11. One full-check attempt found the new provenance table sorting before its foreign-key parent during restore; naming it `manual_balance_overrides` keeps it after `accounts`, and the full gate now passes. No recovery safeguards were weakened. The actual Worker startup/authentication smoke test passes.

Main remained **`f095391`** at the final fetch. Claude's **open #23 (F)** touches mobile/shared API declarations/Claude's log only, so this PR does not depend on or include it. Checks used process-local `NODE_OPTIONS=--max-old-space-size=6144`, `EXPO_OFFLINE=1`, `XDG_CONFIG_HOME=/tmp/manaclaude-test-config`, `WRANGLER_LOG_PATH=/tmp/manaclaude-wrangler` and `WRANGLER_SEND_METRICS=false`; no published environment settings changed. `git diff --check` passes. Older Workers do not understand the new balance overrides or deletion tombstones: retaining additive tables alone does not make a Worker rollback preserve these new behaviors. Stop after opening this one PR; do not merge it or start item 3.

## 2026-11-14 — Item 3: recoverable Sophtron completion and verified SnapTrade repair

Read `CLAUDE.md`, `AGENTS.md` and both complete handoff logs in that order, including every Claude backend-request section and PR #17's “Still needed from Codex for findings 10 and 11”. After fetching, also read the newly merged I/J/K entry. GitHub confirms **PR #24 is merged**, with head **`2e25a4099661519f350a117b3784db5e777d6202`** on `codex/account-editing` and merge commit **`ba3ea67552b9e3b538676ddc3482a4401b2cb2e4`**. The merge commit is an ancestor of fetched main, and its backend/log trees match that implementation commit. Started `codex/link-completion-recovery` from latest main **`7935548`**, including merged #23–#26. No unmerged Claude work is assumed. This implements queue item **3 only**, the backend halves of findings **10 and 11**. Item 4 is not started.

### Implementation and defaults

- `backend/src/link/sophtron.ts` owns status polling and finalization. A persisted **two-minute lease** serializes polls across Workers. Overlapping callers return pending (or the saved terminal result); they do not call the provider. Expiry permits takeover after an interrupted Worker. Every state/effect batch verifies the current token and expiry. A delayed owner's success, failure or MFA reply cannot overwrite its replacement, and its cleanup cannot release the replacement's lease.
- After provider success, the session becomes internal `finalizing` while its encrypted job/login information remains. A later poll resumes finalization without querying the already completed provider job. The final atomic D1 batch creates/repairs the connection, saves credentials when needed, increments a new connection's slot exactly once, stores `{ connectionIds, repaired }`, marks `done` and deletes the session secret. Any failed batch rolls all of those effects back. New connection IDs are stable for the session. No connection is exposed before its credentials exist. Existing account IDs, history, cursors and successful-sync timestamps survive repair.
- Subsequent completed polls replay the saved result exactly, including `repaired`, without provider requests or writes to the connection. They cannot reset a connection that has since synced or acquired another error. Immediate Sophtron refreshes without a returned job now also create a real replayable link ID (previously `linkId: ''`).
- `backend/migrations/0009_link_completion.sql` adds three nullable session columns (result and lease metadata) and an ephemeral `link_write_guard` table. `link/writes.ts` performs the constraint-guarded atomic writes. **Apply 0009 before this Worker.** Existing records are not rewritten. No production migration/deployment was performed. Rolling back to an older Worker loses these semantics; drain link attempts before a rollback instead of expecting the old Worker to understand `finalizing`.
- `backend/src/sync/credentials.ts` exposes `prepareCredentials` so the existing encrypted INSERT/UPDATE can join that atomic batch. `saveCredentials` still prepares and runs exactly that write. **`CREDENTIALS_SECRET` usage, HKDF inputs, AES-GCM, IV generation, encoding, merge/replace behavior and decryption are unchanged**; no key rotation, plaintext staging or alternative encryption is introduced.
- `backend/src/link/snaptrade.ts` verifies exactly the saved authorization with its saved SnapTrade user. Repair start refuses missing saved identity, opens the portal for that identity, and saves an encrypted session snapshot. Completion requires exactly one matching authorization with explicit `disabled: false`. Missing/disabled/unknown/duplicate matches refuse; provider HTTP, network and malformed-response failures also leave connection state untouched. A changed saved identity is rejected before completion, including changes while provider verification is in flight. Session completion and clearing the connection's repair error commit atomically. Overlapping completions cannot clear a newer error twice.
- `connectors/src/link/snaptrade.ts` fails closed on missing/nonboolean `disabled`; malformed list elements produce a controlled provider error. This also prevents new-link completion from accepting an authorization whose enabled state is unknown. No new provider endpoint is called.
- Session lifetime remains **30 minutes from creation**, including result replay and finalization retries; polling does not extend it. Expired attempts/results are unavailable and existing session creation cleanup removes them. Results do not expose provider identifiers or credentials. A **legacy `done` session without a saved result returns 409 `link_result_unavailable`** rather than claiming success without IDs or guessing which existing connection belongs to it. Such historical results cannot be reliably reconstructed; inspect Accounts before a deliberate new attempt. This compatibility limit does not apply to sessions completed by this implementation.

### API contract for Claude

All routes below require `Authorization: Bearer <APP_API_TOKEN>`. Errors are exactly `{ error: string, message: string }`. Common errors on every listed route: **401 `unauthorized`**, **503 `not_configured`** (app/provider/encryption configuration), **500 `internal`** (unexpected server/storage failure), **502 `provider_error`** (provider HTTP/network/malformed response), and **429 `rate_limited`**. Provider bodies and secrets are never echoed. JSON start/answer routes additionally return **400 `bad_request`** for malformed JSON and **400 `invalid_body`** for schema validation. Empty bodies are parsed as `{}`; unknown object keys are stripped under the existing schemas, not newly rejected. No new shared types were edited; Claude owns any shared declarations and screens after merge.

#### POST /v1/link/sophtron/start

Exact accepted JSON fields:

```ts
{
  institutionId?: string;   // 1–100 characters
  institutionName?: string; // 1–120
  username?: string;        // 1–200
  password?: string;        // 1–500, sent to provider only, never stored
  pin?: string;             // at most 50, provider only
  connectionId?: string;    // /^[a-z]+_[A-Za-z0-9]+$/, at most 80
  refresh?: boolean;
}
```

A new login or repair with new credentials requires institutionId/username/password. Refresh requires connectionId and its saved Sophtron login; it ignores new sign-in fields. **200** is exactly one of the four status objects documented for GET below. Even immediate refresh completion now returns a nonempty real `linkId`. Additional errors: **400 `bad_request`** for absent required sign-in/refresh fields; **404 `not_found`** for a missing/wrong-provider connection or an attempt expiring during the initial poll; **409 `conflict`** for a refresh without saved login; **409 `unavailable`/`no_slots`** from the existing new-link eligibility check; **409 `link_result_unavailable`** for missing saved job/login information during status handling.

Retry: **start has no idempotency key** and may create a provider login before its response is lost. Never blindly resend start after an uncertain outcome. Once a linkId is received, retain it and retry GET on that ID. The replay guarantee is per link session, not deduplication across independent sign-ins. After an unknown start outcome, reload Accounts and require a deliberate decision before starting again.

#### GET /v1/link/sophtron/:linkId

No request body. **200** is exactly one of:

```ts
{ linkId: string; status: 'pending' }
{ linkId: string; status: 'mfa'; challenge: {
    securityQuestions: string[]; tokenMethods: string[]; tokenSent: boolean;
    tokenRead: string | null; captchaImage: string | null;
} }
{ linkId: string; status: 'failed'; message: string }
{ linkId: string; status: 'done'; connectionIds: [string]; repaired: boolean }
```

`pending` includes a poll/finalization already in progress; internal lease/finalizing states are not public enum additions. `done` **always includes the saved single connection ID and repaired flag**. It proves sign-in completion, not successful account sync; keep the existing sync step. The first failed job response uses the provider adapter's safe reason; later failed polls use the existing generic ended-attempt message. Additional errors: **404 `not_found`** for invalid/missing/wrong-provider/expired link IDs or a repair target that no longer exists; **409 `link_result_unavailable`** for old done-without-result sessions or missing saved job/login data. Common errors above apply.

Retry: serialize requests and use the existing three-second pause. Retry this **same GET and linkId** after a timeout, 5xx, or uncertain successful response. A live overlapping poll returns pending; an abandoned lease is reclaimable after two minutes. A recorded provider success resumes only the database finalization. A committed success replays exactly with no second connection, slot, credential change or repair reset. On 429 wait before polling again. A 404 ends this session. On `link_result_unavailable`, reload Accounts and explain that the older outcome is unconfirmed; never infer a new connection or automatically start another login. All replay/resume is limited to the original 30-minute lifetime.

#### POST /v1/link/sophtron/:linkId/answer

Existing accepted body remains exactly one of:

```ts
{ type: 'security_answer'; answers: string[] } // 1–10 trimmed answers, each 1–256
{ type: 'token_choice'; choice: string }      // 1–200
{ type: 'token_input'; code: string }         // trimmed, 1–64
{ type: 'verify_phone' }
{ type: 'captcha'; text: string }             // trimmed, 1–64
```

**200** exactly `{ linkId: string, status: 'pending' }`. Additional **404 `not_found`** for invalid/missing/expired/nonpending attempts or missing job data, including a session already finalizing or done. Common/body errors above apply. This POST has no answer replay key: after an uncertain answer or a 404 racing completion, GET the same linkId to discover MFA/pending/done before deciding whether another answer is needed. Do not send answers after completion; status replay does not resend an MFA answer.

#### POST /v1/link/snaptrade/start

Exact JSON body `{ returnUrl?: string, connectionId?: string }`; returnUrl at most 500 characters, connectionId uses the same regex/80-character limit above. Existing safe-return-address filtering remains (an unapproved URL is discarded). Omit connectionId for a new link; supply it for repair. **200** exactly `{ linkId: string, url: string }`, with the portal HTTPS URL. Additional errors: **404 `not_found`** for a missing/wrong-provider connection; **409 `repair_not_finished`** when the repair has no complete saved authorization/user identity; existing new-link **409 `unavailable`/`no_slots`**. Common/body errors above apply. A repair never registers a replacement SnapTrade user or silently opens a new-login portal when its saved identity is missing.

Retry: start is not idempotent. Keep the returned linkId/URL; do not automatically open new attempts after uncertain responses. A fresh intentional repair must be started if the saved identity changed. A successful browser redirect alone remains insufficient proof of repair; the complete route below verifies the provider. No new browser-status route is introduced.

#### POST /v1/link/snaptrade/:linkId/complete

No body required or read (existing behavior). Repair success: **200** exactly `{ connectionIds: [string], repaired: true }`, with the same saved connection ID. New-link success remains **201** exactly `{ connectionIds: string[], repaired: false }`, containing each newly accepted enabled authorization's connection. Additional errors:

- **404 `not_found`**: invalid/missing/expired/already completed/failed session, or missing/wrong-provider repair connection.
- **409 `repair_not_finished`**: missing saved identity, no exact authorization match, duplicate exact matches, disabled authorization, or missing/nonboolean enabled flag. The existing connection, error, credentials, accounts, history and slots stay unchanged; the session remains retryable until expiry.
- **409 `connection_changed`**: saved identity differs from the repair-start snapshot, changes during verification, the connection disappears/changes provider during the write, or another request completes/expires the attempt before the guarded commit. Reload Accounts before deciding whether to start a new repair.
- Existing new-link **409 `not_finished`** when no new explicitly enabled brokerage is found; **409 `unavailable`/`no_slots`** for new-link eligibility; **409 `conflict`** when another new-link completion took the session. Common provider/config/auth/server errors above apply. Malformed provider lists return **502 `provider_error`**, not successful repair.

Retry: after `repair_not_finished`, finish the exact reconnect in SnapTrade and deliberately retry complete on the same linkId. Provider errors allow a later retry and do not clear the repair-needed state. Cancelled/closed-browser handling from Claude #17 stays in place. After timeout/500/lost success, reload Accounts before retrying; unlike Sophtron status, SnapTrade completion has **no success replay contract** and a committed retry returns 404. Atomic repair ensures a failure during its final write leaves both connection and session unchanged; an uncertain committed write is visible through Accounts. New-link multi-authorization completion retains its pre-existing behavior and is not redesigned by this repair fix.

### Regression checks and rollout

- Invented/mocked tests exercise new Sophtron login, both repair modes, immediate refresh, exact replay after later sync changes, five overlapping polls, interrupted/lost final commits, credential/result/slot rollback, expired lease takeover, delayed success/failure/MFA fencing, session expiry and legacy result refusal. SnapTrade covers pending/returned cancellation outcomes, exact identity/user, absent/disabled/unknown/duplicate authorizations, provider errors, unchanged repair-needed state and credentials, identity races, overlapping completions and atomic rollback. Existing response/log leak checks remain in force.
- Sophtron new/repair completion is metered below **35 D1 statements** including each statement inside batches, within the existing Free-plan 50-query allowance. This is a local query bound, not production CPU/quota certification. The provider's existing HTTP retry policy remains unchanged.
- Recovery now covers **49 tables** including the migration journal and four invented originals. It retains both a completed replay result and an abandoned finalization lease with encrypted login material, then replays/resumes **only on the disposable restored target without provider calls**. Source data stays untouched. Use matching recovery code/schema; no private production backup or remote migration/deployment was performed.
- Changes are confined to `backend/`, `connectors/` and this log. No mobile, Claude-log, shared API/model, root configuration, workflow, dependency or lockfile changes. No real provider/Plaid calls, private data or switch changes. Node **24.22.1**, npm **11.9.0**. Local Worker tests require loopback permission; the initial sandbox-only run could not bind a test port and was rerun with that permission. Checks use process-local heap/Expo/Wrangler temp-directory settings only.
- Targeted checks passed: **47 backend link tests**, **14 connector link tests**, and **11 recovery tests** before the final three additional regressions and recovery-fixture strengthening. Final whole-repository validation follows below. Stop after opening/attaching the focused PR; do not merge, deploy or start queue item 4.

The first full-check attempt stopped at mobile typecheck because this workspace lacked `expo-clipboard`, already declared in merged main #26. Refreshed the installed dependencies with `npm ci` using the committed lockfile; no manifest/lockfile changes. The final full gate was then rerun.

**Final validation: `npm run check` passed — 1,383 tests** (shared 118, connectors 346, Worker 345, deployment/runtime/recovery 46, mobile 528), plus typecheck, lint and formatting. The expanded backend link suites now contain **50 passing tests**. The final recovery fixture stores a real completed Sophtron connection/result and verifies replay as well as interrupted finalization on restoration. The real local Worker startup/authentication smoke check passes. Main remained `7935548` at the final fetch. This validation note was appended after the full gate and checked for formatting; the implementation tested is the implementation committed. `git diff --check` passes. No production operations or later queue work were performed.

## 2026-11-14 — Saved CSV layouts use the current file's preamble

Read `CLAUDE.md`, `AGENTS.md`, and both complete handoff logs in that order, including every “For Codex”, “What Codex needs to do”, and “Still needed from Codex for findings 10 and 11” section. GitHub confirms **#28, #29 and #30 are merged**, no PRs were open, and fetched main is **`61084af82b064368710ce85933ce0aab922ede21`**. Started `codex/saved-csv-preamble` from that main. Backend link completion (#28) and Claude's mobile adoption (#30) are already delivered and are not repeated here.

### Change and defaults

- `backend/src/imports/service.ts`, `parseFile`: after finding a saved mapping under the current header signature, copy its mapping and replace **only `skipRows` with `input.skipRows ?? 0`**. The signature lookup and parser now use the same current preamble length. Saved columns, date format, delimiter, header flag, decimal separator and amount/sign settings remain intact.
- Explicit `mapping` still wins unchanged, including its own `mapping.skipRows`, even when the separate request `skipRows` differs or is omitted. Mapping suggestion and all other formats retain their existing behavior.
- Preview returns and stores the effective mapping. Preview alone does not update the saved layout. A successful commit stores that effective mapping through the existing atomic save, so the layout list's `mapping.skipRows` describes the last committed file. Its first filename remains its name. The next automatic reuse still takes that next request's preamble, never the stored value.
- No schema migration, shared type, mobile change, dependency or configuration change is required. Old stored previews are not reparsed or repaired: request a fresh preview of the original file with its current preamble before saving. Date detection, preview retention, layout deletion, reconciliation and all other backlog requests remain outside this PR.

### API contract for Claude

The only behavioral change is automatic saved CSV mapping reuse; there are no new routes or JSON fields. Existing shared types below are the exact types in `packages/shared/src/api/index.ts` and `packages/shared/src/import/{csv,types}.ts`, reused without edits. Amounts remain integer minor units, dates `YYYY-MM-DD`, timestamps ISO UTC, column indexes zero-based and preview line numbers one-based. Every route below requires `Authorization: Bearer <APP_API_TOKEN>`. Errors are exactly `{ error: string, message: string }`. Common errors: **401 `unauthorized`**, **503 `not_configured`** when the app token is unset, **500 `internal`** for unexpected server/storage failures.

**POST `/v1/imports`** — multipart/form-data, required `file` part (nonempty, at most 20 MiB). Exact optional text fields:

```ts
{
  format?: 'csv' | 'qif' | 'ofx' | 'sure_ndjson' | 'actual_csv' | 'pdf';
  accountId?: string;
  mapping?: string;          // JSON-encoded complete CsvMapping, below
  skipRows?: string;         // numeric text, current CSV preamble; omitted means 0
  preferDayFirst?: 'true' | 'false';
  fromDate?: string;         // inclusive YYYY-MM-DD
  toDate?: string;           // inclusive YYYY-MM-DD
  accountMappings?: string; // JSON object: exact source account label -> existing account ID
  currency?: string;         // three uppercase letters; destination currency takes precedence
  commit?: 'true' | 'false'; // only exact 'true' requests immediate commit
}
```

`CsvMapping` is exactly `{ delimiter: string, hasHeader: boolean, skipRows: number, dateColumn: number, dateFormat: DateFormat, amountMode: 'single' | 'debit_credit', amountColumn: number | null, debitColumn: number | null, creditColumn: number | null, invertSign: boolean, decimalSeparator: '.' | ',', descriptionColumn: number, notesColumn: number | null, categoryColumn: number | null, currencyColumn: number | null, idColumn: number | null }`. `DateFormat` is the existing shared union: `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYYMMDD`, `MM/DD/YYYY`, `DD/MM/YYYY`, `MM-DD-YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY`, `MM/DD/YY`, `DD/MM/YY`, `DD-MMM-YYYY`, `DD MMM YYYY`, `MMM DD, YYYY`, `DD-MMM-YY`. No input-validation redesign is included: send a complete valid mapping and a nonnegative integer preamble count.

**201** exactly `{ preview: ImportPreview, result: ImportCommitResult | null }`. Preview has exactly these fields:

```ts
{
  importId: string; format: ImportFormat; status: 'preview' | 'needs_mapping';
  fileName: string; accountId: string | null;
  rows: ImportPreviewRow[]; accountsToCreate: ParsedAccount[];
  errors: { line: number; message: string }[]; warnings: string[];
  counts: { total: number; new: number; alreadyImported: number; existing: number; needsAccount: number };
  csv: null | {
    headers: string[]; signature: string; suggestedMapping: CsvMapping;
    missing: ('date' | 'amount' | 'description')[];
    dateFormatAmbiguous: boolean; dateFormatCandidates: DateFormat[];
    usedSavedMapping: boolean;
  };
  mapping: CsvMapping | null; statementCheck: StatementCheck | null;
  periodStart: string | null; periodEnd: string | null;
  sourceFormat?: 'monefy';
  duplicateCandidates: { line: number; transactionIds: string[] }[];
  dateRange: { from: string | null; to: string | null; excluded: number };
  requiresDateConfirmation: boolean;
}
```

`ImportPreviewRow`, `ParsedAccount` and `StatementCheck` retain their full existing shared shapes; rows retain all source fields plus account/category resolution, fingerprint, occurrence, decision and matched transaction ID. `mapping` is the effective mapping used to parse; `csv.suggestedMapping` remains the independent suggestion, not the saved layout. Automatic reuse sets `csv.usedSavedMapping: true` and `mapping.skipRows` to the current request value (including explicit `"0"`, or 0 when omitted). Explicit `mapping` sets `usedSavedMapping: false` and keeps its own skip count. No transaction is written unless commit is requested. `result` is null except when `commit=true` and preview status is `preview`; that path uses the commit result/errors below. PDF immediate commit remains refused.

Additional errors: **400 `bad_request`** for missing file/wrong content type, empty/oversize file, unknown format, invalid mapping JSON/accountMappings/day-first text/currency/date range/destination, ambiguous account selection or PDF immediate commit; **400 `unreadable_file`** for parser failures (the failed import and original are retained); **400 `ai_disabled`** for disabled PDF extraction; **400 `import_currency_mismatch`** for a row whose currency differs from its destination. Per-row parse errors and missing mapping are returned in the 201 preview for review. Immediate commit can also return any commit error below.

Retry: preview creation has no idempotency key; another request creates another preview/original. For a known preview, read its ID before deciding to replace it. After an uncertain `commit=true` response, inspect import history and the stored status before trying another save. A fresh preview is required to correct a previously stored preview's parsing; this fix does not alter historical previews.

**POST `/v1/imports/:id/commit`** — exact JSON `{ skipLines?: number[], keepLines?: number[], createAccounts?: boolean }`; send `{}` for defaults. Skip lines are integers; keep lines are positive integers. Unknown keys are stripped by the existing schema. Named-account creation defaults to true; ordinary CSV still requires a selected destination. **200** exactly:

```ts
{
  importId: string; added: number; matched: number; skipped: number;
  accountsCreated: string[]; transactionIds: string[];
  linked: number; suggested: number; warnings: string[];
}
```

Commits consume the stored preview, including its corrected mapping, without parsing the file again. Additional errors: **404 `not_found`**; **400 `bad_request`** for absent/malformed JSON, overlapping keep/skip lines, no usable preview/rows, unconfirmed Monefy dates or an oversized atomic save plan; **400 `invalid_body`** for schema rejection; **400 `import_parse_errors`**, **400 `import_account_required`**, **400 `import_currency_mismatch`**, **400 `import_duplicates_require_review`**; **409 `conflict`** for already committed/currently saving imports or changed previously matched transactions; **409 `import_preview_changed`** for a write-time transaction/account/import race. Currency checks, duplicate keep/skip review and atomic writes are unchanged.

Retry: after timeout/500/lost response, read **GET `/v1/imports/:id`**. Committed means saved; another commit returns 409 and inserts nothing. A still-saving import retains the existing five-minute abandoned-lease recovery; do not send overlapping retries. A preview after a refusal can be deliberately retried with corrected keep/skip choices, or replaced with a fresh preview when its data/destination changed. Saved-with-warning is still committed and must not be re-imported as a retry. Repeat file previews recognize stored identities, including distinct occurrences of identical purchases; preamble changes do not create new transaction identities.

**GET `/v1/imports/:id`** — no body; **200** exactly `ImportDetail`, the existing `ImportRecord` plus `{ preview: ImportPreview | null }`. `ImportRecord` fields are exactly `id`, `format`, `status`, `accountId`, `fileName`, `contentType`, `size`, `sha256`, `r2Key`, `rowsTotal`, `rowsAdded`, `rowsMatched`, `rowsSkipped`, `error`, `periodStart`, `periodEnd`, `createdAt`, `updatedAt`, `committedAt`, with their existing shared types/nullability. Additional **404 `not_found`**. Safe read retry returns persisted status/counts/preview; it never reruns parsing or commits. Related unchanged history reads: **GET `/v1/imports`** → **200 `{ imports: ImportRecord[] }`**, **GET `/v1/vault`** → **200 `{ files: ImportRecord[] }`**, each newest 200, no body, common errors only, safe read retries. These reflect corrected counts for newly created imports.

**GET `/v1/import-mappings`** — no body; **200** exactly `{ mappings: Array<{ signature: string, name: string, accountId: string | null, mapping: CsvMapping, updatedAt: string }> }`, newest updated first. Common errors only; safe read retries. After commit, the mapping includes that committed file's effective preamble. The stored account remains display metadata, not an automatically selected destination. There is still no deletion route. No new shared declarations or mobile work is required to use the corrected automatic preview behavior.

### Regression evidence and validation

`backend/test/import-layouts.test.ts` uses invented CSVs and local Worker/D1/R2 through the actual HTTP routes. A layout is saved by a real preview/commit with two preamble lines, then reused with omitted skipRows, explicit zero, one line and three lines, for both separate debit/credit and inverted single amounts. Assertions cover exact dates/names/amounts/currencies/notes, physical row positions, all preview/commit counts, distinct identical-purchase occurrences, persisted preview, saved-layout readback, a repeated commit and a repeat export with yet another preamble. Additional cases cover multipart immediate commit, explicit headerless mappings, explicit mapping precedence over the same saved header, unreadable-line acknowledgement, duplicate review, conflicting keep/skip, current destination selection, unresolved destination refusal and currency mismatch.

Before the service fix, **11 of the initial 14 cases failed**, including an immediate commit that silently omitted both opening purchases; the three explicit-mapping cases already passed. After the fix, the initial **84 targeted tests passed** across layout, imports, import-safety and build-check suites. One further same-header explicit-mapping regression was added for the final gate. Existing tests cover date periods, stale previews, write races, atomic rollback, undo, Monefy and OFX/QIF/mocked PDF safeguards. No provider or Plaid call is needed; every fixture/response is invented or mocked.

Changes are confined to `backend/` and this appended entry. No mobile, Claude-log, shared, root configuration, workflow, credentials, provider switch, dependency or lockfile edits. No deployment, production migration or real-data operation. Full-check results are recorded below before the sole branch push.

**Final validation: `npm run check` passed — 1,462 tests** (shared 118, connectors 346, Worker 360 including all 15 new layout cases, deployment/runtime/recovery 46, mobile 592), plus typecheck, lint and formatting. Node **24.22.1**, npm **11.9.0**. Checks used process-local `NODE_OPTIONS=--max-old-space-size=6144`, `EXPO_OFFLINE=1`, `XDG_CONFIG_HOME=/tmp/manaclaude-test-config`, `WRANGLER_LOG_PATH=/tmp/manaclaude-wrangler` and `WRANGLER_SEND_METRICS=false`; no repository or published environment settings changed. Main remained `61084af` at the final fetch. Only this validation paragraph was appended after the full gate and checked for formatting; the tested implementation is unchanged. The original log bytes are preserved, and `git diff --check` passes. Open and attach this single focused PR, then stop; do not merge, deploy or start further backlog work.

## 2026-11-14 — CSV date detection with unreadable lines

Read `CLAUDE.md`, `AGENTS.md`, and both complete handoff logs in that order, including every backend-request section. GitHub confirmed **PR #31 merged** as **`b1b059cd192a9622d7f6f2b330570f0fc37dfe3c`**, and fetched main contained that merge before starting `codex/csv-usable-date-evidence`. After the chat paused, main advanced through #32/#33; read their complete new Claude-log entries and updated this branch to **`0ca2c03f31dca624a3eb36f42fec7065d5abe951`** before final validation. Their mobile/workflow changes are inherited, not part of this PR. The saved-preamble fix (#31), backend link completion (#28), and mobile link adoption (#30) are already delivered. This task addresses only Claude's “One unreadable line hides the date format” request.

### Implementation and defaults

- `packages/shared/src/import/csv.ts`, `suggestCsvMapping`: use the existing detector to identify cells readable in at least one supported date format, then detect a common format over those usable cells. No public types or other shared implementation changed. The existing preference order, day-first option, candidate list and ambiguity calculation are reused unchanged.
- Filtering applies only to date evidence. The original file still goes through `parseCsvWithMapping` in full; unreadable dates, impossible calendar dates, missing date cells and footers remain explicit `{ line, message }` errors. No date is fabricated and no error row becomes a transaction. Commit still requires every parse-error line in `skipLines`.
- Preserve the existing bounded sample (up to 199 body records after the header/preamble). Empty/all-invalid samples, missing date columns and mutually incompatible readable formats still require manual mapping. There is no majority vote or per-row format switching. A single usable date remains sufficient under the existing detector; day/month ambiguity is still reported even then. A valid date only beyond the sample does not cause a guess from an otherwise unusable sample.
- Explicit and saved mappings still take precedence. A date readable in another format remains an error under the chosen explicit format. #31's current-request preamble behavior is untouched. Existing stored previews are immutable: make a fresh preview to benefit from corrected suggestion.

### API contract for Claude

No route, public field, schema or status code is added. The exact existing nested `CsvMapping`, `DateFormat`, `ImportPreviewRow`, `ParsedAccount`, `StatementCheck` and `ImportRecord` definitions and the complete general-import contract remain as documented in the preceding #31 entry and in `packages/shared/src/api/index.ts` / `src/import/{csv,types}.ts`. The affected CSV route behavior is below. All requests require `Authorization: Bearer <APP_API_TOKEN>`; JSON errors are exactly `{ error: string, message: string }`. Common errors: **401 `unauthorized`**, **503 `not_configured`** (app token absent), **500 `internal`** (unexpected server/storage failure). Dates remain `YYYY-MM-DD`, amounts integer minor units and line numbers one-based under the existing CSV parser.

**POST `/v1/imports`** — multipart/form-data. Required `file`: nonempty upload, at most 20 MiB. Exact optional text fields: `format` (existing `csv | qif | ofx | sure_ndjson | actual_csv | pdf`; use `csv` here), `accountId`, `mapping` (JSON-encoded complete `CsvMapping`), `skipRows` (numeric preamble count, default 0), `preferDayFirst` (`'true' | 'false'`), `fromDate` / `toDate` (inclusive calendar dates), `accountMappings` (JSON object of source account label to destination ID), `currency` (three uppercase letters), `commit` (only exact `'true'` requests immediate save).

**201** exactly `{ preview: ImportPreview, result: ImportCommitResult | null }`. The CSV preview retains this exact field shape, with the existing nested types cited above:

```ts
{
  importId: string; format: ImportFormat; status: 'preview' | 'needs_mapping';
  fileName: string; accountId: string | null;
  rows: ImportPreviewRow[]; accountsToCreate: ParsedAccount[];
  errors: { line: number; message: string }[]; warnings: string[];
  counts: { total: number; new: number; alreadyImported: number; existing: number; needsAccount: number };
  csv: null | {
    headers: string[]; signature: string; suggestedMapping: CsvMapping;
    missing: ('date' | 'amount' | 'description')[];
    dateFormatAmbiguous: boolean; dateFormatCandidates: DateFormat[];
    usedSavedMapping: boolean;
  };
  mapping: CsvMapping | null; statementCheck: StatementCheck | null;
  periodStart: string | null; periodEnd: string | null;
  sourceFormat?: 'monefy';
  duplicateCandidates: { line: number; transactionIds: string[] }[];
  dateRange: { from: string | null; to: string | null; excluded: number };
  requiresDateConfirmation: boolean;
}
```

Behavior: without an explicit/saved mapping, usable dates plus one unreadable line now produce `status: 'preview'`, a detected `mapping`, all readable transactions exactly once (including identical purchase occurrences), and the unreadable line in `errors`. `counts.total` counts readable rows, not errors. For example, two `23/11/2026` purchases around an unreadable line produce two November 23 rows and one error, not `missing: ['date']`. `result` is null unless an immediate commit succeeds. With no consistent usable date evidence, return `status: 'needs_mapping'`, `mapping: null`, `csv.missing` containing `date`, no candidates and no parsed rows, as before; an explicit mapping is needed before row-level parsing.

Ambiguous readable day/month dates still set `csv.dateFormatAmbiguous: true`, return both candidates, and warn `Dates could be MM/DD/YYYY or DD/MM/YYYY; read as <format>. Change it if that is wrong.` Backend preference remains explicit `preferDayFirst`, otherwise day-first for INR and month-first otherwise. Generic CSV ambiguity is still exposed through `csv`; `requiresDateConfirmation` is the existing Monefy-specific flag. The existing mobile `needsDateConfirmation` gate requires an explicit choice for unsaved ambiguous CSV layouts. This change does not introduce or remove a backend generic-CSV ambiguity gate.

Additional errors: **400 `bad_request`** for malformed multipart/missing file, empty/oversize upload, invalid format/mapping JSON/account mappings/preference/currency/date range/destination, ambiguous destination selection, or PDF immediate commit; **400 `unreadable_file`** for a parser failure; existing **400 `ai_disabled`** for PDF; **400 `import_currency_mismatch`** for destination-currency disagreement. Per-line errors appear in the 201 preview, not as an upload rejection. With `commit=true`, those same errors now cause **400 `import_parse_errors`** before any transaction is written; immediate commit cannot acknowledge error lines and therefore cannot bypass review. Other commit errors below still apply.

Retry: preview creation has no idempotency key and creates another stored preview/original each time. Request a fresh preview to correct an old `needs_mapping` result; never assume a stored preview was reparsed. After an uncertain immediate-save response, inspect import history/status before attempting another save. Preview retention is unchanged.

**POST `/v1/imports/:id/commit`** — exact JSON `{ skipLines?: number[], keepLines?: number[], createAccounts?: boolean }`; `{}` uses defaults, named-account creation defaults to true. Skip lines are integers, keep lines positive integers; unknown keys retain the schema's existing stripping behavior. **200** exactly:

```ts
{
  importId: string; added: number; matched: number; skipped: number;
  accountsCreated: string[]; transactionIds: string[];
  linked: number; suggested: number; warnings: string[];
}
```

Every unreadable line must be explicitly present in `skipLines`; `keepLines` cannot repair it, nor does skipping a different readable line acknowledge it. An unacknowledged error gives **400 `import_parse_errors`**, exactly `{ error: 'import_parse_errors', message: 'Some rows could not be read. Correct the file or explicitly skip those lines before saving.' }`. Nothing is saved, and the import remains previewable/retryable. A reviewed retry can omit those lines plus any deliberately deselected readable rows; it saves only the remaining eligible rows, preserves identical occurrences, and includes acknowledged errors in `skipped`.

Other existing errors: **404 `not_found`**; **400 `bad_request`** (malformed JSON, overlapping keep/skip, no usable preview/rows, unconfirmed Monefy dates, excessive save plan); **400 `invalid_body`**; **400 `import_account_required`**, **400 `import_currency_mismatch`**, **400 `import_duplicates_require_review`**; **409 `conflict`** for already committed/currently saving or changed matched records; **409 `import_preview_changed`** for write-time account/transaction/import changes. Destination checks, duplicate review and atomic writes are unchanged.

Retry: after a known refusal, deliberately retry the same import with reviewed choices. After timeout/500/lost response, read the detail first. Committed means saved; resending commit returns 409 and inserts nothing. Still-saving imports retain the five-minute abandoned-lease recovery, with no overlapping retries. Changed data/destinations need a fresh preview. Saved-with-warning is committed and must not be imported again as a retry.

**GET `/v1/imports/:id`** — no body; **200** exactly `ImportDetail` (`ImportRecord` plus `{ preview: ImportPreview | null }`). `ImportRecord` fields remain `id`, `format`, `status`, `accountId`, `fileName`, `contentType`, `size`, `sha256`, `r2Key`, `rowsTotal`, `rowsAdded`, `rowsMatched`, `rowsSkipped`, `error`, `periodStart`, `periodEnd`, `createdAt`, `updatedAt`, `committedAt`, with their existing types/nullability. Additional **404 `not_found`**. Safe read retries return persisted preview/errors/status/counts, without parsing or saving again. **GET `/v1/imports`** has no body and returns **200 `{ imports: ImportRecord[] }`**, newest 200; common errors only, safe read retry. It can locate an uncertain immediate-save attempt.

**Mobile changes needed: none.** Existing date-choice, unreadable-line acknowledgement and per-row review controls already consume this contract; the backend/shared fix makes the usable preview reachable automatically. No new shared declarations, migration or dependency is required. No mobile file or Claude log was edited.

### Regression evidence and validation

- `packages/shared/test/import-csv.test.ts`: 29 invented-data cases across all fourteen date formats; malformed/impossible/empty dates and footers; default/day-first/month-first ambiguity and equal interpretations; empty/all-invalid/missing-column/incompatible/bounded-sample evidence; strict explicit parsing. Before the fix, 20 cases failed, reproducing hidden formats and lost ambiguity; all 29 pass with the fix.
- `backend/test/import-csv-dates.test.ts`: 15 HTTP cases with local Worker/D1/R2. Verify exact row dates/amounts/line numbers and distinct fingerprints, stored preview readback, refusal without acknowledgement (including keep instead of skip), corrected commit, deliberate readable-row exclusion, persisted result counts and repeated-commit refusal, immediate-commit refusal, currency/preferences/ambiguity, missing evidence and explicit format precedence.
- Existing #31 `import-layouts.test.ts` passes unchanged, including saved layouts with omitted/zero/shorter/longer preambles, explicit mappings, debit/credit and inverted amounts, duplicate occurrences, immediate commit and review safeguards. Existing import, safety and build-check suites pass too. Initial HTTP validation found four test-fixture accounts missing their required type; corrected the fixtures and reran all 15 new HTTP cases successfully. A typecheck found an inferred optional field incompatible with `Record<string, string>` in the parameter table; the table now declares its intended type.
- All fixtures and external responses are invented/mocked. No provider or Plaid call, flag change, credential change, private data, production migration or deployment. Changes are confined to the authorized CSV function, its new shared/backend regression tests and this append-only log. No preview-retention, layout-deletion, reconciliation or other backlog work. The whole-repository check on updated main follows; only then will this single branch be pushed and its focused PR opened/attached.

**Final validation: `npm run check` passed — 1,655 tests** (shared 147, connectors 346, Worker 375, deployment/runtime/recovery 46, mobile 741), plus typecheck, lint and formatting. This includes all 44 new regressions and all 15 unchanged #31 saved-layout cases. Node **24.22.1**, npm **11.9.0**. Updated installed dependencies with `npm ci` against main's committed lockfile; the first attempt failed on the unavailable default npm cache, and the retry using `/tmp/manaclaude-npm-cache` succeeded without manifest/lockfile changes. Checks used process-local heap/Expo/Wrangler temporary-directory settings and that temporary npm cache only. Main remained `0ca2c03` at the final fetch. The full gate passed on the final implementation; only this validation paragraph was appended afterward and checked for formatting. The original handoff bytes are preserved and `git diff --check` passes. No browser/physical-device run was performed for this parser-only change. Open and attach one focused PR, then stop; do not merge, deploy or start other backlog work.

## 2026-11-15 — Account/date ownership of Monefy and bank history

Read `CLAUDE.md`, `AGENTS.md`, and both complete handoff logs in order, including every backend-request section. GitHub confirms **#34 merged** as **`b89c945622df5f143f7edacb83fe2bd80522c1c4`**, also the fetched main used for `codex/account-history-policy`. #31/#34's CSV fixes and #28/#30's backend/mobile link completion are inherited and not repeated. Only `backend/` and this appended log change. No shared/mobile, Claude-log, connector, root/workflow, dependency/lockfile, provider-switch or credential implementation changes.

### Behavior, defaults and safe transitions

- Migration **0010** adds `history_policy`, `history_bank_reviews`, and ephemeral `history_write_guard`. It does not rewrite financial history. Version 0 means no policy has been activated: GET returns `{ defaultCutoff: null, accounts: [] }`, preserving existing deployments' ingestion behavior. A deliberate save requires a real default cutoff; there is no automatic activation and no unrestricted/disable exception after activation.
- The default applies immediately to existing **connected checking, savings, credit-card, loan and mortgage accounts**, and to future accounts discovered in those kinds. No per-account entry means inherit the latest default with **no replacement months**. An explicit `default` entry inherits subsequent default-date changes but retains its explicit months; `custom` retains its own cutoff and months; `monefy_only` accepts Monefy on every date and admits no bank transactions. Full policy replacement removes omitted overrides, returning those accounts to default inheritance. Every save is reviewed again and increments the version, even if the normalized configuration is unchanged.
- Cutoff is the **first bank-owned day**. Before it, Monefy owns history except explicitly selected whole calendar months. Months are inclusive from first through last day, including leap days, and must finish strictly before cutoff; the cutoff's own month cannot be selected. Every scattered Monefy entry in a selected month is excluded too. No month is inferred from missing rows, and no date or amount is synthesized.
- Cash, unconnected accounts and investment/other kinds remain independent regardless of another account's rule. Their Monefy rows are not excluded. Holdings, activities and lots remain outside bank transaction date filtering. Current provider balances/snapshots are saved independently, including when transactions are excluded or their guarded batch must retry. A transaction save/review does not calculate or change a balance.
- Monefy uses existing explicit `accountMappings` (exact source label → existing account ID), or an explicit single-account `accountId`. It **never auto-attaches to a connected/provider-identified account by matching a label/mask**, at preview or commit. Unconnected file-account reuse retains existing behavior. Without a mapping it can still create an independent history account. This is not cross-provider account merging.
- Activation/change refuses if saved Monefy falls in a proposed bank period, saved bank transactions fall in a proposed Monefy period, unresolved existing boundary pairs remain, or bank reviews are pending. The preview identifies transactions/imports. Nothing is deleted, excluded from reports, or rewritten. For an import conflict, deliberately undo the identified import through the existing UI, save the reviewed policy, then preview the **unchanged original** again under it; undo removes that import's entire contribution, so review its other accounts too. For bank-history conflicts, select compatible periods; this PR supplies no bank-history deletion/migration operation. Old ambiguous overlaps without recorded review decisions are refused. Explicit keep decisions made by these new import/bank flows are retained as reviewed pairs.
- Every import and every bank transaction data batch checks policy version **inside its atomic D1 batch**, including version 0, so an in-flight old writer cannot bypass first activation. Active-policy writes also compare a database snapshot of account identity, transaction review fields and bank-review state inside that batch. Policy/review saves use the same guard. Concurrent data changes cause a retryable conflict, not a partial save. A balance-only refresh does not invalidate a policy preview. These conservative guards can invalidate a review after an unrelated history change; clients must reload rather than silently substitute a token.
- Bank ingestion is centralized in `applySyncResult`, covering initial, manual, force, Repair, scheduled cron, continuation and replay. Filtering precedes transaction planning and also protects excluded existing rows from provider removals/pending expiry. A provider correction moving a saved row into an excluded date leaves the existing saved version intact and reports an excluded incoming row. Source selection does not authorize retroactive deletion. Connections with governed accounts disable amount-based claiming of unlinked imports/manual rows and heuristic pending matching; provider-ID matching remains.
- Boundary candidates have the same account, currency and signed amount within **three calendar days**; names are not proof. Import-side candidates retain explicit keep/skip review. Bank-side new rows/corrections wait in a persisted queue containing their unchanged normalized provider financial fields and identities; corrections retain their previous saved version. Saving the queue and advancing the provider cursor is atomic, so review does not depend on fetching that row again. Queue writes share the existing 1,200-row continuation budget. Identical purchase IDs remain separate, while repeat responses do not create extra queue items. A removed or now-excluded provider proposal becomes obsolete; changed proposals require new review. Skipping a correction keeps the old saved transaction. Keeping never merges with Monefy or copies its metadata.

### API contract for Claude

All routes require the existing `Authorization: Bearer <APP_API_TOKEN>`. Errors are exactly `{ error: string, message: string }`. Common: **401 `unauthorized`**, **503 `not_configured`**, **500 `internal`**. JSON writes also return **400 `bad_request`** for malformed/missing JSON and **400 `invalid_body`** for invalid fields. New request objects reject unknown keys. Dates/months are calendar strings, amounts integer minor units, and tokens opaque 64-character lowercase hex. Reuse existing full shared `Transaction`, `ImportPreviewRow`, `ImportRecord`, `ImportCommitResult`, `ConnectionSyncReport` shapes; Claude should add only the fields/types below when building the screens after merge.

```ts
type HistoryPolicy = {
  defaultCutoff: string | null; // null ONLY in version-0 reads; preview/save require a date
  accounts: Array<
    | { accountId: string; mode: 'default'; replacementMonths: string[] }
    | { accountId: string; mode: 'custom'; cutoff: string; replacementMonths: string[] }
    | { accountId: string; mode: 'monefy_only' }
  >;
};
type SourcePeriod = {
  source: 'monefy' | 'bank' | 'independent';
  from: string | null;
  to: string | null; // inclusive; null is unbounded
};
type AccountHistory = {
  accountId: string;
  effective: null | {
    cutoff: string | null;
    replacementMonths: string[];
    origin: 'default' | 'custom' | 'monefy_only';
  };
  periods: SourcePeriod[];
  coverage: { status: 'unknown' | 'unavailable'; complete: false; message: string };
};
type HistoryRead = { version: number; policy: HistoryPolicy; accounts: AccountHistory[] };
type PolicyPreview = {
  expectedVersion: number;
  policy: HistoryPolicy;
  previewToken: string;
  allowed: boolean;
  conflicts: Array<{
    accountId: string;
    transactionId: string;
    importId: string | null;
    reason: 'monefy_in_bank_period' | 'bank_in_monefy_period';
  }>;
  boundaryCandidates: Array<{ bankTransactionId: string; monefyTransactionIds: string[] }>;
  pendingBankReviews: number;
  accounts: AccountHistory[];
  warnings: string[];
};
type BankHistoryReview = {
  id: string;
  status: 'pending' | 'kept' | 'skipped' | 'obsolete';
  transaction: Transaction; // proposed bank row, not necessarily saved
  existingTransaction: Transaction | null; // previous saved row for a correction
  candidates: Transaction[]; // live Monefy candidates at this read
  eligible: boolean; // current policy/account identity permits keep
  previewToken: string;
};
```

Policy limits: at most 200 account configurations and 240 explicit months per configured account. Duplicate accounts/months, unknown IDs, unconnected/unsupported accounts, invalid dates, cutoff-month/overlapping months, and null default on preview/save return 400 `invalid_body`. Account entries and month lists are returned sorted. With no explicit entry, newly discovered eligible accounts inherit the current default immediately; no mobile acknowledgement is needed before that configured default applies. Coverage is `unavailable` for no connection or disconnected/repair-needed connections, otherwise `unknown`; **neither status ever certifies completeness**, including after successful sync.

| Method and exact route                     | Exact request                                                              | Success                                                                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/history-policy`                   | No body                                                                    | **200 `HistoryRead`**                                                                                                                         |
| `POST /v1/history-policy/preview`          | `{ policy: HistoryPolicy }`                                                | **200 `PolicyPreview`**, even when `allowed:false`; no writes or provider calls                                                               |
| `PUT /v1/history-policy`                   | `{ policy: HistoryPolicy, expectedVersion: number, previewToken: string }` | **200 `HistoryRead & { replayed: boolean }`**                                                                                                 |
| `GET /v1/history-policy/bank-reviews`      | No body                                                                    | **200 `{ reviews: BankHistoryReview[] }`**, pending only, ID order                                                                            |
| `GET /v1/history-policy/bank-reviews/:id`  | No body                                                                    | **200 `{ review: BankHistoryReview }`**, includes resolved/obsolete records; **404 `not_found`** if absent                                    |
| `POST /v1/history-policy/bank-reviews/:id` | `{ previewToken: string, decision: 'keep' \| 'skip' }`                     | **200 `{ id: string, decision: 'keep' \| 'skip', transactionId: string \| null, replayed: boolean }`**; transactionId for keep, null for skip |

Policy PUT additional errors: **409 `history_transition_conflict`** when current history refuses the change (read preview for IDs/actions), **409 `history_policy_changed`** for a stale version/token or a write race. Retain the original normalized request/token after a lost response: if it is still the immediately saved revision, the same PUT returns `replayed:true` without changing history/version. If another revision superseded it, reload and deliberately review again. Never automatically refresh a token and resubmit old choices.

Bank-review POST additional errors: **404 `not_found`**; **409 `history_policy_changed`** for changed candidates/history/policy or a write race; **409 `history_review_resolved`** for a resolved/obsolete record or conflicting repeat; **409 `history_review_changed`** when a correction's saved transaction changed since the proposal (sync again to refresh the proposal; old history stays); **409 `history_transaction_excluded`** if keep is no longer permitted. Exact same token+decision replays a resolved outcome with `replayed:true` without another transaction write. After an uncertain answer, GET this ID and/or retry the exact original request. After a newer provider proposal, review its new token; never reuse an old decision. A skip applies to that exact provider financial signature; changed provider content is reconsidered. A previously kept row later removed is not recreated by replaying its old decision. There is no merge or undo-review route. Keeping a correction applies only its proposed changed fields and preserves user notes/categories; a stale saved baseline refuses.

All policy preview/save and bank-review reads/writes can return **409 `history_review_too_large`** when the serialized review state exceeds **1,000,000 UTF-8 bytes**. This foundation compares state in SQL without triggers; it refuses before returning/binding an oversized D1 value. The snapshot is database-wide, and active-policy import/sync transaction writes use it too: at this limit those writes stop safely (sync reports error), while current sync balance reads still save. A bounded revision/index implementation is required for larger datasets; do not promise arbitrary multi-year capacity or production CPU/quota safety from these tests. The state includes transaction identity/review fields and saved bank proposals, not uploaded file bytes. No pagination/retention/deletion work is introduced here.

#### Existing import routes: additive fields and source filtering

**POST `/v1/imports`**, multipart: the exact request fields and existing error/status contract in #31/#34 above are retained (`file`, `format`, `accountId`, `mapping`, `skipRows`, `preferDayFirst`, `fromDate`, `toDate`, `accountMappings`, `currency`, `commit`). `format:'csv'` still detects Monefy. **201 `{ preview: ImportPreview, result: ImportCommitResult | null }`**; Monefy's preview now includes:

```ts
historyPolicy?: {
  version: number;
  excludedCount: number;
  excludedRows: Array<ImportPreviewRow & {
    exclusionReason: 'bank_cutoff' | 'replacement_month';
  }>;
  excludedTotals: Array<{
    accountId: string; currency: string; count: number;
    inflow: number; outflow: number; // positive totals in original minor units
  }>;
  accounts: Array<{ accountId: string; periods: SourcePeriod[] }>;
};
reviewedBoundaryPairs?: Array<{
  monefyTransactionId: string; bankTransactionIds: string[];
}>; // committed explicit keep decisions; not a writable request field
```

`preview.rows`/`counts` contain only rows admitted by source policy after any explicit file date bounds. `historyPolicy.excludedRows` preserves the other parsed rows with original identities/amounts and reasons. `dateRange.excluded` continues to count only rows outside explicit `fromDate`/`toDate`; it does not include policy exclusions. `errors` remains parser errors, separate from both exclusions. Existing currency mismatch and unsupported transfer/mixed-currency errors remain enforced **before** policy filtering. The unchanged original upload remains in R2. Preview creation still has no retry key and stores another original/record on each request.

**POST `/v1/imports/:id/commit`** keeps `{ skipLines?: number[], keepLines?: number[], createAccounts?: boolean }` and **200** `{ importId, added, matched, skipped, accountsCreated, transactionIds, linked, suggested, warnings }`, plus optional **`policyExcluded: number`** for Monefy. `skipped` includes policy exclusions, deliberately skipped readable rows and acknowledged parse errors, each once; explicit date-range exclusions remain outside that count. An all-policy-excluded file may commit with added 0 and its explicit exclusion count, but only after all parser errors are acknowledged. Keep cannot override ownership. A changed policy requires a fresh preview of the original: **409 `history_policy_changed`**. A changed set of duplicate IDs on a kept line requires new review: **409 `import_preview_changed`**. Inside-batch history races also return `history_policy_changed`. All prior parse/date/currency/account/duplicate/atomic-plan/lease errors remain. An oversized state adds `history_review_too_large`.

**GET `/v1/imports/:id`** remains **200 `ImportRecord & { preview: ImportPreview | null }`**, including the persisted additions; 404 if absent. After an uncertain commit, read it first: committed means saved, repeat commit remains 409, and saving retains the five-minute recovery lease. A refusal leaves the preview retryable; stale policy/data requires a fresh preview. **DELETE `/v1/imports/:id/transactions`** retains its no-body **200 `{ removed: number }`**, prior conflicts/404, and repeat-undo 0. Undo does not remove the original or change policy; reimport is reevaluated under current policy. It can invalidate bank-review candidates, so reload their tokens after undo. Generic CSV/OFX/QIF/PDF remain their existing independent statement imports, not reclassified as Monefy or bank-provider ingestion.

#### Existing sync route and scheduled behavior

**POST `/v1/connections/:id/sync`**, no body, optional `?force=true`, retains **200** `{ connectionId, connectorId, outcome, more, status, error, summary, skippedBecause? }` and existing authentication/missing-ID/config errors. `outcome` remains `ok | error | needs_repair | skipped`; summary remains null when unsuccessful. When present, its exact fields are `accountsCreated`, `inserted`, `updated`, `removed`, `linked`, `suggested`, `holdings`, `activities`, `warnings`, `remaining`, `more`, plus:

```ts
historyPolicy: {
  version: number;
  excluded: number;
  pendingReview: number;
  skippedByReview: number;
  coverage: 'unknown';
}
```

`excluded` counts rows rejected from this provider response, not deleted rows. `pendingReview` counts persisted pending proposals for the returned accounts after this batch; `skippedByReview` counts matching explicitly skipped proposals in this plan. `remaining`/`more` also cover proposals not yet persisted within the write budget. `more:false` means no remaining writes for this response, **not** no reviews or complete provider history. Surface pending reviews even on an otherwise healthy connection. A policy/history race appears as `outcome:'error'` with its safe message; the old cursor remains and the existing retry scheduler retries. Balances may already be current. No new cron, endpoint, provider call, credential behavior or forced-sync bypass is added.

### Screens, rollout order and remaining limits

1. Apply migration 0010 before this Worker, through the existing reviewed release process. **No production migration/deployment was performed here.** Do not roll back to an older Worker while policies are active: old writers do not understand these guards. A rollback needs a stopped/drained-writer operation and reviewed data plan.
2. Claude builds a history-source settings/review screen: default cutoff, account default/custom/Monefy-only controls, explicit multi-select replacement months, inclusive per-account source timeline, unknown/unavailable coverage, conflicts/import links and a deliberate save using the exact preview token/version. Clearly say “the entire selected account/month replaces Monefy, including scattered entries.” No empty-month inference or automatic default based on the last export row.
3. Prefer configuring the default **before first bank sync**, so newly discovered accounts inherit it. Then connect the bank, map each Monefy source label explicitly to its bank ID, and upload the complete original. If the bank was already connected/synced, the transition preview may refuse conflicting existing bank history; use compatible periods rather than silently removing it. No cross-provider attachment by name is supplied.
4. Claude updates Monefy review/results to show policy-excluded rows/counts/totals separately from parse errors, file-date exclusions and manual unticks. Keep error acknowledgement and duplicate review. A policy conflict requires a fresh preview; never silently recycle stale keep decisions. Preserve the saved-with-warning and interrupted-save flows.
5. Add a bank-review inbox reachable from sync results and history settings, showing the proposal, previous saved version for corrections, and every Monefy candidate. Offer **Keep both** or **Skip this bank proposal**, explain that skipping a correction preserves the old bank row, and refresh after each decision because tokens can change. Handle obsolete proposals and exact retry/readback as above. Keeping a held row does not run ATM/transfer post-processing synchronously; subsequent existing maintenance/matcher flows can examine it.
6. This is source ownership and review, **not a provider backfill service**: selecting months does not widen connector request windows, rewind opaque provider cursors, or establish history completeness. Existing connector limitations may make an approved month unavailable, especially if selected after an incremental cursor already passed it. No oldest-returned/stored date is treated as coverage proof. A separately verified provider backfill/coverage implementation is needed to guarantee retrieval of such older months. Current balance freshness is independent of this limitation.
7. Duplicate review is deliberately narrow: exact signed amount/currency/account within three days, with no fuzzy merchant matching or metadata merging. Different amounts, longer posting delays and provider identity changes can evade it. Date windows never guarantee zero duplicates. Monefy transfers, mixed-currency accounts and unverified localized transfer semantics remain explicit unsupported/error cases; no semantics were invented. Original identity and occurrence multiplicity stay intact.
8. The private production backup/restoration drill and physical Android validation remain prerequisites for a real-data trial. Recovery tests here use invented local data only; no live provider or Plaid calls, private data, flag/secret changes, production operation, migration or deployment occurred. Investment-holdings fixes and unrelated backlog remain outside this PR.

### Validation

New invented-data suites cover calendar boundaries/leap years, per-account overrides and untouched cash/manual/investment history, partial-month replacement, full original retention, repeated purchases/imports/syncs, parse-error acknowledgement, stale previews/tokens, concurrent policy saves and both orders of import/sync races, safe activation/refusal/undo/reimport, boundary keep/skip/corrections/obsolete proposals/retry/continuation, balances, and initial/manual/forced/repair/scheduled/cron/continuation/replay entry paths. Query-meter assertions keep the mocked sync entry invocations below 50 D1 statements. The recovery fixture now round-trips **52 tables** and four originals, including a saved policy and pending bank review, then resolves the review only on the restored disposable target and verifies the source stays pending. Existing #31 preamble and #34 date-format tests are unchanged.

The first repository check reached the tests but overlapped the final retry-contract refinement; its earlier assertion expected a second skip to conflict and failed once exact replay was implemented. That assertion now checks successful idempotent replay. A recovery-fixture date initially triggered the FX runner's correctly earlier-history backfill; the new history fixture now stays inside the pre-existing FX window. An unused import and an initial GET-with-body test-harness mistake were corrected. Final full-check results follow before pushing.

**Final validation: `npm run check` passed — 1,697 tests** (shared 147, connectors 346, Worker 417, deployment/runtime/recovery 46, mobile 741), plus typecheck, lint and formatting. All 42 new history regressions and the expanded local restoration drill pass. Node **24.22.1**, npm **11.9.0**; process-local heap, offline Expo and temporary Wrangler/config directories only. The final fetch still has main at `b89c945`. The gate ran on the final implementation; only this validation note and an API-table Markdown escape correction followed, with formatting and `git diff --check` verified afterward. Prior log bytes remain unchanged. Open and attach one coherent backend PR, then stop; no merge, deployment or production migration.

## 2026-11-15 — Bounded history-policy concurrency after PR #35

Read `CLAUDE.md`, `AGENTS.md`, and both complete handoff logs in order, including all backend requests. GitHub confirms **PR #35 merged** at **`de6f9bcfc21f80e36b9e4ca5e0780209d324ba5b`**, the fetched latest main used for `codex/bounded-history-concurrency`. Its head CI and Browser tests succeeded; its review submissions and discussion/comment lists were empty. This is one focused follow-up to #35, not a repeat implementation or the investment-holdings task.

### Implementation and concurrency guarantees

- **Migration 0011** adds a singleton `history_revision` and **15 database triggers**. Each relevant row write replaces its revision with 32 random bytes encoded as 64 lowercase hex characters, in the writer's own SQL transaction. The revision has fixed storage/binding size; it is not a timestamp, row count or incrementing JavaScript number. Editing then restoring the original values still invalidates a preview; new writes after restoring a complete backup do not reuse a counter sequence. No historical financial rows are rewritten or scanned by this migration.
- `history/store.ts` replaces the database-wide JSON aggregation/comparison and its 1,000,000-byte refusal with an indexed singleton lookup/comparison. The existing internal `historySnapshot` helper now returns this revision. Policy and bank-review preview tokens still hash their reviewed input with the private revision; it never becomes a new public field. Policy version and revision are checked inside the same D1 batch as all policy/review/import/sync effects. Failed batches roll back financial changes, queue/cursor changes, revision updates and guards together. There is no long-lived lock, lease to expire or new background job.
- All transaction INSERT/UPDATE/DELETE operations invalidate reviews, including fields omitted by #35's old snapshot (such as notes, receipt/transfer pointers and recurring association when a writer does not change `updated_at`). Account insertion/deletion and changes to `id`, `type`, `currency`, `connection_id` or `external_id` invalidate them. Balance/as-of/available-balance/snapshot refreshes and account display-only changes do not. All policy and bank-review writes invalidate them. Committed import insertion/deletion, transitions to/from committed, and changes to committed preview JSON also invalidate them: these records supply the persisted reviewed boundary pairs, which the old snapshot omitted. Preview upload, commit-lease acquisition/release and error-message updates alone do not invalidate an import's own plan.
- `sync/apply.ts` now re-reads account identity **after** capturing the revision and after saving the independent balance batch. It checks the planned provider-ID/account/connection mapping against those current accounts. Previously a change between the first account read and snapshot capture could leave stale account identity in the filtering plan while passing the new snapshot. A detected change refuses transaction/cursor effects and leaves the independently observed balance saved. Initial/manual/forced/repair/scheduled/continuation paths still use this shared writer.
- The concurrency fence remains deliberately database-wide: an unrelated transaction edit can require a fresh preview/retry. Its comparison cost and payload are now bounded independently of history size. Triggers add one singleton update per affected row, so write work scales with the writer's existing row batch, not total stored history. They execute within SQLite, without an extra Worker/D1 API call per row. This is optimistic concurrency, not a claim of lock-free database storage or zero contention.
- Reviewed keep/skip decisions, exact policy/decision replay, provider cursors, import leases, atomic activation, unchanged original uploads and independent balances retain their existing semantics. No provider window, cursor rewind, backfill, coverage inference, metadata merge or investment reconciliation is added.

### Writer audit and trigger compatibility

Audited SQL and table-helper writers under all of `backend/src`, including callers through API, MCP and scheduled jobs. Enforcement is attached to database tables, so a raw SQL, bulk or future helper write cannot forget an application-level revision increment:

- Transactions: `imports/service.ts` commit/undo (including children); `sync/apply.ts` insert/update/removal and transfer cleanup; `history/reviews.ts` keep/corrections; `services/{cash,cash-deletion,edits,splits,links,matcher,rules,seed}.ts`; `receipts/service.ts` attach/move; `api/edits.ts` receipt detach; manual AI jobs `ai/jobs/{merchants,categorize,recurring}.ts`; bounded `nightly/{transactions,analysis}.ts`. Split replay and ignored inserts that write no rows leave the revision alone. User edits, rules, transfers, receipts and recurring writes are covered even with the same clock tick. Connectors only produce plans; backend sync persists them, so no connector edit is needed.
- Accounts: `services/{accounts,account-editing,account-deletion,cash,seed}.ts` and `sync/apply.ts`. Cash balance effects and default-wallet/display changes alone are intentionally independent; a transaction accompanying a cash effect still advances the transaction fence. Account deletion/default promotion is covered by the deletion trigger. Balance provenance tables and snapshots do not determine source ownership.
- Review inputs: every `history_policy` and `history_bank_reviews` write; import committed status/preview changes, including undo and stored boundary decisions. Categories/rules/merchants/receipts/transfer links/recurring/connection health outside these tables do not themselves determine source/date ownership or candidate identity; their transaction effects are covered. Connection health remains display-only for honest unknown/unavailable coverage. FX, holdings, activities, lots, credentials and job scratch state remain outside this transaction-policy fence.
- Audited every `meta.changes` consumer. D1 includes trigger side effects in this number. Transfer activation now checks the two bounded `RETURNING id` results instead; import undo reads SQLite `changes()` immediately after DELETE in the same atomic batch, so `{ removed }` still counts only removed transactions. Remaining consumers operate on untriggered tables, or import preview/lease/discard transitions for which the committed-state trigger does not fire. Existing transfer/import/recovery regressions caught both count issues during development, and now retain their original assertions.

### Restoration and trusted schema

`recovery/data.ts` loads the expected trigger definitions from the checked-out migrations. Native export inspection allows only those trigger names to be defined, **denies all trigger-body execution**, and then requires the exact complete definitions and a valid singleton revision. Missing, altered or additional triggers and a missing/invalid revision fail verification. ATTACH, views, virtual tables and unrelated PRAGMAs remain forbidden; arbitrary exported trigger programs are not trusted. Use a native full export with definitions after data, as emitted by the tested D1 exporter; a script that executes triggers during inspection is rejected.

`recovery/cli.ts` restores records first and installs those verified triggers afterwards, retaining the exact saved revision and decision tokens instead of changing them during loading. It compares triggers along with all tables/indexes on re-export. The invented restoration drill now round-trips **53 tables**, all **15 triggers** and four original files; pending review tokens match the source, a decision on the restored target advances only its revision, and an exact retry does not write again. Existing credential, balance, nightly/FX continuation and link-recovery checks remain. The SQL/file limits and private, local-only recovery contract are unchanged. Use matching code and schema for older bundles; this does not retroactively convert a pre-0011 backup.

### API contract for Claude

**No new routes, request keys, response fields, enum values or shared declarations.** All #35 shapes and authentication/error envelopes remain exactly as documented in the preceding entry. No mobile changes are required for this backend improvement.

- `POST /v1/history-policy/preview`, `PUT /v1/history-policy`, `GET /v1/history-policy/bank-reviews[/:id]`, `POST /v1/history-policy/bank-reviews/:id`, and active-policy `POST /v1/imports/:id/commit` no longer emit **409 `history_review_too_large` for the database-wide snapshot cap**. That cap and serialized snapshot are removed. Existing individual import/upload/batch limits remain.
- Preview tokens remain opaque 64-hex strings. Outstanding policy/bank-review previews from the old Worker need a fresh read/preview after upgrade; stale tokens return existing **409 `history_policy_changed`**. A transaction write followed by a reversal, a same-timestamp edit, or a committed import-decision change now invalidates the token too. Never silently replace tokens and resubmit old decisions. Already persisted exact policy/decision retries still use their saved original tokens and retain `replayed:true` behavior. Stored Monefy import previews still use their existing policy-version and duplicate-review checks; they are not automatically reparsed by migration.
- Missing/invalid internal revision state fails closed with existing **409 `history_policy_changed`**, with a message directing complete restoration using matching migrations. This is an operator/schema problem; repeated client re-preview cannot repair it. No unguarded fallback or automatic revision reset is provided.
- `POST /v1/connections/:id/sync` keeps its exact report/summary shape. Identity/history races still surface as `outcome:'error'`, preserve the old transaction cursor and use the existing retry scheduler; balances may already be current. `DELETE /v1/imports/:id/transactions` still returns **200 `{ removed: number }`**, with the same repeat-undo zero behavior. Transfer confirmation/link success bodies and statuses are unchanged.
- Replacement months still select ownership only. Coverage stays **unknown/unavailable, `complete:false`**; this task does not prove full-month coverage or fetch older provider history.

### Rollout, limits and validation

1. **Stop and drain all writers before applying 0011, deploy this matching Worker, then resume writers.** In particular, old Workers read D1 trigger-inclusive `meta.changes` incorrectly for transfer activation and import undo; do not run a mixed-version write window between migration and deployment. No production migration/deployment was performed here. Verify all 15 triggers and the singleton revision on the intended schema through the normal reviewed operator process. Do not drop/reset the revision or triggers while a Worker is running. Rollback requires stopped/drained writers and a separately reviewed matching code/schema/data plan; an old Worker also restores the 1 MB bottleneck.
2. The fixed-size fence removes this specific history-size write ceiling. Policy conflict discovery, bank review listing, sync planning and other pre-existing APIs still materialize their required records; policy conflict responses and pending-review lists are not paginated by this PR. Large individual uploads/previews/save plans keep their earlier limits. Conservative global conflicts can require retries under sustained writes. Production CPU, latency and account-wide D1 row quotas still need measurement; local query counts do not certify them.
3. New regressions exercise **6,000 invented bank transactions across multiple years**, with more than 1 MB in just the old review fields, then policy activation/replay, Monefy import, sync/replay, queued duplicate keep/replay, retained reviewed decisions and exact undo counts. The singleton fence reads/writes the same measured number of rows with this fixture as with the small database (fewer than ten reads). Additional cases cover edit/reversal with unchanged timestamps, raw/bulk/ignored writes, atomic failure/retry, simultaneous saves, independent balances, edits/split/undo/replay, committed-import review changes, import/review races, sync identity races, lost responses and missing revision refusal. Existing policy/import/sync suites remain in place.
4. Tests use invented fixtures and mocked providers only. No provider/Plaid calls, `PLAID_LINK_ENABLED` change, credential implementation change, private data, production migration, deployment or real-data trial. Changes are confined to `backend/` and this append-only entry. No mobile/Claude-log/shared/root/workflow/dependency/lockfile changes. The **private production backup/restoration drill and physical Android validation remain prerequisites for a real-data trial**. Investment holdings and all later backlog stay untouched.

Final full-check results are recorded below before the branch push.

**Final validation: `npm run check` passed — 1,709 tests** (shared 147, connectors 346, Worker 428, deployment/runtime/recovery 47, mobile 741), plus typecheck, lint and formatting. This includes 11 new Worker regressions, the strengthened restoration round trip and a new recovery-trigger rejection case; all 42 existing history-policy/sync cases pass unchanged. Initial targeted runs exposed the trigger-inclusive count issues described above and missing required fields in three new fixtures; those were corrected before this final gate. Node **24.22.1**, npm **11.9.0**. Checks used process-local heap/Expo/Wrangler temporary-directory settings only. Latest fetched main remains `de6f9bc`. Only this validation paragraph followed the full gate, with formatting and append-only/scope checks verified before the sole branch push. No browser or physical Android run was performed in this backend task. Open and attach the focused follow-up PR, then stop; do not merge, deploy, migrate production or start the investment-holdings task.

## 2026-11-15 — PR #36 CI timeout correction

Continued the open PR #36 branch at `d9ddcad`; fetched main remains `de6f9bc`. The rulebook and both complete handoffs were read in this task; their earlier instructions and Claude's log are unchanged. Inspected failed CI run **43710474195**, job **132800708092**: the 6,000-transaction history regression exceeded Vitest's default **5,000 ms** timeout. The other **427 Worker tests** passed, as did typecheck/lint/formatting, shared/connector/mobile tests and the separate Browser tests run **43710474196**. The timeout prevented the backend's subsequent deployment/runtime/recovery suite from running in that CI attempt. The previous entry's successful local check remains accurate; it did not establish that this workload fit the CI runner's default test deadline.

`backend/test/history-revision.test.ts` now gives only that large integration scenario an explicit **60-second** timeout, consistent with the existing large FX/nightly workload tests. All 6,000 records and every correctness, retry, undo, balance and constant-row-work assertion remain unchanged. No test retry or global timeout is added. This is a test-runner wall-clock allowance for fixture creation and the full multi-operation journey, not a production CPU or latency budget.

### API contract for Claude

No route, API field, error, migration or production behavior changes. The previous rollout instructions and real-data prerequisites remain in force. Changes are limited to this backend test and the append-only Codex handoff; no mobile/shared/root/workflow, provider, credential or production operations.

Validation before this update's push: **`npm run check` passed — 1,709 tests** (147 shared, 346 connectors, 428 Worker, 47 deployment/runtime/recovery, 741 mobile), plus typecheck, lint and formatting, using Node **24.22.1** / npm **11.9.0** and the same process-local test settings as above. The test data and assertions are unchanged. The updated GitHub CI and Browser tests will be checked on the pushed commit; this local result alone does not certify those remote runs.

## 2026-11-15 — Authoritative current investment inventories after PR #36

Read `CLAUDE.md`, `AGENTS.md`, and both complete handoff logs in order, including every backend-request section. Verified #36 is merged at **`130c38e662ad9b088b747185a6077aea2430efe8`**, fetched that latest main, and started `codex/authoritative-holdings` from it. Its head `db14308` has successful CI and Browser tests; review submissions and discussion comments are empty. A second fetch still has main at `130c38e`. #35/#36's history-policy implementation is inherited, not repeated. This entry is append-only.

### Reproductions and implementation

Before production changes, two new planner tests failed: an activity-only response removed the stored position, and a nonempty partial list removed an omitted security. A local D1 test also failed because an explicitly complete empty snapshot with no activities never entered investment reconciliation. Fixtures, account names, quantities, provider responses and test credentials are invented.

- `connectors/src/sync/investments.ts` no longer adds accounts to `completeAccounts` because a holding or activity exists. Only explicit complete evidence permits removal. Duplicate/conflicting declarations are ambiguous. Removals are limited to mapped accounts of this connection and `source: 'connector'` positions. Manual/derived holdings are excluded from provider matching too, including a manual position in the same security; they cannot be overwritten while refreshing the provider position.
- `backend/src/sync/apply.ts` runs reconciliation for explicitly complete inventories even with zero holdings and zero activities. Missing/unmapped account declarations cannot take ownership. Ordinary balance observations still save separately before the guarded transaction/investment batch; no balance, successful request, missing error or transaction-history rule proves holdings completeness.
- Audited `TaxLot`, `deriveLotsFifo`, `resultsFromActivities`, D1 tables and dataset loading. Tax lots are **open** lots; realized gains are derived from independent investment activities, including securities with no current holding. There is no persisted realized-gain table to delete. Snapshot absence never generates a sale or a realized gain. Existing activities and securities survive removal, so existing realized results survive and genuine later sale activities remain usable.
- Migration **0012** adds `investment_archive`, `investment_revision`, `investment_write_guard`, one archive index, and nine investment-row revision triggers. Before removing a current holding, the atomic batch copies its complete prior model record and all removed open lots into the archive. Before replacing/removing basis rows or changing a holding's quantity/cost, it archives the old affected records too. Each copy retains original IDs, account, connection, archive time and every model field as JSON. This preserves broker-only and opening-balance evidence even where missing activity makes realized gains unknowable. Archives are observations, not fabricated closed lots. They are excluded from current portfolio datasets and have no public route in this task; full private recovery includes them. There is no archive pruning.
- A separate, fixed-size investment revision is captured **before provider I/O** for connectors advertising holdings, and checked inside the final atomic data batch. INSERT/UPDATE/DELETE on holdings, tax lots and investment activities change it in the writer's transaction. Each successful investment-capable sync also changes it, even an empty/no-op result, so overlapping older results cannot remove or resurrect positions after another result commits. Concurrent manual writes invalidate plans, including same-timestamp writes. Direct internal `applySyncResult` callers can pass the captured revision; otherwise it captures before planning. All production sync entry paths use `syncConnection` and capture before fetch. Old failure/lost-success cleanup checks the same revision atomically and cannot overwrite a newer successful connection state or cursor. This is deliberately conservative and database-wide; unrelated investment syncs can force a fresh retry. No expiring lease or clock ordering is used.
- Account identity is fenced using the existing history revision even with policy version 0 when applying investments. This only reuses #36's guard to reject concurrent reassignment; holdings completeness remains separate from bank/Monefy source policy and transaction-history coverage. No history periods, request windows or history-coverage claims change.
- Archive writes, current holdings/lots, saved activities, connection cursor/status, retry reset and revision changes share one all-or-nothing batch. New activities retain the existing row-budget continuation. Holdings/lots/archives wait until all incoming activities can be saved with them, preventing current inventory from using activity that has not been committed. The last continuation moves the cursor; retries do not duplicate activities or archives. Archive payloads use the existing bounded bulk chunks (one record per row), not one unlimited JSON value per portfolio.
- Query planning includes investment guards/revision work. For investment-capable syncs, the atomic batch takes priority over the optional 18-query ATM/matcher reserve; those existing post-processing steps run only when their full reserve remains, as the existing post-save check requires. Reserving that space before fitting the data could otherwise strand the final activity forever. Pure bank-only planner budgeting retains its prior reserve behavior. Existing multi-year sync and bank-policy tests remain in the gate. Oversized indivisible inventory plans still fail atomically and require a smaller supported provider scope; this is not a new paginated holdings-save engine.

### Exact additive connector contract (not a public HTTP API)

The user authorized only the necessary additive shared sync-result metadata. The sole shared file changed is `packages/shared/src/model/connector.ts`:

```ts
export interface HoldingsSnapshot {
  accountExternalId: string;
  status: 'complete' | 'partial' | 'unavailable' | 'failed' | 'unsupported' | 'unknown';
}
// Added to the existing SyncResult:
holdingsSnapshots?: HoldingsSnapshot[];
```

`complete` means the adapter established a full **current holdings inventory** for that exact provider account, with any inventory pagination exhausted and no unresolved mapping omissions. It includes a genuinely empty array. `partial` means only part could be established; unavailable/failed/unsupported distinguish missing data, failure and unsupported capability. `unknown`, an omitted field/account, or ambiguous declarations never authorize removals. The account must also be present in the result's account mapping and belong to this connection. A failed adapter that throws returns no sync result and applies no inventory. Existing consumers remain compatible because the field is optional. The planner's existing explicit `completeAccounts` input remains available to internal callers but has no inferred default.

The helper `holdingsSnapshot` records a caller's established evidence; it does not derive it from array contents. Incoming partial holdings and activities can still add/refresh their reported rows, while **omitted** positions remain. No status here implies complete trades, tax lots, cost basis, purchase dates, historical months, investment returns or bank transactions.

### Investment adapter audit

No provider was contacted. These conclusions use the implemented endpoint contracts, response structures, parsers and invented mocked responses; they are not live provider freshness/availability certification.

| Adapter        | Evidence propagated / conservative limitation                                                                                                                                                                                                                                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SnapTrade      | The unpaginated account `/positions` list is complete only when it is an array and every row maps or explicitly has zero units. Malformed envelopes are unavailable; unmappable rows are partial. Account balances and separately paged activities do not grant completeness.                                                                                                |
| Questrade      | Explicit `/accounts/:id/positions` array, the unpaginated current inventory. Invalid quantity, symbol or price makes it partial. Balance and 31-day activity windows are independent.                                                                                                                                                                                        |
| Trading 212    | Explicit unpaginated Invest `/equity/positions` array with mapped/zero rows. Missing/malformed positions are partial. Rate-limited or paginated history does not alter current-inventory evidence or acquire a history-complete claim.                                                                                                                                       |
| Zerodha Kite   | Successful full delivery-holdings endpoint, validated array and mapped/zero rows. Missing quantity/symbol/price makes it partial. This is the adapter's demat holdings inventory, not intraday/derivative positions or a claim to have fetched older trades.                                                                                                                 |
| Coinbase       | Entire wallet traversal must end with explicit `pagination.next_uri: null`; missing/invalid markers, repeated cursors, duplicate/missing wallet IDs or the 200-page cap make it partial. Wallet quantities must be readable. This does not change buys/sells/ledger history windows or address the Advanced Trade coverage gap.                                              |
| Plaid          | Mock-only change: only investment accounts explicitly listed in `investments/holdings/get.accounts` receive evidence. Arrays and per-account mapping counts must establish no omitted row; otherwise partial. Missing covered-account metadata is unknown. Cash/unresolved securities conservatively prevent completeness. No Plaid endpoint, including Sandbox, was called. |
| SimpleFIN      | Optional aggregator holdings have no adequate per-account completeness evidence here: explicit `unknown`, or `unavailable` when omitted. Existing error strings/balance success never certify the list.                                                                                                                                                                      |
| Lunch Flow     | 404/501 holdings response becomes explicit `unsupported`; other returned inventories remain `unknown` because aggregator coverage/pagination is not established. No more conflation of unsupported with authoritative empty.                                                                                                                                                 |
| IBKR Flex      | Metadata remains omitted/unknown: configurable/historical statements can omit OpenPositions; parsing filters options/futures and unresolved rows. A successful XML download is insufficient to certify a current account inventory.                                                                                                                                          |
| Indexa         | Unknown: fiscal-results totals and fallback portfolio/instrument sections are optional, with row filtering and no explicit coverage validation.                                                                                                                                                                                                                              |
| CoinStats      | Unknown: the current paging helper stops after 200 pages and does not return exhaustion evidence; unpriced/unmapped rows are skipped.                                                                                                                                                                                                                                        |
| Binance        | Unknown: spot balance-to-position conversion skips unpriced assets and treats stablecoins as cash. No completeness is inferred from `/account` balance success.                                                                                                                                                                                                              |
| Kraken         | Unknown: asset normalization, quote selection and missing ticker mappings can omit positions. BalanceEx success is not evidence for all mapped holdings.                                                                                                                                                                                                                     |
| WazirX         | Unknown: funds can be skipped for missing INR/USDT prices. Existing traded-market discovery, 1,000-row history cap and historical-FX limitations are unchanged.                                                                                                                                                                                                              |
| CoinSpot       | Unknown: existing balance/list/status parsing does not strictly validate every record or its inventory coverage. No new complete assertion from balance success.                                                                                                                                                                                                             |
| On-chain       | Unknown: native-only paths, token filtering/pricing and unvalidated token/delegation pagination cannot establish full account inventory.                                                                                                                                                                                                                                     |
| Trade Republic | Unknown: reverse-engineered compactPortfolio has optional positions and no validated completeness marker; ticker fallback and timeline limits do not establish coverage.                                                                                                                                                                                                     |

For unknown adapters, stale omitted positions intentionally remain until separately verified inventory semantics can be implemented. The task fixes authoritative empty snapshots without replacing uncertainty with destructive guesses. Non-investment adapters do not gain completeness metadata.

### API contract for Claude

**No new public routes, request fields, response fields or shared API declarations.** `POST /v1/connections/:id/sync`, dataset/account reads and their existing shapes remain. Empty authoritative snapshots now remove the relevant provider positions from `GET /v1/dataset.holdings` and their active open lots from `taxLots`; historical `activities` stay. Existing `summary.holdings` still counts inserts/updates, not removals. Archives and revision tokens are backend-only. Claude should not interpret a healthy sync, an empty portfolio, `more:false`, or this internal metadata as complete history or known realized gains.

Investment/identity races use the existing unsuccessful sync report/error envelope and do not move the cursor; a fresh sync retries from current provider state. An obsolete request can report an error while the persisted connection remains healthy from the newer winner. Current balances may already have saved independently; the pre-existing balance path orders observations by completed writes, not a provider snapshot version. A lost successful response is resolved by the next fresh sync/read; it does not authorize replay of an obsolete in-memory snapshot against a newer revision. Missing investment revision/schema fails closed. No mobile changes were made; historical archive display/reconstruction would need a separate reviewed API/UI contract.

### Rollout and validation

Apply **0012 before the matching Worker**, with writers stopped/drained during this coordinated upgrade. Do not let old Workers continue destructive investment reconciliation without archiving or fencing. Retain all three additive tables and nine triggers; rollback requires a separately reviewed matching code/schema/data plan, not simply an old Worker with new tables. Use matching recovery tooling for each schema version. **PR #36's 0011 requirement also remains: stopped/drained writers and its matching Worker rollout. Neither rollout was performed here.**

Recovery validation now checks the investment revision as well as the exact migration-owned triggers. The local drill round-trips **56 tables, 24 triggers and four invented originals**, including real archived holding/broker-lot records created by the sync writer; target-only revision changes leave the source unchanged. Existing native-export restrictions and trigger-body execution denial remain. No production backup was taken. Archive growth, global optimistic conflicts, unpaginated planner reads and provider/production CPU/quota limits remain operational limitations; no automatic retention or history backfill is added.

Targeted validation before the final additions passed **370 connector tests**, **63 Worker investment/sync/first-sync/history cases**, and **12 recovery cases**. Regressions cover last-position removal without activity; real partial/final sales and unchanged realized gains; mixed empty/nonempty accounts; manual same-security holdings; all non-complete states; activity-only and partial-list responses; covered-account scope; malformed envelopes and pagination termination/cycles/caps; independent balances; concurrent holding/lot/activity/account writes; overlapping mocked provider calls; rollback; old no-op snapshots; bounded final batches; retries and activity continuation. Additional final tests cover lost successful responses and preservation of superseded basis. Full gate results will be recorded below before pushing.

Node **24.22.1**, npm **11.9.0**. Checks use process-local heap/offline Expo and temporary Wrangler/config paths only. Changes are confined to `backend/`, `connectors/`, the explicitly authorized additive connector model metadata, and this append-only log. No mobile, public API declarations, Claude-log, root configuration, workflow, dependency/lockfile, provider-switch or credential-implementation changes. No private data, live provider/Plaid calls, production deployment or migration. The **private production backup/restoration drill and physical Android validation remain prerequisites for a real-data trial**. Open one focused PR, wait for CI and Browser tests, fix relevant failures, then stop; never merge or push main.

Pre-push base refresh: `main` advanced to **e7b22dd** (PR #37, Claude's history screens) during validation. Fast-forwarded this still-uncommitted branch from 130c38e to e7b22dd and restored the scoped changes without conflicts. Read the entire new Claude-log entry, including its backend requests (statement policy checks, backfill, test seeding and existing backlog); those remain outside this task. No Claude files were edited. The in-progress old-base gate was stopped during lint and the full gate restarted on the updated base with an 8 GiB process-local heap, as PR #37's validation required.

Final local gate on e7b22dd plus this change: **`npm run check` passed**, exit 0, on Node 24.22.1/npm 11.9.0: typecheck, zero-warning lint, formatting, and **1,790 tests** (shared 147, connectors 370, Worker 448, deployment/runtime/recovery 47, mobile 778). The 20 new Worker regressions include both final lost-response and superseded-basis cases. The first complete attempt exposed duplicate helper imports in eight adapters; consolidated them and reran the entire gate successfully. `git diff --check` and the byte-for-byte append-only handoff check also passed. GitHub CI and Browser tests must be observed on the pushed PR head before stopping; no merge or rollout is authorized.

## 2026-11-16 — Production backup and rollout verification: access blocked

Scope is **only** the production backup/drill and verification of the already
completed Billionaire Worker rollouts. Read `CLAUDE.md`, `AGENTS.md`, `docs/setup.md`,
`.github/workflows/deploy-worker.yml`, all recovery source/tests and the #18, #35,
#36 and #38 entries above. Read Claude's backend-request sections for context only;
Sankar's instruction explicitly excludes their backlog. Fetched `origin/main` and
started the single documentation branch `codex/production-backup-rollout-runbook`
at **fdf8ad88a3be5390402a1e4b8457fb9c359955d7** (#38). No workflow or application code
is changed.

### Actual results and evidence

- **Production backup taken: NO.** Location, bytes, counts and checksums: **none**.
  Environment status reports zero configured secrets/runtime variables/identities;
  its enforced network allowlist excludes Cloudflare and R2. Presence-only checks
  found no Cloudflare/Worker/S3 credential environment variables, no Wrangler OAuth
  config, and no generated production deployment config. The ignored development
  `.dev.vars` was not opened or treated as production access. No data was exported,
  downloaded, staged in the cloud workspace, or sent to chat/GitHub.
- **Restore drill: NOT RUN / failed to establish completion**, because there is
  no production backup. No invented recovery run is represented as this drill.
- **3a — FAILED TO VERIFY (blocked):** no live migration journal or active Worker
  version could be read. The user supplied verified GitHub evidence that migration
  and Worker steps succeeded for #35 (Nov 15 11:26 UTC), #36 (Nov 15 12:10 UTC),
  and #38 (Nov 16 17:42 UTC). These are already-deployed rollouts; the historical
  entries saying no deployment occurred describe those coding sessions only.
  Local main is fdf8ad8; neither it nor Actions success proves current production
  schema or code identity. No migrations/deployments were retried.
- **3b — FAILED TO VERIFY (blocked):** exact live 15 history + nine investment
  triggers and both revision singletons were not inspected. Local recovery code
  verifies migration definitions and preserves saved singleton values; this is
  tooling behavior, not evidence about production.
- **3c — FAILED TO VERIFY (blocked):** historical Worker logs/tail archives are
  unavailable here. **Affected writes cannot be ruled out; affected row IDs are
  unknown.** Static inspection of pre-#36 `links.ts` and `undoImport` confirms the
  trigger-inclusive `meta.changes` risks in the 0011/old-Worker window: false
  transfer conflict after commit and inflated undo counts. 0010 introduces no
  triggers; the pre-#38 Worker already has the count fixes, while its investment
  reconciliation lacks the new archive/fence. No claim that every write was
  affected, or that all three windows have the same risk, is supported. Fresh tail
  sessions and current row timestamps cannot reconstruct deleted/overwritten rows.
- **3d — FAILED TO VERIFY (blocked):** no live policy/review/archive query was run.
  `readPolicy` returns version 0 when `history_policy` has **no row**. Do not insert
  a version-0 row as a repair. Nonzero archives need provenance review, not deletion.

Follow the [exact operator runbook](production-backup-rollout.md) on Sankar's own
computer: encrypted owner-controlled storage outside Git; prove writers stopped
and drained; full native D1 export; existing `cli.ts backup`; complete R2 inventory
comparison; `verify`; `restore-local`; count/hash/trigger/singleton comparison;
delete the disposable copy; then read-only rollout queries/version/log review.
It specifies commands, expected outputs, paths, failure stops and counts/checksums
to return. It contains **no captured production inventory or credentials**. No
tokens/keys are requested in chat. Stop and wait for Sankar's results.

### Exact procedure for the next migration; proposed change awaiting yes

The current workflow triggers on **every push to main** and on manual dispatch.
It serializes deploy runs, but executes `Apply D1 migrations` before `Deploy the
Worker`, with no writer drain or approval gate. Merging a migration PR therefore
starts this unsafe interval automatically; serializing workflow jobs does not
serialize Worker invocations. Do not merge another migration under this procedure
until the specific controls below are approved and available.

1. Prepare and review matching schema/Worker/recovery changes on a branch, complete
   checks, document rollback and require a successful private backup/drill. Freeze
   other production releases. Do not merge a migration while automatic migration
   deployment can start without the following gate.
2. Establish an enforced maintenance window blocking **every** app/MCP mutation,
   callback and scheduled writer while preserving backup GETs. Pause all four cron
   schedules, verify propagation, and drain all old invocations and `waitUntil`
   work. Current code has no general maintenance gate; inability to prove this is
   a stop, not permission to assert `--writers-stopped`.
3. Capture and verify full D1 plus every R2 original into owner-controlled encrypted
   storage; restore to a new inert local target, compare counts/checksums/exact
   triggers/both singleton rows and delete that target. Keep the trusted manifest
   digest separately. No automatic provider calls or scheduler on the restored DB.
4. With writers still blocked, approve the pinned production release. Apply the
   reviewed migration **once**, deploy the matching Worker, and keep scheduled
   writers disabled through deployment (Wrangler must not restore the committed
   crons early). Verify the migration journal, exact triggers/singletons, deployed
   version/provenance and read-only authenticated health. Do not use the current
   workflow's warning-only `/health` outcome as sufficient proof.
5. On any failure, retain the maintenance state, describe a matching code/schema/
   data repair or restoration plan, and wait for Sankar's explicit yes. Do not
   automatically roll back just the Worker, drop triggers or reset revisions.
6. After successful checks and the operator's release decision, resume the reviewed
   schedules and mutation traffic, observe resumed jobs, retain encrypted backup
   evidence and record only counts/checksums publicly.

**Specific proposal, not implemented:** replace automatic migration execution with
a **manual, pinned release job protected by a GitHub `production-migrations`
environment requiring Sankar's approval immediately before `Apply D1 migrations`**.
Automatic pushes must stop before migrations **and the matching Worker deploy**
when a migration is pending; they must not deploy code requiring unapplied schema.
The approved job must require a verified backup digest and enforced writer-drain
evidence, keep the maintenance/cron hold through deployment/verification, and fail
closed on a missing hold or failed verification. Approval alone or pausing only
cron is insufficient. The maintenance guard is a separately specified backend
control needed if existing operator controls cannot enforce the window. **No
workflow file, environment protection, schedule, secret or production setting was
changed. Waiting for Sankar's yes to this specific change.**

### Noticed, not done

- #18 explicitly excludes orphan R2 objects; `backup` enumerates D1 references,
  not the bucket. The runbook requires full key/size equality with a paginated R2
  inventory before calling the capture complete. An orphan needs an approved
  all-object capture/restore extension, not deletion or a false completeness claim.
- The existing warning-only deployment health check and missing maintenance gate
  are documented constraints only. No workflow fix or refactor was made.
- All requests/backlog in Claude's log, including statement-policy checks, Monefy
  transfers, investment work and development test seeding, remain untouched.

### Commands and validation

Ran read-only local file/history/config-presence inspections, environment status,
`git fetch origin main`, branch creation and Wrangler command **help only** (no
remote client invocation). The help commands exposed an unwritable default Wrangler
log path; documentation/check tooling uses a writable temporary log/config path.
No production backup, drill, query, tail, Plaid/provider call, mutation, repair,
migration or deployment ran. Only this append-only log and the operator runbook
change. Repository validation before the branch push is recorded below.

**Repository validation passed:** `npm run check`, exit 0, Node **24.22.1**/npm
**11.9.0**: typecheck, zero-warning lint, formatting and **1,790 tests** (shared
147, connectors 370, Worker 448, deployment/runtime/recovery 47, mobile 778).
Used process-local `NODE_OPTIONS=--max-old-space-size=8192`, `EXPO_OFFLINE=1`,
`XDG_CONFIG_HOME=/tmp/manaclaude-backup-check-config`,
`WRANGLER_LOG_PATH=/tmp/manaclaude-backup-check-logs/`, and
`WRANGLER_SEND_METRICS=false`; no environment settings were republished. These are
existing invented-data tests, **not the requested production restore drill**.
The final runbook's five Bash blocks and four Node snippets pass syntax-only
checks; none of their operator commands was executed. Scoped Prettier,
`git diff --check`, two-file scope and byte-for-byte preservation of the historical
Codex log also passed. No new tests or tooling changes were needed. Open one
documentation PR, then stop and wait for Sankar's private operator run and
counts/checksums; no workflow change is authorized by this PR.

## 2026-11-16 — GitHub-button maintenance, encrypted backup and local restore drill

Follow-up to merged **PR #39**. Started the single branch
`codex/github-backup-maintenance` from latest fetched main **3f0e162**. Read the
rulebook, handoffs and #39 implementation. Sankar explicitly authorizes backend
changes, new workflow files and the protected migration change in
`deploy-worker.yml` for this task. No unrelated backlog was started. No production
workflow, production query, deployment, migration, backup or restoration was run
by Codex; production backup/drill status remains unestablished in this environment.

### Implemented behavior

- `backend/src/maintenance.ts` supplies a persistent Durable Object admission
  coordinator. Closing admission and registering a writer serialize in durable
  transactions; an admitted invocation remains registered through awaited work
  and all `waitUntil` descendants. Ledger entries **never expire**. A crash or
  failed release blocks drain and resume instead of declaring an unfinished writer
  gone. Status reports maintenance, active count and drained state. There is no
  public force-clear endpoint. Every mutation method, OAuth mutation, write MCP
  tool, GET callback and Sophtron completion poll passes admission. All four cron
  handlers exit without job/provider work while paused. Audited current parallel
  work: `Promise.all` groups contain reads, not abandoned parallel writes.
- Audited GET routes and MCP read tools remain readable. Normal dataset/category
  GETs retain their category initialization; paused or coordinator-unavailable
  reads skip that write. Authenticated original-file GET routes keep their existing
  authentication and bytes. Maintenance refusals are **503** with
  `{ error: 'maintenance', message: <clear explanation> }`, `Retry-After: 60`, no
  cache, and the configured API CORS behavior. Missing coordination fails closed
  for writers. No `PLAID_LINK_ENABLED` or credential encryption behavior changes.
- Operational routes under `/__recovery/` use a **separate Worker secret** derived
  with domain-separated HMAC-SHA256 from the existing Cloudflare API token and
  account ID. The approved preparation job installs it automatically; Sankar does
  not add S3 keys or put an app/provider token on his computer. Operator object
  listing/downloading requires confirmed drain. No object key becomes a local
  filename. The actor's maintenance/proof state is separate from financial D1/R2.
- Recovery format **v2** adds a paginated **whole R2 bucket** inventory, including
  unreferenced and empty objects, with every object's checksum, HTTP metadata and
  custom metadata. Capture compares the entire inventory before/after, checks
  referenced originals against D1, and binds all files to the trusted manifest
  digest. Existing `backup`, `verify` and `restore-local` functions are reused.
  Restore compares all table inventories/indexes/exact triggers, validates both
  revision singleton cardinalities/values, restores every object and checks the
  complete target inventory/metadata/bytes before deleting the disposable target.
  V1 remains supported; older tooling rejects v2 instead of silently omitting
  objects. Recorded applied migration prefixes let a pre-migration backup verify
  against its current schema before a future release applies newer migrations.
- The portable file is authenticated **AES-256-GCM**, with a random salt/nonce and
  scrypt (`N=262144`, `r=8`, `p=1`) passphrase derivation. Authentication completes
  before archive parsing. The bounded archive uses only fixed relative paths,
  refuses duplicate/unsafe/symlink members and verifies member checksums; there
  is no shell/tar extraction of uploaded filenames. Only `backup.enc` is uploaded,
  with **seven-day retention**. Plaintext, originals, private manifests and logs
  stay outside the checkout in ephemeral runner storage and are deleted. Library
  output is captured privately; operator output is controlled statuses, counts,
  sizes and SHA-256 values. Raw SQL/provider exceptions are never printed.
- Supported limits remain explicit and fail closed: 64 MiB SQL, 20 MiB per object,
  and a portable archive below GitHub's 2 GiB release-asset limit. Oversized or
  corrupt data is not silently skipped. Passphrases need at least 20 bytes;
  documentation recommends a long generated password kept in a password manager.

### Workflows and exact release order

1. **Maintenance** offers `status`, `on` and `off`. The dependency-free controller
   uses existing Actions Cloudflare secrets. `on` waits for drain; `off` refuses a
   live writer or incomplete initial quarantine.
2. **Back up production (encrypted)** closes admission **before npm installation**,
   waits for drain, exports full native D1, captures and verifies all R2, runs the
   local drill, deletes it, encrypts the bundle and uploads only ciphertext. It
   performs read-only 3a/3b/3d checks: applied migrations, active version/main
   provenance and exact D1/R2 bindings, all migration triggers, both revisions and
   untouched policy/review/archive counts. 3c prints one clear historical-log
   coverage limitation, does not claim a pass and does not block on unavailable
   logs. Failures after pause retain maintenance; a failure before confirming
   pause explicitly reports an unconfirmed state. Only all successful checks and
   encrypted artifact upload permit automatic resume. A useful encrypted backup
   remains downloadable if a later rollout check fails.
3. **Restore encrypted backup locally** takes either the official backup run ID
   or an encrypted `backup.enc` uploaded to an unpublished draft release. GitHub
   has no native file-upload field in workflow_dispatch, so that draft attachment
   is the website-only uploaded-file path. Source selection is restricted to this
   repository and known workflow/artifact names, not arbitrary URLs. This job has
   no Cloudflare credentials, decrypts/verifies/restores locally, prints counts
   and digests, and deletes the disposable plaintext. It never restores remotely.
4. **Deploy to Cloudflare** is now manual only. A normal run first prepares and
   uploads a real verified encrypted backup while holding drained maintenance.
   **Then** its separate Worker job waits for `production-migrations` approval.
   It checks the environment's required Sankar reviewer and the run's actual
   approval record, confirms the encrypted artifact has not expired/disappeared,
   and rechecks the manifest proof in the **same maintenance generation**
   immediately before Apply D1 migrations. It deploys the pinned main Worker,
   preserves the hold through code/secrets deployment, checks live main version,
   migration journal, exact triggers and valid revisions, and only then resumes.
   A failed run has no automatic old-Worker rollback or data/schema repair.

**First installation is a distinct protected run**, using the explicit
`install_maintenance` checkbox. It refuses any pending D1 migration, installs the
closed gate only, and finishes with maintenance on; its normal preparation and
migration jobs are skipped. The next **Back up production** run waits for the
initial **21-minute quarantine** and zero instrumented writers before capturing.
This initial hold covers the platform's documented 20-minute runtime-update
retirement grace and 15-minute cron limit; it is not retroactive instrumentation
or evidence for the old #35/#36/#38 windows. Subsequent holds use the durable
writer ledger without expiring entries. Do not reselect first-install to bypass
an unavailable existing gate; unknown state is a stop. No production installation
or platform propagation/drain was exercised here.

All production operations share the existing `deploy-cloudflare` concurrency
group, without cancel-in-progress. Manual runs are restricted to main and reject
main moving while a release is waiting. The web job's dependency condition is
adjusted only to preserve its existing behavior after the new preparation/gate
jobs; other workflow files and app code are unchanged. Existing Worker secret
copy semantics, including `CREDENTIALS_SECRET`, remain unchanged.

### API contract for Claude

Existing successful finance routes, request/response models and original download
authentication are unchanged. During maintenance, write requests (including the
GET completion/callback routes listed above) can return **503 `maintenance`** and
`Retry-After: 60`. Reads continue. Do not silently replay an uncertain earlier
write; inspect its existing read/replay contract once maintenance ends. MCP read
tools remain available, write tools are refused. No phone/shared-type changes are
needed in this task. `/__recovery/status`, POST `/__recovery/maintenance` (`on:
boolean`), POST `/__recovery/proof` and drained-only object reads are authenticated
operator infrastructure, not a phone restore/export API. Object reads use
authenticated POST bodies so private R2 keys and pagination cursors never appear
in request URLs or URL logs.

### Runbook and validation

Replaced the primary [runbook](production-backup-rollout.md) with website steps:
add `BACKUP_PASSPHRASE`; configure Sankar as required reviewer; run/approve the
one-time closed installation; run the encrypted backup; download/unzip and keep
one `backup.enc`; run the independent local drill by run ID or draft upload. The
earlier CLI path is retained as an appendix. It specifies the successful status
messages, counts/checksums, seven-day download deadline, failure hold and resume
rules. Passwords and source data must never be sent to chat.

Targeted local validation has passed the **60 Node deployment/runtime/recovery
tests**, including a real **`wrangler dev --local`** process with invented D1/R2,
manual account/file/receipt requests, an empty unreferenced object with metadata,
all four paused cron paths, full capture/restore, encrypted portable reopening,
wrong-password/tamper rejection, missing-object rejection, read-only rollout
checks and dependency-free pause behavior. The six new workerd maintenance tests
and six existing FX tests passed together. Full repository validation follows.
Initial local failures were a wrong test working directory, the platform proxy's
state directory needing the CLI's `v3` persistence layout, and a misplaced CORS
helper scope; all were corrected and the local integration rerun successfully.
An explicit Prettier invocation included TOML (unsupported parser); only supported
changed files are formatted, with no root formatter/config change. Typecheck and
scoped lint are run again before the full pre-push gate. These invented-data checks
are **not** a production backup/drill or live Cloudflare certification.

### Noticed, not done

- Historical mixed-version write impact remains unknown; retained logs may be
  absent, sampled or insufficient to identify deleted rows. No new tail or current
  timestamp is presented as proof of historical absence.
- Legitimate future policy/review/archive activity will fail the requested untouched
  rollout baseline and retain the hold for review; the workflow never deletes it.
- An orphan/empty object is now backed up rather than discarded. Large-object and
  archive limits, and permanently blocked crash entries, require a separately
  reviewed operation if encountered; no unsafe bypass/automatic repair was added.
- Claude's statement checks, Monefy transfers, investment features, test seeding,
  and every other backlog request remain untouched.

Final rollout hardening: the coordinator also fences writer admission by the
Worker's release SHA. After post-deploy checks, only the verified new main release
is activated before resume; older instrumented Workers remain refused during
propagation. Activation itself requires a drained hold, and an old version cannot
turn that hold off. Two additional workerd regressions cover old-version refusal
after resume and refusal to activate while a writer remains live. A backup also
refuses a hold whose allowed release differs from the served Worker. The first
whole-repository gate passed **1,809 tests** before this added fence; the final
gate is rerun on the completed change, with results recorded below.

Version-specific preview URLs are explicitly disabled in the backend Worker
configuration and checked through the read-only Workers subdomain API before a
backup can pass provenance. This closes a persistent route to pre-maintenance
code; the production workers.dev address remains enabled. Configuration has a
regression check. No Cloudflare setting was changed by Codex.

The next full gate exposed a test-fixture mistake: the first version-fence case
left its activated release in the shared test coordinator, so the second case
never admitted the writer it intended to keep live. Added explicit fixture cleanup
and an assertion that admission succeeded; this changes no production behavior.

Preserved the existing browser harness using its already explicit sample-seed
flag **only with a loopback PUBLIC_URL**; the local wrangler-dev integration uses
that same mode. Production provenance also requires PUBLIC_URL to match the real
origin, and production resume requires a valid release SHA. No mobile harness or
other workflow was edited. Plaintext cleanup now precedes successful resume, and
failure/cancellation handlers attempt to reassert the hold; an unreachable
control plane is reported as unconfirmed. The independent drill prints its
deletion success only after cleanup completes.

The proof submission itself checks the captured generation and source release,
preventing a late proof from attaching to a subsequently reopened maintenance
window. A workerd regression covers that race. All object read keys/cursors travel
in authenticated POST bodies, keeping them out of URL logs as well as job output.

Resume and release activation are generation-checked too: delayed control requests
from an earlier run cannot reopen or alter a newer hold. The production workflow
captures the hold **before** D1 export and rejects a changed window before starting
the bundle. Targeted validation passed **nine workerd maintenance/fence cases** and
**62 Node cases**, including the real local Worker flow and the export-window race.
The final frozen tree receives a fresh whole-repository gate before pushing.

Operator contract detail: GET `/__recovery/status` returns protocol, on/active/
drained, generation and served/allowed release metadata. POST maintenance accepts
`{on:true}` or `{on:false,generation}`; POST proof accepts `{proof,generation}`;
POST activate accepts `{release,generation}`. POST objects accepts a nullable cursor
and returns a private page plus the next cursor; POST object accepts `{key}` and
returns raw bytes. All require the derived operator bearer secret, separate from
APP_API_TOKEN; inventory/object/proof/activation additionally require drain. Bad
authentication is 401; invalid explicit inputs are 400; missing objects/routes are
404; maintenance, stale generations/releases, unavailable coordination or incomplete
drain refuse with 503. No key/cursor is a URL parameter, and none is printed.

Final pre-push gate: **`npm run check` passed, exit 0**, on Node **24.22.1** /
npm **11.9.0**, with typecheck, zero-warning lint, formatting and **1,814 tests**
(147 shared, 370 connectors, 457 Worker, 62 deployment/runtime/recovery, 778
mobile). Used process-local `EXPO_OFFLINE=1`, an 8 GiB Node heap and private
temporary Wrangler/config paths. Local drills used invented data and a real
`wrangler dev --local`; no production workflow or Cloudflare operation was run.
The final log/runbook wording and workflow comment were then formatted and the
scope, whitespace and append-only log checks were repeated before committing.

Post-push drain review found one additional lifetime to cover: the nightly AI
deadline uses `Promise.race`, so its underlying completion (including its D1 usage
write) can outlive the cron's fallback. The Worker now passes its tracked context
through the nightly step, and the underlying completion is registered with
`waitUntil` before racing the deadline. A regression forces the deadline first,
then a delayed invented write, and proves drain/resume stay blocked until that
write finishes. No AI choice, deadline, fallback, credentials or financial logic
changed. The targeted **10 maintenance/fence tests** and backend typecheck passed;
a new full gate is run before updating the same branch/PR. The previous PR head's
GitHub CI passed; only the updated head's checks will certify the final change.

The updated complete **`npm run check` passed, exit 0 — 1,815 tests** (147 shared,
370 connectors, 458 Worker, 62 deployment/runtime/recovery, 778 mobile), with the
same Node/npm and local test settings. Typecheck, lint and formatting passed.
The prior head's Browser tests also passed. This same PR is updated only after
the fresh gate; production remains untouched.

## 2026-12-01 — Fetch a selected bank replacement month

Based independently on main `2ceeea2`. A healthy Sophtron or SimpleFIN
connection can now fetch one completed calendar month that the saved history
policy assigns to the selected bank account as a replacement month. A preview
refetches on confirmation so the caller can review any changed answer. The
operation only inserts new posted transactions. Each saved row carries its
normal connector identity and runs through the user's rules. Existing rows,
bank review decisions, balances, holdings and the daily sync cursor are preserved.
Provider coverage remains unknown even when rows are returned.

### API contract for Claude

- Send `{ accountId, month }` to `POST /v1/history-policy/backfill/preview`.
  The month uses `YYYY-MM`. The result contains the account ID, month,
  `coverage: 'unknown'`, `added: 0`, `previewToken`, and rows with
  `externalId`, `date`, signed minor-unit `amount`, `currency`, `name`, and
  `disposition`. Display the proposed additions and held rows before confirmation.
- Send the same fields and the token to `POST /v1/history-policy/backfill/commit`.
  Only `new` rows can be added. `existing`, `bank_review`, `possible_duplicate`
  and `currency_mismatch` remain untouched. Show the returned `added` count.
  The operation does not resolve ambiguous matches. Statement import remains
  available for a separate review. Each preview and confirmation contacts the provider.
- For `backfill_changed` or `history_policy_changed` (409), or a lost response,
  preview again. Previously saved provider IDs appear as existing. Unsupported
  connectors return 400 `unsupported_backfill`; unavailable connections return
  409 `backfill_unavailable`. A statement can fill a month beyond provider retention.

### Verification

Seven focused regression cases passed on Node 24 with the real adapters and
backend services, migrated local SQLite and injected provider responses. They
exercise leap-month boundaries, account selection, duplicates, invalid amounts,
provider errors, preview changes and concurrent policy or connection changes.
Route authentication cases were added to the Worker suite. The full
`npm run check` could not start typechecking here because the TypeScript
dependency is missing and the npm registry could not be resolved. Full Worker
CI and phone integration remain pending.

## 2026-12-09 — Saved statements when History sources changes

Started from main at `1b1cf76` (PR #54). The December entries in Claude's log
confirm that selected-month fetching, filtering new bank statements, the 3d
backup check, goals, recurring items, tags, the status screen and the desktop
layout work had already landed. This change picks up Claude's December 6
follow-up on statements already saved and November 16 request for a local bank
review fixture.

### API contract for Claude

- `POST /v1/history-policy/preview` now includes previously saved CSV bank
  statements, OFX, QIF and PDF purchases when a proposed cutoff, replacement
  month or Monefy-only setting would put them in a Monefy period. This includes
  statements imported before the first policy. The existing conflict has
  `reason: 'bank_in_monefy_period'`, `accountId`, `transactionId` and the
  statement's `importId`. The current screen can already block Save on this
  response. It can also use that import ID to show the filename. Keep the month
  with the bank, or explicitly undo the whole import before changing policy and
  previewing the original file again. An undo affects all rows added by that
  import, including rows outside the disputed month.
- `PUT /v1/history-policy` rechecks the saved rows. An incompatible change
  returns 409 `history_transition_conflict`. A history change racing the final
  write returns 409 `history_policy_changed`. Both leave the policy and the
  saved transactions intact. A split purchase is reported once when all lines
  share its date. A line moved to a conflicting date is reported with its own ID.
- The Worker uses the saved import format and the Monefy parser marker for
  provenance. Actual Budget CSV and Sure NDJSON are personal-finance exports
  and stay independent during import and policy changes. Ordinary duplicate
  review still applies. Rows without a saved import record retain the existing
  Monefy ID convention. This change requires no database migration.
- For the browser fixture, call authenticated `POST /v1/dev/bank-reviews` on a
  local Worker with `ALLOW_SAMPLE_SEED=true` and a loopback `PUBLIC_URL`.
  Send `{ monefyTransactionId, externalId, date, rawName }`. First plant the
  invented Monefy purchase in a connected bank or card account. Choose a bank
  posting date within three days of it and a distinct external ID per proposal.
  The Worker derives the account, currency, amount, candidate list, signature
  and review ID. It queues the proposal for the normal review routes.
- A new fixture returns 201 `{ id, transactionId, status: 'pending', created: true }`.
  Use the returned IDs in the test. Repeating the request returns 200,
  `created: false` and the current status, including a prior decision. A
  different proposal with the same bank identity returns 409. A missing source
  returns 404 and invalid input returns 400. With the local gate disabled an
  authenticated request returns 404. The existing mobile browser harness can
  switch its direct review-table inserts to this route after merge.

### Backlog carried forward

The cross-provider account mapping and confirmed reconciliation of file notes
and categories remain open. The handoff also requests verified Monefy transfer
and multi-currency examples, provider-specific investment-history coverage, and
a bounded manual FX backfill or a progress read. Production backup and rollout
have their own operator runbook. Work in this branch uses local invented data.

### Verification

The focused Worker suites cover first policy activation, later cutoff changes,
undo and retry, an interleaved statement commit, a bank reference beginning
with `monefy:`, edited split dates, independent budget exports and local fixture
gating and replay. Run them with `vitest run test/history-{statements,sample-review,policy,revision}.test.ts`
from `backend/`. The repository release check is `npm run check`.

## 2026-12-09 — Attach a bank login to an existing account

Started from main at `394adb1` after PR #55. A person can explicitly attach a
SimpleFIN or Sophtron account to an existing manual or supported connected bank
account before the first sync or during repair. The account keeps its ID,
settings, balances until the next sync, and all saved transactions and links.
Each attachment uses the selected provider from a chosen date onward. Older
provider transactions and review decisions retain their original provenance.
The old login can keep syncing any other accounts without recreating the
moved account.

### API contract for Claude

- Add `reviewAccounts: true` to the existing authenticated body for
  `POST /v1/link/simplefin` or `POST /v1/link/sophtron/start`. Set it for a new
  login or repair. After completion, use the existing returned connection ID.
  The Worker pauses that connection's automatic and manual sync until review
  is confirmed. `POST /v1/connections/:id/sync` responds 200 with
  `outcome: 'skipped'`, `skippedBecause: 'account_mapping'` and `summary: null`
  while paused, including when forced. `GET /v1/connections` adds
  `accountMappingPending: boolean` to each connection so a later session can
  resume the review.
- `POST /v1/connections/:id/account-mapping/preview` needs the app token and
  takes no body. It returns `{ connectionId, providerAccounts, previewToken }`.
  Provider entries contain `providerAccountId`, `name`, `institutionName`,
  `mask`, `type`, `currency`, `linkedAccountId`, `retired` and `candidates`.
  Each candidate contains `accountId`, `name`, `institutionName`, `mask`,
  `connectionId`, `connectorId` and `earliestSyncFrom`. Optional labels,
  connection IDs and `earliestSyncFrom` use null where absent.
  Candidates share the bank account type and currency. The person chooses the
  match. A provider entry with an existing account link or a retired identity
  has no candidates. For a repair with a replacement provider account ID, the
  old account becomes a candidate when its prior provider ID has disappeared.
- `POST /v1/connections/:id/account-mapping/commit` takes
  `{ previewToken, mappings: [{ providerAccountId, accountId, syncFrom }] }`.
  Use `YYYY-MM-DD` for `syncFrom`. It must be after the newest saved entry on
  the selected account. Each ID may appear once, with up to 20 mappings per
  request. Show the selected date and explain that the replacement provider
  starts importing on that day, subject to its available history. Each
  unselected provider account follows the usual sync behavior. Submit
  `mappings: []` to continue without attaching any accounts.
- Commit checks the account list again and returns
  `{ connectionId, mappings, replayed }`. An exact repeat after a lost response
  returns the saved answer with `replayed: true`. After confirmation call the
  usual sync route. A fresh provider balance marks a manually created account's
  current balance known. Reopen the preview after 409 `account_mapping_changed`
  or `history_policy_changed`. The route also returns 409
  `account_mapping_unavailable` for an absent review or ambiguous provider IDs,
  and 409 `account_mapping_history_conflict` when attaching a manual account
  would put saved imports on the wrong side of the default History sources
  cutoff. Invalid selections or dates return 400 `invalid_account_mapping`.
  Unknown connections return 404. Other providers return 400
  `account_mapping_unsupported`.

### Scope and rollout

Migration 0013 adds the review state, cutover date, retired provider identities
and connection-scoped transaction and review identities. It retains existing
review IDs. The attachment preserves manual/import metadata and keeps earlier
transactions as historical records. The cutoff controls automatic sync and
selected-month fetching. The user should choose a cutoff that accounts for
posting-date differences between providers. For an earlier month, statement
import remains available with its normal duplicate review. Existing duplicate
accounts and investment positions need their own reconciliation. The app UI
and shared route types are the Claude follow-up after merge.

## 2026-12-10 — Keep notes and categories from a confirmed duplicate

Started from main at `a911fe6` after PR #56. This is the duplicate metadata
request in Claude's November 12 handoff. During import review the person can
choose a saved transaction and copy the file's notes, its category, or both.
The Worker preserves the kept transaction's ID, amount, source, and links.
It stores the file row's identity with the decision so another upload matches
that row to the kept transaction. No duplicate financial row is created.

### API contract for Claude

- Start with the existing `POST /v1/imports` preview. For a line offered in
  `duplicateCandidates`, send `{ line, transactionId }` to
  `POST /v1/imports/:id/duplicate-metadata/preview`. Use a transaction ID shown
  for that line. It returns `line`, `transactionId`, `previewToken`, and
  `transaction: { name, date, amount, currency }`. It also returns
  `notes: { current, imported, proposed, available }` and
  `category: { currentId, currentName, fileLabel, proposedId, proposedName, create, available }`.
  Notes, labels and IDs use null where absent. Use the `available` booleans for
  the two separate choices. When `category.create` is true the proposed ID is
  null and the Worker will create the named Monefy category on confirmation.
- Add `mergeLines: [{ line, transactionId, previewToken, copyNotes?, copyCategory? }]`
  to the existing commit body and set at least one available choice to
  `true`. Leave confirmed lines out of `skipLines` and `keepLines`. The
  same kept transaction can be selected once per import, with up to 100
  confirmations per commit. The Worker accepts posted, unsplit rows in the
  same account and currency. Split or pending rows still support ordinary
  duplicate review. Category copying applies to regular purchases. File notes
  append after saved notes, with a blank line between them. Notes beyond the
  2,000-character combined limit are unavailable. A confirmed category
  replacement is recorded as a user choice and stays protected from automatic
  categorization.
- The commit counts these lines as `matched` and adds `metadataMerged` when
  metadata was copied. `added` counts newly inserted transactions. The stored
  `GET /v1/imports/:id` preview adds
  `mergedRows: [{ line, transactionId, copiedNotes, copiedCategory }]`.
  On a lost commit response, read that record. An import already committed
  returns the existing 409 and cannot apply the copy twice. Re-uploading a
  reconciled file row shows it as `already_imported` while the kept account and
  transaction still exist. Re-uploading after undo permits another review.
- The Worker checks the selected transaction and category again on save.
  If it returns 409 `import_preview_changed` or `history_policy_changed`,
  refresh the file preview and the duplicate metadata preview before asking for
  confirmation again. Bad selections return 400 `invalid_import_merge`.
- `DELETE /v1/imports/:id/transactions` adds `metadataRestored` and
  `metadataKept` for imports with metadata decisions. The Worker restores a
  transaction's saved metadata when it still matches the confirmed edit.
  It keeps the current record if the transaction changed, was removed, or
  its previous category is missing. `removed` still counts only transactions
  inserted by the import. New categories remain available after undo, as
  they do for other imported categories. All routes use the existing app token.

Migration 0014 adds the duplicate decision journal. The mobile duplicate review
screen and its shared API types can adopt this contract after merge.

## 2026-12-10 — Monefy transfers and accounts with more than one currency

Started from main at `9f73c0c` after PR #57. The prior importer recognized
the eight-column export. Its transfer check looked for a category beginning
with “Transfer,” while the English export uses reciprocal `To '<account>'`
and `From '<account>'` categories. The public Copper and AI Budget Assistant
test cases show the paired rows and the opening-balance marker. The tests in
this repository use invented dates, names and amounts. [Copper transfer cases](https://github.com/ashishnitinpatil/copper/blob/06ced416ba9059e45082eb85eb02bd7e693ed399/src/features/import/parseMonefy.test.ts#L71) · [AI Budget Assistant export cases](https://github.com/micode-ai/ai-budget-assistant/blob/9d621d5c4949959924d3e1834bced5ec754f3c1f/apps/api/src/modules/import-bank/parsers/monefy.parser.spec.ts#L97)

### API contract for Claude

- `POST /v1/imports` keeps the existing multipart fields. Monefy returns
  `monefyAccounts: [{ name, originalName, currency }]` in the preview.
  A label used in more than one original currency gets a separate source
  name per currency, for example `Wallet (USD)` and `Wallet (INR)`. Use
  `name` for the key in the existing `accountMappings` object. Show
  `originalName` and `currency` separately where useful. For a split source
  an old bare mapping returns 400 `import_monefy_mapping_required`.
  Explicit destinations must match the original currency. A narrower export
  can reuse a history account created in a wider export through the
  original label and currency. An account now linked to a provider still
  needs explicit mapping.
- The preview adds `monefyTransfers: [{ outLine, inLine }]`. Both rows keep
  their signed original amounts and show `transferHint: true` with
  `kindHint: 'transfer'`. The file-marked pair must name reciprocal
  accounts and have opposite signs, the same date, and equal magnitude in
  one currency. When several pairs have the same amount, matching descriptions
  distinguish them. Identical pairs retain multiplicity.
- `POST /v1/imports/:id/commit` saves both sides and their confirmed link
  in one batch. A pair adds two transactions and increments `linked` once.
  Use `skipLines` for both sides together. Existing per-row duplicate
  review still applies. Confirm `keepLines` for each candidate the person
  chooses to keep. Metadata copying is unavailable for these file-marked
  transfers. Commit refuses a partial selection or identical destination
  accounts with 400 `import_transfer_requires_pair`, and one previously
  saved side with 409 and the same code. A repeat upload of a saved pair
  reports matched rows. Older transfers already saved as separate entries
  are flagged in a preview warning when their identities match.
- A missing, ambiguous or cross-currency counterpart appears as a line
  error requiring the existing explicit skip acknowledgement. If History
  sources excludes one side, the excluded row stays in that review and
  the other side gets an error. The English opening-balance marker gets a
  line error so it can be set separately in the account details.
  Comma-grouped and nonbreaking-space-grouped amounts are accepted with
  the existing decimal-point format. Cross-currency transfer pairing and
  localized marker formats still need verified examples. Converted values
  remain in the note and each currency keeps its own minor units.
- The existing undo route removes the inserted legs and rejects the link.
  This change uses the current database schema.

### Verification

The Worker regressions cover transfer report totals, duplicate re-import,
undo, paired and one-sided review, repeated amounts, history-policy filtering,
currency-specific mappings, reuse across narrowed exports and atomic rollback
when a saved identity was moved outside the preview window.

## 2026-12-10 — Fetch Kite fills after the regular equity session

Started from main at `7cff219` after PR #58. Finding 12 identified trades
placed after the noon India time sync that the next day's run could miss.
Zerodha documents that the trades command lists that day's executed fills
and that a Kite login expires around 06:00 IST. [Trades](https://github.com/zerodha/kite-cli/blob/8312ff7abb90ccfcc4ecf6174a7c887012ebfd69/docs/guide/orders.md#order-history-and-fills) · [Session expiry](https://github.com/zerodha/kite-cli/blob/8312ff7abb90ccfcc4ecf6174a7c887012ebfd69/docs/guide/getting-started.md#session-expiry)

### API contract for Claude

- The existing five-minute Worker cron still schedules Kite at noon IST
  and now makes the connection eligible again at 16:30 IST (11:00 UTC).
  This is for regular equity days, including the post-close session. A
  successful manual sync at or after that time satisfies the afternoon run.
  The existing connection health, last successful sync time and manual sync
  response tell the app when the last fetch succeeded. Repeated fills keep
  their existing identities.
- If a run is incomplete, the normal continuation picks it up. Failures
  still use the existing backoff and expired tokens still require repair.
  Both scheduled passes use the existing D1 allowance. No client change,
  migration, or extra Cron Trigger is needed.
- The 16:30 pass cannot capture sessions or fills after that time. An
  expired login or provider outage can still leave a gap. Previously missed
  fills are a separate historical tradebook reconciliation task. The current
  balance and holdings are independent of that history.

### Verification

The Worker scheduler test uses invented records to verify that a successful
noon sync still fetches and saves the later fill at 16:30 IST. It checks that
the repeated fill is saved only once, another provider's noon sync stays
current, the next five-minute tick skips the successful Kite run, and both
Kite calls stay within the D1 query allowance.

## 2026-12-10 — Read verified exchange-rate backfill progress

Started from main at `58f3579` after PR #59. This answers Claude's request
for a progress read in Exchange rates. The Worker reads the committed
Frankfurter backfill checkpoints and the scheduler's date target. A stored
rate from a refresh, manual backfill or another source does not prove that
the days around it were verified.

### API contract for Claude

- Call authenticated `GET /v1/fx/backfill/progress`. Omit `quotes` for the
  nine default currencies. To include account, transaction or display
  currencies, send `?quotes=INR,USD,EUR` with the complete list you want in
  this request. The Worker accepts up to 32 comma-separated three-letter
  codes per call, normalizes case, removes duplicates and sorts by code.
  A supplied empty or malformed list returns 400 `invalid_fx_quotes`.
- The response is `{ base: 'USD', source: 'frankfurter_ecb', target, quotes }`.
  The `target` is `{ from, through }`, both inclusive `YYYY-MM-DD` in UTC.
  Its start is the oldest saved transaction across all currencies and its
  end is yesterday. When no transaction is old enough to backfill, `target`
  is null.
- Each quote has `{ quote, verified, status }`. `verified` is null or the
  inclusive `{ from, through }` interval committed by the automatic
  backfill. The scheduler verifies calendar days against the preceding
  published rate on weekends and holidays. The checkpoint shows verified
  coverage, so its endpoints can differ from the first and last stored
  rate dates.
- `status: 'caught_up'` means the checkpoint covers the current target.
  `partial` means part of the target still needs a checkpoint, including
  when an older import moves its start back. `unverified` means there is a
  target and no checkpoint for that quote. This includes currencies whose
  provider support is unknown. `no_history` means there is no target range.
  `base` is the status for USD, which needs no cross rate and has null
  `verified`.
- This route performs one read-only D1 query and makes no provider calls.
  It uses the existing migration 0006 tables and the transaction date
  index. The existing manual backfill route remains separate from the
  automatic checkpoints.

### Verification

Worker tests exercise the default list on an empty database, token and
quote validation, deduplication, the query budget, ordinary stored rates
with no checkpoint, a real automatic backfill with invented provider
responses including a weekend, and an older import that reopens the range.

WazirX history remains open. The exchange's Postman collection lists
`fromId` and date filters on `myTrades`, but the parameters are disabled in
that example and it contains no response examples to establish page
boundaries. A verified account-history paging contract is still needed.
[WazirX collection](https://github.com/WazirX/wazirx-api-postman/blob/78112426900969c31a4285b0b9990b5c36befdf2/collections/wazirx_spot_api_v1.postman_collection.json#L1402)

## 2026-12-10 — Include Coinbase Advanced Trade fills in investment history

Started from main at `6392c37` after PR #60. Finding 14 noted that Coinbase
sync discarded `advanced_trade_fill` wallet rows. A public redacted response
shows the completed base wallet entry and nested product, order, price and
commission. Rotki documents the signed wallet amount and optional order side,
including the two wallet legs that a fill can produce. The tests here use
invented trades. [Redacted wallet response](https://github.com/eprbell/dali-rp2/issues/91) · [Wallet fill semantics](https://github.com/rotki/rotki/blob/253e5657d6c5cfb8de9c2c57ffd992e1195160dc/rotkehlchen/exchanges/coinbase.py#L1003)

### API contract for Claude

- The existing Coinbase sync uses the same paginated wallet ledger and
  credentials. A completed Advanced Trade fill with a base wallet row,
  a provider order ID and a quote matching the account's native currency
  now produces a normal investment buy or sell. The gross is the executed
  unit price times the units. Buys include quote commission in cost. Sells
  subtract it from proceeds. If the provider supplies an order side, it
  must agree with the signed base amount.
- The fill's wallet row ID identifies the activity, so repeated pages and
  repeated syncs cannot add it a second time. Fills belonging to the same
  order remain distinct. If an ordinary buy or sell and Advanced fills
  share an exact provider order ID and side, the stored representation
  takes precedence. For a first sync with both, the ordinary order is used.
  Amounts and dates are never used to decide that trades are duplicates.
- Previously sold coins can contribute to realized gains even when no
  current position uses their activity. The ordinary investment dataset
  still supplies the activities, lots, and securities. No client change or
  database migration is required for this sync behavior.
- Coverage is limited to completed base-leg rows available in the wallet
  history, with the existing page cap. Quote-only fills, non-native quote
  amounts and generic `trade` conversions still need separate handling.
  Current holdings are independent of the available trade history.

### Verification

Connector tests cover an older row without `order_side`, a sell with an
explicit side, multiple pages and a repeated fill, exact minor-unit costs
and realized gains on a sold-out coin, unsupported rows, and both orders of
cross-source overlap. The Worker test saves an ordinary order, brings in a
later fill for it, and verifies that the database and realized gain only
count the order once.

## 2026-12-10 — Clean up abandoned statement import previews

Started from main at `6392c37`. Migration 0015 gives unfinished previews a
30-day review window. Existing unfinished previews get the full window when
the migration runs. Once the daily maintenance jobs finish, each spare nightly
tick can remove up to eight expired previews or previously discarded copies
and process up to eight queued original-file deletions. Unreadable files
remain available for manual deletion. Saved imports and files retained after
undo stay in the vault.

### API contract for Claude

- `POST /v1/imports/:id/discard` returns `{ ok: true }` after removing an
  unsaved preview and its original. Calling it again is safe. After discard
  or expiry the import and vault file reads return 404. The discard route
  returns 409 for a saved or undone import and for a save lease up to five
  minutes old. An older lease can be discarded. Expiry also requires that
  the preview's review window has elapsed.
- The vault's file-deletion route keeps its existing response. Both routes
  record pending file deletion in the same D1 transaction that removes the
  import. After a storage failure, a retry or nightly cleanup can finish the
  deletion. Another import that references the same original keeps it.
- Update the vault's retention explanation when adopting this change. A saved
  or undone statement remains stored. An unfinished preview is temporary,
  and replacing or cancelling one releases its copy.

## 2026-12-10 — SnapTrade portal status and replayable completion

Started from main at `a7e87e1`. Addresses the SnapTrade completion and
browser-status requests. The Worker saves the completion result together with
the affected connections. A lost reply can be recovered until the session
expires. New brokerages, their credentials and slot usage are saved in one
transaction. A repair still verifies that the saved authorization is enabled.

### API contract for Claude

- Poll authenticated `GET /v1/link/snaptrade/:linkId`. It returns
  `{ linkId, status, completion }`. A new session is `pending`. The signed
  browser callback moves it to `returned`. Closing the tab can leave it
  pending until expiry. A returned session can proceed to the existing
  completion action. Polling reads local session state only.
- A confirmed `done` contains `completion: { connectionIds, repaired }`.
  Repeating the existing completion POST returns that saved result with
  HTTP 200. The first successful new login returns 201 and a repair returns 200. A legacy done session without a saved result reports
  `result_unavailable` with null completion and returns 409
  `link_result_unavailable` from POST. Reload Accounts for those sessions.
  Pending, returned and failed sessions have null completion. Unknown or
  expired sessions return 404.
- If another session changes the linked brokerages during a save, refresh
  Accounts and retry after 409 `connection_changed`. The session's completion
  response describes that sign-in, even if a later sync requires repair.
  These routes use the existing link-session schema.

## 2026-12-11 — Report unknown balances accurately to connected assistants

Started from main at `6392c37` after PR #60. This addresses the
`list_accounts` issue in Claude's MCP handoff. The tool now reads the same
manual balance metadata as the app. It distinguishes an unknown balance
from a confirmed zero and continues to hide hidden accounts by default.

### API contract for Claude

- The MCP `list_accounts` tool includes `currency` on every account. When
  the current balance is unknown, `balance` and `balanceAsOf` are both
  null. Known balances, including zero, keep their existing money object
  and timestamp. Accounts with no manual balance metadata retain their
  existing balance behavior. The HTTP account routes and mobile types
  need no changes.

### Verification

The MCP integration test creates an account with an unknown balance through
the Worker API and checks its result alongside a known zero balance. It
also exercises the hidden-account option.

## 2026-12-11 — Return the provider's retry delay when linking accounts

### API contract for Claude

When a `/v1` request returns HTTP 429 with `error: "rate_limited"`, read
the `Retry-After` response header. Its value is a nonnegative whole number
of seconds. A provider delay of zero stays zero. The Worker uses 15 seconds
when the provider gives no usable delay, and exposes the header to browser
clients. After merge, the Sophtron poller can use this delay and keep its
15-second fallback for older Workers.

The connector accepts delays in seconds and standard GMT HTTP dates. It
rounds fractional delays up and treats a date in the past as zero. When
the provider asks for more than ten seconds, the connector immediately
returns the rate-limit error so the caller can schedule the next attempt.
Shorter waits still use the connector's existing retry budget.

## 2026-12-12 — Keep a single receipt attached to each purchase

### API contract for Claude

An explicit attachment through `POST /v1/receipts/:id/attach` or an upload
to `POST /v1/receipts` with `transactionId` selects the photo for that
transaction. If it replaces a previous receipt, the Worker returns the old
receipt to `needs_review` with `matchedTransactionId: null`. The image and
line items stay available. Moving a receipt also clears its previous
transaction. Reload the dataset after a replacement to see both receipts.

An upload without a selected transaction can auto-match only while the
receipt and purchase are both available. If another request claims the
purchase during matching, the upload still returns 201 with the saved
receipt, `match: null`, and any remaining candidates. A manual attachment
of the incoming receipt takes precedence and is reflected in the response.

Migration 0016 returns older receipts with a one-sided match to review.
It keeps the photo named on the transaction and leaves the stored files
and receipt details available.

## 2026-12-11 — Keep failed AI calls out of the daily allowance

Started from main at `722a14c` after PR #68. This addresses the AI failure
reports in Claude's Blocks D and E. No migration or mobile changes are needed.

### API contract for Claude

- `GET /v1/ai/status` keeps the existing response. `workersAiCallsToday`
  includes requests in progress so two devices cannot use the last call.
  A refusal at the cap leaves the count alone. A failed PDF conversion,
  provider error, empty answer or unreadable JSON reply releases the slot
  on the UTC day the request started. A successful PDF read still counts
  once. The default is 300 calls per day. An invalid limit disables calls.
- `POST /v1/ai/ask` returns 503 `ai_unavailable` for provider failures,
  including Anthropic SDK errors and network or response failures from
  OpenAI, compatible services and paid Gemini. The message omits raw
  provider errors. AI switched off still returns 409 `ai_disabled`.
- This counter tracks the app's allowance. Cloudflare can meter work even
  if the request fails. An interrupted Worker that cannot release its
  reservation can leave it counted until the UTC day changes.

## 2026-12-11 — Retry a saved receipt photo after an AI failure

Started from main at `455acfe` after PR #69. Migration 0017 adds a private
scan timestamp. Retrying reads the original R2 image in place. It creates
no receipt or file copy. New uploads and retries reject unreadable AI
responses so an empty result cannot permanently block another attempt.

### API contract for Claude

- Offer a deliberate retry for an unread receipt. Call authenticated
  `POST /v1/receipts/:id/retry` with no body. A receipt can be `failed`,
  `uploaded`, `matched` or `needs_review`. Its merchant, date, currency,
  total, subtotal, tax, tip and AI confidence must all be null and its
  line items empty. An attachment can hide a previous scan failure.
- On 200 use the upload's existing `ReceiptResponse` shape. A previously
  attached receipt stays with the selected transaction, with `match: null`
  and no candidates. Unattached receipts follow the usual automatic
  matching and candidate review rules. Refresh the dataset after success
  or a lost response before offering another retry.
- A 409 `receipt_scan_unavailable` means a scan is in progress or the
  receipt already has details. A new request can replace a stalled scan
  after five minutes. A 409 `receipt_changed` means the receipt changed
  during the scan. Reload before trying again. A failed scan leaves
  existing details and attachments alone.
- AI off returns 409 `ai_disabled`. A provider failure or unreadable reply
  returns 503 `ai_unavailable`. A missing receipt or image returns 404.
  An empty, oversized or unsupported stored image returns 400.
- `GET /v1/receipts/:id/image` now sends `Cache-Control: private, no-store`.
  The retry button still needs to be added on mobile after merge.

## 2026-12-12 — Cash corrections, retry protection, validation and confirmed transfers

Started from main at `f64f509` after PR #71. Migration 0018 records cash
request identities. Migration 0019 updates both sides of existing confirmed
links and preserves their earlier classification if sync or import undo
removes the other side. Apply both migrations before using this Worker.

### API contract for Claude

- `POST /v1/accounts/cash` and `POST /v1/cash` accept an optional
  `idempotencyKey` of 1–200 ASCII letters, digits, underscores or hyphens.
  Make one key per new action and keep the original body and key across
  retries, including a lost reply. Account and entry keys are independent.
  The MCP tool `add_cash_transaction` accepts the same entry key.
- With a key, the existing response gains `replayed: false` on creation
  (201) or `replayed: true` on a retry (200). The latter returns the
  current account or transaction, even after an edit or a default wallet
  change. Reload on replay to avoid applying the balance movement twice.
  Changed details return 409 `idempotency_conflict`. A deleted subject
  returns 409 `cash_record_missing`. Without a key the old 201 response
  remains and each request can create a separate record.
- `PATCH /v1/transactions/:id` keeps the transaction response. Refresh
  accounts after editing a hand-entered cash amount and update the text
  in `EditTransactionSheet`. The wallet now replaces the recorded effect
  with the new signed amount. Deleting reverses the latest effect. Entries
  from before a manual balance reset leave that balance alone. An unknown
  balance stays unknown. For 409 `cash_balance_unknown` on a legacy entry,
  ask the user to set the current wallet balance first. A 409
  `cash_balance_overflow` leaves the edit unsaved. Reload after 409
  `account_changed` before retrying.
- Transaction edits and cash entry dates must be real `YYYY-MM-DD` dates
  from 1900 through today in UTC. Amounts must be nonzero safe integers in minor
  units. Missing tags on an edit or `POST /v1/transactions/:id/split` return 400. Only name, notes and review state can change on the whole, including
  via the category and review routes. Edit categories on the parts. Undo
  the split before changing amounts or linking either the whole or a part.
- `POST /v1/transactions/:id/link` and `POST /v1/transfer-links/:id/confirm`
  persist the matching kind, review state and link on both sides. ATM
  withdrawal legs use `transfer`. Linked amount and kind edits return 400.
  `POST /v1/transactions/:id/unlink` and `POST /v1/transfer-links/:id/reject`
  release active sides as regular, unreviewed transactions and clear
  transfer categories. Declining a suggestion leaves both transactions
  alone. Reload the dataset after changes to pick up removed suggestions.
  Mobile and shared API type changes remain with Claude after merge.

## 2026-12-12 — Rule previews, edited learned rules, FX transfers and repeat PDFs

Continued PR #72 from `976ebfe` at the user's request. Apply migration 0020
after 0018 and 0019 before deploying. It adds a private PDF reading to each
retained import. Older imports have no reading until the PDF is uploaded
again. No mobile or shared files changed.

### API contract for Claude

- Use authenticated `POST /v1/rules/preview` for a new rule or
  `POST /v1/rules/:id/preview` for an edit or toggle. Send the same complete
  rule body as a save. The 200 response contains `previewToken`, `changed`,
  `changedByRule` and `samples`. Preview writes nothing. A missing edit
  target returns 404. The simulation replaces the old rule and uses actual
  priority and field protection, excluding split parents.
- `changed` counts distinct transactions that would change under all enabled
  rules. `changedByRule` counts those where the draft contributes a change.
  Each of up to ten samples contains `transactionId`, `before` and `after`
  with just the changed fields, and a boolean `changedByRule`. Draft examples
  come first. Disabling a rule leaves previously applied values intact.
- Pass the returned `previewToken` as an additional JSON field with the same
  draft on `POST /v1/rules` or `PUT /v1/rules/:id`. A different draft,
  changed rules or changed history can return 409 `rule_preview_changed`.
  Preview again before saving. The token is optional for older clients.
  Both routes accept `?apply=false` to save for future transactions only.
  Otherwise the saved rule and all resulting changes commit together.
  The existing `{ rule, applied }` response and `POST /v1/rules/run` remain.
- An edited or disabled learned rule becomes `source: 'user'` with its
  original ID. Remove the warning that the next correction can replace
  it. Corrections still add examples and update untouched learned rules.
  Older learned rules with separate creation and edit times are protected.
- Monefy uses the existing preview pairs and commit routes. After matching
  equal original amounts in one currency, reciprocal To/From rows in
  different currencies can pair on the same day with equal, opposite,
  nonzero converted amounts in the same currency. Repeated amounts need
  matching descriptions or identical copies. Conflicting or ambiguous
  values remain line errors. Each leg keeps its original currency and
  amount. The implied rate uses both original major-unit amounts.
- Identical PDF bytes reuse the first retained, usable extraction on
  `POST /v1/imports`. Each upload still gets a separate import ID and
  original. Keep the previous preview until the replacement succeeds.
  Line numbers survive changes to the destination and date filters.
  Currency fallback, history policy and duplicate checks run again.
  Failed and empty readings can be retried. Removing the last stored
  reading permits fresh extraction. Overlapping first uploads may both
  call AI, but a conflicting preview retries using the winning reading.
  AI must still be enabled. No extra client fields are required.

## 2026-12-12 — Receipt uploads, AI jobs, follow-ups and list pagination (14–17)

Updated to main at `5daa77f` after PR #72. These changes reuse the existing D1 tables
and require no new migration. The backend tests use invented data and
injected AI responses. Mobile and shared types still need updates after merge.

### API contract for Claude

- `POST /v1/receipts` accepts an optional multipart text field
  `idempotencyKey` of 1–200 letters (ASCII), digits, underscores or hyphens.
  Generate one random key per upload action. Keep it across retries, along
  with the same bytes, MIME type and optional `transactionId`. An intentional
  new upload needs its own key. With a key, a 201 adds `replayed: false`
  to `ReceiptResponse`. A repeat returns 200 with `replayed: true`, the current
  receipt, `match: null` and up to four current candidates. Use the receipt's
  `matchedTransactionId` for the attachment. Replays leave later edits intact.
  Without a key, the existing 201 response shape remains unchanged.
- An overlapping upload returns 409 `receipt_upload_in_progress`. Retry with
  the same key. A stalled reservation can be reclaimed after five minutes.
  A changed image, MIME type or purchase returns 409 `idempotency_conflict`.
  A deleted receipt returns 409 `receipt_missing`. Refresh instead of silently
  issuing a new key. Empty images and malformed keys return 400. To scan a
  saved but unread receipt, keep using `POST /v1/receipts/:id/retry`.
- `POST /v1/ai/jobs/:job` returns 409 `ai_job_in_progress` while the same
  job or its nightly step holds a lease. Show that the job is running and
  refresh later. Different jobs can run together. Manual leases expire after
  15 minutes. A nightly step waits for a later scheduled tick if busy.
- `POST /v1/ai/ask` still returns `{ answer }`. Send `question` (3–500 trimmed
  characters) and optionally `history`, an array of up to five earlier
  `{ question, answer }` pairs, oldest first. Each prior question has the same
  limits. Each answer is 1–4,000 trimmed characters. History can contain
  at most 8,000 characters total across those fields. Drop older pairs first.
  Invalid input returns 400. Clear history for a new conversation. The Worker
  sends the supplied text to the selected AI provider with freshly computed
  summaries and does not save the conversation.
- `GET /v1/vault`, `GET /v1/imports` and `GET /v1/alerts` retain their
  `files`, `imports` and `alerts` arrays respectively. Each adds
  `nextCursor: string | null`. Pass a non-null value as `cursor` to fetch
  older rows. A null value ends the list. Optional integer `limit` starts
  at 1. The default and maximum are 200 for files and imports, 100 for
  alerts. Files and imports share cursors. Keep `dismissed=1` on each page
  of dismissed alerts. Reset the cursor on filter changes or refresh.
  Dismissed alerts use dismissal time, all other lists use creation time,
  newest first with descending ID for ties. Invalid cursors or limits
  return 400 `invalid_cursor` or `invalid_limit`.

### 2026-12-17 follow-up — Recurring charges and planning questions

Checked the six app studies in `research/` against the recurring job, Ask
screen, Spending Plan and MCP tools. Rocket Money and Sure informed the
payday breakdown. Monarch and Copilot informed the calendar and recurring
review. Lunch Money informed currency handling and Simplifi informed the
separation of bills, saving and other spending. The results are estimates.
No new migration or mobile release is required for the existing Ask screen.

### API contract for Claude

- `POST /v1/ai/jobs/recurring` and nightly detection use posted, included
  regular transactions up to the run date. After three equal charges, a new
  price can exceed the old 25% band. A change over 50% needs a second charge
  at that price. Variable, paused and cancelled items skip price alerts.
  Fixed increases include annual impact in the existing alert message.
- `POST /v1/ai/ask` keeps the same request, response and AI switch. Try
  “How much is due before my next payday?”, “What do my subscriptions cost
  a year?”, “What bills are due in the next 30 days?” and “What is left in
  my spending plan?” The Worker calculates these answers directly. A follow-up
  such as “And now?” refreshes the numbers. Other questions retain the existing
  provider flow including the recent conversation supplied by the app.
- Read-only MCP tool `recurring_forecast` takes optional `from` (YYYY-MM-DD,
  default today) and `days` (1–90, default 30). Totals cover the whole window
  in each currency. The first 100 dated occurrences are included with
  `totalOccurrences` and `truncated`. The next scheduled income can be any
  recurring income. Same-day bills are separate. Past and missing dates are
  counted separately. Annual subscription estimates cover all active items,
  including those marked for cancellation until their status changes.
- Read-only MCP tool `spending_plan` accepts optional `currency` (default
  primary). It applies shared money policies, monthly equivalents and savings
  settings. `savingsSource` distinguishes defaults from saved amounts.
  `remaining` is null without income or required rates. Both tools omit
  hidden accounts. Neither changes a bill or cancels a service.

## 2026-12-12 — Connector history and retries, FX, categories, accounts and assistants (9–13 and 18–20)

Started from main at `1183d94` after PR #73. No new migration. This batch
changes the Worker and connectors. Mobile adoption, a release and live
provider verification remain separate. Tests use invented data only.

### API contract for Claude

**9–10. Trade history**

Continue syncing when the existing sync response has `more: true`, even
when the local `remaining` count is zero. The next call resumes the provider
page after the local writes are saved. Current holdings and trade history
can have different coverage.

- WazirX scans listed INR, USDT, BTC and WRX pairs, including assets no longer
  held. It follows descending trade timestamps with an overlap, scoped trade
  IDs and a per-call page limit. For crypto pairs, each side uses the trade
  day's INR candle close, a daily valuation estimate. Missing historical
  prices and stalled pages report failures. Delisted markets absent from the
  ticker list cannot be discovered. See the [WazirX spot collection](https://github.com/WazirX/wazirx-api-postman/blob/master/collections/wazirx_spot_api_v1.postman_collection.json)
  and [candle format](https://github.com/ccxt/ccxt/blob/4.3.65/ts/src/wazirx.ts#L306-L357).
- Coinbase resumes wallet orders and ledger pages. Completed conversions
  require a trade identifier, signed wallet units and a usable native value.
  For Advanced Trade, an existing representation wins. New overlaps prefer
  retail orders, then base fills, then quote fills. A non-native quote needs
  an explicit side and native valuation. Rows without sufficient evidence
  are skipped. See [conversion and fill semantics](https://github.com/rotki/rotki/blob/253e5657d6c5cfb8de9c2c57ffd992e1195160dc/rotkehlchen/exchanges/coinbase.py#L823-L889).

**11. Historical Zerodha equity trades**

Kite serves today's fills. Offer a Zerodha Console equity CSV for missed days
on a linked INR brokerage account. Send multipart `file` to authenticated
`POST /v1/accounts/:id/zerodha-tradebook/preview`. Use up to 2 MB and 5,000
rows. Required columns are `symbol`, `trade_date`, `exchange`, `trade_type`,
`quantity`, `price` and `trade_id`. Use NSE or BSE, whole quantities and
ISO or day-first dates. Values are gross INR without brokerage charges.
Derivatives and other unsupported rows fail the whole file.

The preview returns `{ rows, duplicates, added, warnings, previewToken, examples }`.
Show the proposed additions and up to ten examples. After confirmation send
the same file and `previewToken` to `POST /v1/accounts/:id/zerodha-tradebook/commit`.
The result contains the counts and warnings. Reload the dataset. On a lost
reply or 409 `tradebook_changed`, preview again. Conflicting fills return 409
`trade_conflict`. Invalid or oversized input returns 400. The file is not
retained. This rebuilds affected derived lots and archives replaced basis.
Current holdings, account balances and the live sync cursor are unchanged.

**12 and 20. Retry keys for external actions**

Use an optional `idempotencyKey` of 1–200 ASCII letters, digits, hyphens or
underscores. Generate a random key per action. Reuse it only on an exact
retry. A changed target returns 409 `idempotency_conflict`. An overlapping
or unacknowledged attempt returns 409 `action_in_progress`, then
`action_unconfirmed` after two minutes. Check the current state before
starting a new action. The Worker never automatically resends an uncertain
write. The retry records contain no password, MFA answer or client secret.

- `POST /v1/link/sophtron/start` accepts a key for a new login or repair.
  A retry recovers the same link ID or saved terminal response. Resume normal
  status polling on `pending`. Expired sessions return 404. Give each new
  answer to `POST /v1/link/sophtron/:linkId/answer` its own key. A confirmed
  retry returns the same pending acknowledgement. A changed username,
  password or answer needs a fresh key because secret fields are never
  compared against stored values.
- `POST /v1/mcp/clients` trims names and accepts one to five distinct HTTPS
  redirects or local HTTP callbacks without embedded credentials or fragments.
  The first 201 shows the secret once. Keyed responses add `replayed`. A
  repeat returns 200 with the same client ID, `clientSecret: null` and
  `replayed: true`. If the original secret was lost, remove the unused
  registration and deliberately register again with a new key. A missing
  client on replay returns 409 `client_missing`. Registration, listing and
  deletion can return 503 `oauth_unavailable`. An incomplete client or grant
  list returns 503 `oauth_list_incomplete` to avoid showing a partial list.

**13. Rate refresh**

`POST /v1/fx/refresh` keeps `openExchangeRates` and `frankfurter` as counts
of changed rows. Each key under `sources` gives `status`, `received`,
`changed` and optional `httpStatus`. Status is `ok`, `not_configured`,
`unavailable`, `invalid_response` or `storage_error`. A successful refresh
can change zero rows. Show partial successes independently. When neither
source succeeds the response is 503 `fx_refresh_failed` with both results.

**18. Categories and groups**

- `GET /v1/category-groups` returns `{ groups }`. POST accepts `name`, `kind`
  and optional `order`. PATCH on `/v1/category-groups/:id` accepts a name
  or order. Both writes return `{ group }`. DELETE removes an empty group.
- `POST /v1/categories` and `PATCH /v1/categories/:id` validate trimmed names,
  shared icons, color slots and matching category and group kinds. PATCH can
  change the icon, color, group and kind in addition to existing fields.
  Names must be distinct within a group, group names within a kind.
  Move to a compatible group when changing kind. Only unused categories
  can change kind or be removed with DELETE. Keep at least one category.
  Use archive or merge for referenced categories. DELETE returns `{ deleted: true }`.
- POST `{ ids }` to `/v1/category-groups/reorder` for all groups or
  `/v1/category-groups/:id/reorder` for every category in that group,
  including archived entries. Send 1–2,000 distinct IDs in the desired
  order. The update is atomic and returns `{ ids }`. Reload on 409.

**19. Account corrections**

`PATCH /v1/accounts/:id` still requires `expectedVersion`. Set
`isDefaultCash: true` on a visible manual cash wallet to select it for its
currency. Reload accounts to see the previous default cleared.
`openingBalance` accepts `{ amount, date }` in minor units or null to clear.
Opening changes leave the current balance intact. A current reading wins
on a shared date. Future readings are invalid on creation and update.
Use the returned account and version, and reload after a 409.

## 2026-12-12 — Manual account dates before noon UTC (PR #74)

The browser check failed at both widths because the new balance validation
treated today's date from the account form as a future reading before noon.
The Worker regression test reproduces the 400 at 04:15 UTC and covers both
creation and editing. The browser test and app forms are unchanged.

### API contract for Claude

`POST /v1/accounts/manual` and `PATCH /v1/accounts/:id` continue to accept
the forms' noon UTC timestamp for today's calendar date even before noon.
The Worker uses the UTC day, preserves the submitted reading and still rejects
later dates and other future timestamps. The opening date rule is unchanged.

## 2026-12-13 — Historical review of account, import and investment integrity

I traced 35 merged Codex PRs through #74 on main at `4836ba4`. Their combined
diffs touched 199 distinct paths. The workspace TypeScript projects include
170 of the 171 TypeScript paths. The deployment and recovery tests load the
remaining Vitest configuration directly. This inventory guided the review
and tests. It does not establish complete branch coverage.

- For #10–13, #16, #24, #28, #31, #34–36, #41, #55–58, #63 and #72 I
  checked bank matching, ownership of imported rows, account editing and
  undo. Equal amounts and dates can describe different purchases. Automatic
  matches now require a shared description or merchant, or an explicit
  provider identity. An explicit pending reference must point to a hold.
  Cash deposits, links, wallet creation and balance effects commit together.
- For #38, #59, #61, #64–65 and #74 I checked investment snapshots, history
  and retries. Coinbase now combines wallets per asset before rounding and
  includes foreign cash at its spot rate. WazirX can use a positive USDT
  cross rate when the direct INR price is zero. A partial valuation from
  either connector leaves the prior account, holdings and cursor in place.
- For #20, #22, #60, #62, #68–69, #71 and #73 I checked scheduled and
  on-demand rates, assistant totals, consent, receipts and retry behavior.
  Ask now flags missing rates and ignores future transactions. FX readers
  check the decoded byte count, dates, base and rates before storing them.
- For #18 and #39–40 I checked the recovery and deployment code and its local
  tests. A fresh SQLite database applied all 20 migrations with clean foreign
  keys after every migration and passed the integrity check. The Worker
  bundled in a dry run. Provider tests use fixtures. No live accounts,
  production restore, deployment or retrospective balance repair were run.

### API contract for Claude

- `POST /v1/cash` skips hidden wallets and rejects an explicitly selected
  hidden wallet with 409 `account_changed`. ATM matching skips excluded rows.
- `DELETE /v1/imports/:id/transactions` keeps bank-adopted rows and removes
  matching generated ATM deposits with their imported withdrawals. The
  `removed` count excludes generated deposits. Undo respects later manual
  balance readings. Legacy deposits without a saved effect are treated as
  generation zero. Both import undo and `DELETE /v1/transactions/:id/split`
  return photos from deleted lines to `needs_review`.
- `POST /v1/fx/backfill` returns 400 `invalid_body` for invalid, reversed or
  future ranges, and 502 `fx_history_unavailable` for an unverifiable provider
  response, including over 1,000,000 decoded bytes. `POST /v1/fx/refresh`
  reports bad latest data as `invalid_response` per source with a 32 KiB limit.
- `/authorize` rejects invalid callbacks and wholly unsupported scopes locally
  with 400. A temporary failure returns 503. The MCP tool `budget_status`
  returns each budget in its own currency with `monthTransactionsWithoutRate`
  for the month in that currency. `net_worth_history` excludes unknown manual
  balances, reports `accountsWithoutRate` IDs at the top level and per point,
  and uses null when all participating balances lack rates.

## 2026-12-17 — Amazon order review and history

Reviewed the Monarch retail sync and Copilot order history research on main through
PR #88. The existing Amazon export stays on device until the app sends parsed
orders. A charge shared by several waiting orders needs review even when each
order has just that one candidate. Existing matches stay reserved. Completed
syncs retry matching after transfers when seven D1 statements remain. An import
also retries, including an empty batch.

### API contract for Claude

- `GET /v1/orders` accepts optional inclusive `from` and `to` order dates
  (YYYY-MM-DD) and `search` (literal substring of the external order number
  or an item title, trimmed, up to 500 characters, ASCII case insensitive).
  Counts respect these filters across all statuses and pages. Reset the cursor
  on filter changes. Bad ranges or dates return 400 `invalid_date`, overlong
  searches return 400 `invalid_search`.
- `DELETE /v1/orders/:id` returns `{ ok: true }` even if already absent. Only
  unmatched, ambiguous or dismissed orders without a charge can be removed.
  A linked order returns 409 `order_linked`. Undo an item split and dismiss
  the match first. Deletion leaves bank transactions intact. A later import
  can recreate the order. Keep it dismissed to ignore it permanently.
- The existing Needs a look section can now receive ambiguous orders with
  one candidate. Choosing a match reserves the charge for that order.
