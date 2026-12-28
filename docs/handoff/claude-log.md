# Claude handoff log

Claude appends an entry here after each task. Codex's log is `codex-log.md`; Claude never edits it. No secrets, personal details or real account data in this file.

## 2026-11-12 — Phase 1: phone safety (settings, backend scoping, fixed test clock)

Started from `main` at `24d7195` (PR #13 merged; PRs #10 to #12 verified as merged) on `claude/focused-heisenberg-3xmrry`. Closes findings **6, 15 and 17** from the Codex review. Only `apps/mobile/` and this log changed. No shared, backend, connector, root-config, workflow, dependency or lockfile changes.

### What changed

Settings the backend keeps (finding 6):

- `apps/mobile/src/data/backend/settingsSync.ts` (new) replaces the old "send every server setting whenever anything changes" watcher that lived in `sync.ts`.
  - The backend's settings arrive with `GET /v1/dataset` and are put into the phone's settings store. Nothing is sent to a backend until its settings have arrived on this device in this session.
  - A change sends only the changed field: `{ "hapticsEnabled": false }`, or for money policies only the policy that changed: `{ "moneyPolicies": { "transfers": "count" } }`. The Worker's `PATCH /v1/settings` already merges partial bodies, so no backend change was needed.
  - A change that could not be sent (offline, error, made before the first load finished) waits and is sent after the next successful load. It is saved in AsyncStorage (`billionaire.pendingSettings`, tagged with the backend it is for) so it survives closing the app.
  - A dataset answer requested before a confirmed save is not allowed to put the old value back.
- `apps/mobile/src/data/settingsStore.ts`: `updateSettings` (a change made in the app) now notifies change listeners with before and after; new `applyBackendSettings` (the backend's copy arriving) does not. New `subscribeSettingChanges`. Existing exports are unchanged.

Requests and saved data tied to the selected backend (finding 15):

- `apps/mobile/src/data/backend/config.ts`: the config has a `scope`, a random id that is replaced whenever the URL or token changes or the token is forgotten. It is stored in AsyncStorage (`billionaire.backendScope`) and is not derived from the token. Saving the same URL and token again keeps the scope. Forget token now switches scope before the secure store finishes deleting.
- `apps/mobile/src/data/backend/client.ts`: every `api()` call made with the saved URL and token is aborted when the scope changes, and an answer that still arrives is thrown away as a `BackendError` with code `superseded` (`isSuperseded(e)`). Calls that name their own URL and token (the check in Settings before saving) are left alone.
- `apps/mobile/src/data/backend/sync.ts`: the in-flight dataset load is keyed by scope. On a scope change the app goes back to sample data at once, deletes the saved copy, cancels the delayed reload and drops waiting settings, then loads the new backend. `persist()` sends a change only when the data on screen was loaded from the backend selected now (new `canSaveToBackend()`), and neither undoes nor reports a save whose backend changed meanwhile. Before this, an edit made to the sample data while the first load was running could be sent to the backend.
- `apps/mobile/src/data/backend/datasetCache.ts` and `datasetCache.web.ts`: the saved copy records its scope and is read only for the same scope. A copy from before this change has no scope and is ignored once (one slower start).
- `apps/mobile/src/data/backend/status.ts` (new): the status store moved out of `sync.ts` so `settingsSync.ts` can report errors without an import cycle. `sync.ts` re-exports the same names, so no importer changed.
- `apps/mobile/src/features/settings/sections/BackendSection.tsx`: pressing Forget token while Save is still checking no longer lets that check save a token afterwards.

Fixed test clock (finding 17):

- `apps/mobile/jest.config.js`: `Date` is fixed at `2026-11-05T12:00:00.000Z` for every mobile test (the same moment the backend tests use). Only `Date` is replaced; timers and promises are real. No test assertion was weakened: the recap test still presses "October 2026".
- `apps/mobile/src/data/__tests__/clock.test.ts` (new) checks the clock, that it does not move during a test, and that sample data (including the data the store starts with) is dated from it.

Tests added (all invented data):

- `src/data/backend/__tests__/scoping.test.tsx`: late dataset answer after Forget; late answer from the old backend after switching; new backend unreachable shows sample data, not the old backend's; saved copy opens only for its own backend and old unscoped copies are ignored; scope rules; superseded answers in `api()`; no save while sample data is on screen; no undo or banner for a save whose backend was forgotten.
- `src/data/backend/__tests__/settingsSync.test.tsx`: a new phone adopts the backend's settings and sends nothing; one field per change; one money policy per change; phone-only settings never sent; nothing saved up in sample mode; change made during the first load; refused save kept and resent; waiting change survives a restart; waiting change dropped on Forget or backend change; stale dataset answer cannot undo a save.
- `src/data/backend/__tests__/datasetCache.web.test.ts`, one more case in `src/features/settings/__tests__/backendSection.test.tsx`, and `helpers.ts` / `mocks.ts` (a fake Worker with answers the test can hold back, in-memory secure store and file system).
- `src/data/backend/__tests__/backend.test.tsx`: the "undoes a refused change" test now loads the dataset first, because saving needs the backend's data on screen. Its assertions are unchanged.

### Defaults chosen

- Conflict rule: per field, the last deliberate change wins. A field you did not change on this device always takes the backend's value on the next load.
- All twelve backend-kept settings follow the backend, including look, light/dark, haptics, dashboard layout and display currency. So a second device takes on the first device's look. If those should be per device, they need to come out of the backend's list (a Codex change to the settings schema plus one line here).
- Flex budgeting, default rollover and planning assumptions stay on the phone only, as before (the Worker's settings schema does not accept them).
- A token change on the same URL counts as a new backend: sample data shows for a moment, then the data loads again.
- Changes made in sample mode are never sent later when a backend is added.
- Screens that call the API themselves (link, import) show "The backend settings changed while this was loading, so its answer was ignored. Try again." if the backend changes under them.
- The map of receipt photos on the phone (`billionaire.receiptUris`) is still not tied to a backend. It only maps a server receipt id to a local photo path.

### Validation

- `npm run check` passed: typecheck, lint, format and **835 tests** (shared 118, connectors 345, backend 174, deployment/runtime 35, mobile 163, up from 136).
- In this cloud container ESLint ran out of memory with Node's default heap, on untouched `main` as well as on this branch. The check was run with `NODE_OPTIONS=--max-old-space-size=8192`. No config was changed for this; GitHub's CI result is the reference.
- Each guard was removed in turn to confirm a test fails without it: stale-answer guard (3 failures), wait-for-load and waiting-change overlay (1), stale-dataset marker (1), cache scope (1).
- Browser check with the exported web build against a local Worker (`wrangler dev --local`, throwaway token, invented data): the backend was set to AI off, MCP write tools on, refunds as income. A fresh browser with default settings connected, sent zero `PATCH /v1/settings`, and showed the backend's three values. One haptics toggle sent exactly `{"hapticsEnabled":false}` and the other values on the Worker were unchanged. Forget token during a held-back reload left sample data on screen, no saved copy and no token in browser storage.
- Not tested on an Android device or emulator in this session (none available here). Phone steps are in the PR.

### Remaining work and dependencies

- Phase 2 (import review flow) waits on Codex's manual-account creation API (finding 7). Needed from that contract: route and body for creating a manual non-cash account (name, type, currency, optional mask), what it returns, and whether `POST /v1/imports` can create the destination as part of commit instead. The other Phase 2 fields are already documented in the Codex log's API table.
- Shared API types for the import fields (`fromDate`, `toDate`, `accountMappings`, `currency`, `sourceFormat`, `dateRange`, `duplicateCandidates`, `requiresDateConfirmation`, `keepLines`, `warnings`) are not added yet; that is the first Phase 2 step and is authorized as additive shared edits.
- Mobile parts of findings 10 (serialized Sophtron polling) and 11 (SnapTrade cancel is not a successful Repair) are Phase 3 and wait on Codex's completion contracts.

## 2026-11-12 — Phase 2: import review flow (Monefy history and statements), without new backend work

Started from `main` at `5009636` (PR #14 merged) on `claude/focused-heisenberg-3xmrry`. Sankar asked for Phase 2 to go ahead without waiting for Codex, and for a list of what Codex needs to do. This builds everything the merged backend (PR #12) already supports and prepares the one thing it does not (a new bank account for a file that names none). Changed: `apps/mobile/src/features/import/`, additive types in `packages/shared/src/api/index.ts` (authorized for this phase), and this log. No backend, connector, root-config, workflow or dependency changes.

### What changed

`packages/shared/src/api/index.ts` (additive only; backend typecheck and tests still pass):

- `ImportPreview` gains optional `sourceFormat`, `duplicateCandidates`, `dateRange`, `requiresDateConfirmation` (the same names and shapes the backend already returns through its own `SafeImportPreview`).
- `ImportCommitRequest.keepLines`, `ImportCommitResult.warnings`.
- New: `ImportDuplicateCandidate`, `ImportDateRange`, `ImportPreviewOptions` (the multipart fields), `ImportErrorCode`, `ImportListResponse`, `ImportDetail`, `ImportUndoResult`.
- `MANUAL_ACCOUNT_TYPES`, `ManualAccountType`, `ManualAccountRequest`, `ManualAccountResponse` for `POST /v1/accounts/manual`. First written as a proposal; replaced by the merged backend contract in the next entry.

`apps/mobile/src/features/import/`:

- `importApi.ts`: preview with all options, commit with `skipLines`/`keepLines`, `getImport`, `listImports`, `undoImport`, and `manualAccountsSupported()` / `createManualAccount()` for the proposed route.
- `importFlow.ts` (pure rules, no screen): what a preview is asked for, which rows a save adds or leaves out, the reasons a save is not allowed yet, totals per account and currency, and which keep/skip answers survive a new preview.
- `useImportFlow.ts`: the screen's state and actions (pick, preview, review, save, check an interrupted save, undo, make an account).
- `pendingImport.ts`: remembers the one import whose save started but whose outcome was not seen, tied to the backend it was sent to.
- Screen parts: `ImportScreen.tsx` (rebuilt, with Import and History tabs), `WhatToImportCard.tsx`, `DestinationCard.tsx`, `NewAccountForm.tsx`, `CsvColumnsCard.tsx`, `ReviewCards.tsx`, `PreviewCard.tsx`, `ImportHistory.tsx`, `labels.ts`.

What the screen now does:

- **Dates:** From and To fields, both days included, with chips for the last six months in the file. The preview says how many readable rows fall outside the dates.
- **Accounts:** a file that names its accounts (Monefy, QIF with accounts, OFX) gets one line per account: an existing account, a new one made from the file, or left out. Only accounts in the same currency are offered. A file with no account inside gets one destination.
- **Date order:** Monefy and QIF get Day first / Month first; bank CSVs get the candidate formats. When the file can be read two ways, Import stays off until one is chosen and a new preview is made.
- **Currency:** asked only when the file has none and no destination supplies it.
- **CSV layout:** lines above the header, header on or off, date column and date format, description column, one amount column (with a sign flip) or separate debit and credit columns.
- **Possible duplicates:** the file's row next to the stored transaction(s), with Keep both or Skip the file's row for each, plus keep-all and skip-all. Import stays off until every one is answered.
- **Unreadable lines:** listed with line numbers; the rest is saved only after a switch says to leave them out.
- **Totals to compare:** rows, money in and money out per destination and currency, before and after the save. These are the file's own amounts, not the app's spending policy.
- **Changed previews:** changing any choice marks the preview as old and turns Import off until it is updated. If transactions change during the review (HTTP 409 `import_preview_changed`, or new duplicates found at save time), the app makes a fresh preview and says so; only answers for unchanged pairs are kept.
- **Interrupted saves:** if the answer to a save is lost, the app asks the Worker (`GET /v1/imports/:id`) instead of saving again: saved (counts read back), still saving, or nothing saved. If the Worker cannot be asked, it says so and offers Check again, never a second import. This survives closing the app.
- **Save warnings:** shown with the result, with "the rows are saved; do not import this file again".
- **History and undo:** saved, undone and unreadable imports are listed; a saved one can be undone after a second press, from History or straight from the result.

### Defaults chosen

- A preview is made only when the button is pressed (each preview stores the file in the vault). The app discards the preview it replaces.
- "Leave out" for an account in the file needs no new preview; it is sent as `skipLines`.
- Accounts offered as destinations: every visible account except property, vehicle and crypto (so cash wallets are offered for Monefy).
- New account from a Monefy file keeps the backend's default: history only, balance zero, kept out of net worth.
- The "New account" form (name, type, currency, last four digits) appears only when the Worker answers the proposed route. The app asks once per backend with an empty body, which cannot create anything. Until then the screen says the Worker needs an update and offers existing accounts.
- A column layout saved from an earlier file of the same bank carries that file's count of skipped lines. The app re-reads the new file from its own first line (see problem 2 below).
- Per-row untick in the preview list is not built; rows can be left out by account, by duplicate answer, or as unreadable lines.

### Validation

- `npm run check` passed: typecheck, lint, format and **871 tests** (shared 118, connectors 345, backend 174, deployment/runtime 35, mobile 199, up from 163). As in Phase 1, ESLint needed `NODE_OPTIONS=--max-old-space-size=8192` in the cloud container. New mobile tests: `importFlow.test.ts` (15) and a rewritten `import.test.tsx` (24), all with invented data. Guards were removed in turn to confirm tests fail without them.
- Web, phone width (412 px) and desktop width (1280 px), exported build against a local Worker seeded with the invented sample data, real multipart uploads:
  - Monefy file with two accounts and ambiguous dates: confirmation required, one month selected (2 rows outside), one account mapped to an existing INR wallet and one made from the file, totals matched by hand (USD 3 rows in 125.50 out 28.50; INR 2 rows out 450.50), 5 saved, INR amounts unconverted, undo returned the transaction count to its start, import again added 5, a third run of the whole file showed 5 already there and 2 new.
  - Bank CSV with two lines above the header, debit and credit columns, day-first dates and one broken line: columns and date format set by hand, broken line listed and left out, 3 saved with correct signs and dates.
  - Second file of the same bank: saved layout reused without losing its first rows; a row with the same amount one day apart was shown as a possible duplicate and skipped.
  - QIF with no currency or account, OFX naming an unknown account (made with its last four digits), and a repeat OFX (nothing new).
  - Save answer lost and Worker unreachable: "Not sure this was saved"; after reopening, found saved and read back; one commit only.
  - Another import landing in the account during review: fresh preview with a note, new duplicate had to be answered, then saved.
- The Android JavaScript bundle builds (`expo export --platform android`). **Not run on an Android device or emulator** (none in the cloud session). PDF import was not exercised (it needs Workers AI on Cloudflare); its path through the screen is unchanged.

### What Codex needs to do (highest impact first)

1. **Manual account route.** Delivered by Codex in PR #16, with a different contract from the one first proposed here (a retry key and an explicit known-or-unknown balance; no mask, no name-based 409). The app now follows PR #16's contract; see the next entry.
2. **Saved CSV layouts skip the wrong lines.** `backend/src/imports/service.ts` `parseFile`: a mapping saved under a header signature is reused with its stored `skipRows`, although the signature was computed at the request's `skipRows`. A second statement from the same bank with no lines above its header loses its first two lines (one of them a transaction) with no warning. Reproduced on a local Worker. Fix: when reusing a saved mapping, set `skipRows` to the request's value. The app works around it by previewing again with the corrected mapping.
3. **One unreadable line hides the date format.** `packages/shared/src/import/csv.ts` `suggestCsvMapping` passes every date cell to `detectDateFormat`, which needs all of them to parse. A statement with one footer or broken line comes back as `needs_mapping` with `missing: ['date']`, and the person has to pick the format from fourteen choices. Fix: detect from the cells that parse (as the Monefy reader does) and report the others as line errors.
4. **Previews that are never saved pile up.** Every preview stores the file in R2 and a row in `imports`; discard only changes the status. Also a record stuck in `committing` (lease expired, no retry) can never be discarded. Suggested: delete the R2 object on discard, expire old previews, and allow discarding a stale `committing` record.
5. **Monefy coverage.** An account that holds two currencies is refused line by line, and transfer rows are refused. Both will matter for the real history. Needs verified examples, as already noted in the Codex log.
6. **Skipping a duplicate loses the file's notes and category.** A way to merge them into the kept transaction, on confirmation.
7. **Undo leaves accounts and categories the import made.** An operation to remove an import-made account that has no transactions left (also needed for Phase 5 account management).
8. **Contracts for Phase 3** before the mobile screens: per-account history dates, attaching a provider account to an existing one, replayable Sophtron completion, and SnapTrade Repair that fails on cancel.

Not Codex's, but outside what Claude may edit: `docs/setup.md` line 161 still describes the old three-step import.

### Remaining mobile work in this phase

- Android device run of the import journey (steps are in the PR).
- The real migration: one small month first, compare counts and totals per account and currency, undo, import again, then widen. Sankar runs this with a file of their own; nothing from it goes into the repo.
- Per-row untick in the preview, if wanted after the first real month.

## 2026-11-13 — PR #15 aligned with the manual-account contract from PR #16

Sankar merged Codex's PR #16 (`POST /v1/accounts/manual`) while PR #15 was open. Codex's log showed the account form in #15 sent a body the Worker refuses: no `idempotencyKey`, no `currentBalance`, a `mask` the route does not accept, and it told the user the balance starts at zero. Merged `main` at `3b2b187` into the branch and changed #15 to follow the contract in `codex-log.md` exactly. No backend files changed.

### What changed

- `packages/shared/src/api/index.ts`: `ManualAccountRequest` now has required `idempotencyKey` and `currentBalance` (an amount with `asOf`, or `null` for unknown), optional `subtype`, `openingBalance` and `includeInNetWorth`. Removed the proposed `mask`, `institutionName` and bare `balance`. `MANUAL_ACCOUNT_TYPES` is the backend's full list. New `ManualOpeningBalance`, `ManualCurrentBalance`, `ManualBalanceInfo`, `AccountWithManualBalance`; `ManualAccountResponse` is `{ account, replayed }`. The shapes match `backend/src/services/accounts.ts`.
- `apps/mobile/src/features/import/NewAccountForm.tsx` (rewritten): name, type, kind (NRE, NRO, Demat, 401(k) and so on, per type), currency, then a required answer to "Do you know the balance today?". Unknown is sent as `null`. Known asks for the amount and its date, with a switch for net worth. An optional opening balance asks for an amount and date. Amounts go out as integer minor units. Nothing is assumed to be zero, and nothing is taken from the rows of a file.
- `apps/mobile/src/features/import/pendingAccount.ts` (new): the whole original request, key and timestamps included, is stored before it is sent and kept until the outcome is known, tied to the backend it was sent to.
- `apps/mobile/src/features/import/useImportFlow.ts`: 201 and a replayed 200 both select the account. No answer or a server error keeps the stored request and offers "Try again", which sends it unchanged. 409 (`idempotency_conflict`, `account_missing`) is never re-sent and the key is never swapped by the app; the person is told to look in Accounts and can forget the request. A 400 or 401 clears it, because nothing was made. A stored request from an earlier session is offered again when the screen opens. The name-based `account_exists` handling is gone.
- `apps/mobile/src/features/import/DestinationCard.tsx`: "New account" is also offered for each account named in a Monefy or QIF file, with the name filled in and the currency fixed to the file's. While one creation is undecided, no other can be started.
- `apps/mobile/src/data/manualBalance.ts` (new), `features/accounts/AccountsScreen.tsx`, `AccountDetailScreen.tsx`: an account with `manualBalance.currentKnown === false` shows "Balance unknown" in the list and "Unknown" on its page, never 0, and adds nothing to its group total. A hand-entered balance shows the date it was true; an opening reading is shown as a line of text.
- `apps/mobile/src/design/components/Controls.tsx`: one line (`minWidth: 0` on the text input) so a field in a half-width column does not spill over its edge on the web.

### Defaults chosen

- The date entered for a known balance is sent as noon UTC of that day (`2026-11-01T12:00:00.000Z`), so it reads as the same calendar date in India and the US.
- The form offers nine types (savings, checking, credit card, loan, mortgage, brokerage, retirement, other, other debt). The Worker also accepts crypto, property and vehicle; those are not statement accounts.
- Kind is a fixed list per type, or none. No free-text kind.
- Net worth: on by default for a known balance, with a switch; never sent for an unknown one (the Worker defaults it to off and refuses on).
- For a liability the form asks for "amount owed" as a positive number, as the contract says.
- The route check still sends an empty body once per backend (400 means the route exists, 404 means it does not). It is safe now that the form matches.

### Validation

- `npm run check` passed: typecheck, lint, format and **928 tests** (shared 118, connectors 345, backend 222, deployment/runtime 35, mobile 208).
- Mobile tests rewritten for the contract: exact set of fields sent, unknown as `null`, minor units and dates for known and opening balances, the balance question required, lost answer then the identical request again, a stored request after reopening, another backend's request ignored, conflict never re-sent, a refused request dropped, a new account for one Monefy source. New tests for the unknown-balance display. Two guards were removed in turn to confirm tests fail without them.
- Web build against a local Worker running the merged backend (migration `0005` applied), invented data:
  - Savings, NRE, INR, balance unknown, opening ₹200 on 2025-01-01: accepted with 201; stored as unknown, out of net worth, opening reading kept and not a transaction; selected as the destination; a CSV imported into it; balance still unknown afterwards.
  - Known balance ₹450 dated 2026-11-01 with the answer dropped on purpose: "Not sure" shown; after reloading the page the stored request was offered and sent byte for byte the same; the Worker replayed it; exactly one account existed; balance and date as entered.
  - Accounts list shows "Balance unknown"; the account page shows "Unknown" with the opening reading, and the known account shows its date.
- Not run on an Android device or emulator.

### Remaining

- Items 2 to 8 of the previous entry's list for Codex are unchanged.
- Editing a hand-made account later (entering a balance for one created as unknown, renaming, removing) has no backend operation yet; it is Phase 5 work on both sides.
- Older accounts made by a Monefy import have no `manualBalance`, so they still show a balance of zero. Codex chose not to relabel them; a backend decision is needed if they should read as unknown too.

## 2026-11-13 — PR A: safer linking on the phone (mobile half of findings 10 and 11)

Started from `main` at `3804a7a` (PRs #14, #15 and #16 verified as merged on GitHub) on `claude/modest-babbage-iv591f`. Codex is not available, so this is only the phone's half of findings **10** (Sophtron) and **11** (SnapTrade). Changed: `apps/mobile/src/features/link/` and this log. No backend, connector, shared, workflow, root-config, dependency or lockfile changes. The backend halves are not assumed to exist.

### What changed

Sophtron (finding 10):

- `apps/mobile/src/features/link/sophtronPoll.ts` (new): the wait for a sign-in. `pollSophtron` sends one `GET /v1/link/sophtron/:linkId`, waits for its answer, pauses 3 seconds and only then sends the next. The old screen fired a request every 3 seconds whether or not the last one had answered, so two could reach the Worker together, and the one that lost the race got `done` with no connection.
  - A request that gets no answer or a Worker error (HTTP 5xx) is tried again. Three in a row stop the wait.
  - The wait stops after 60 requests or 5 minutes. Before, the spinner stayed up after the limit with nothing behind it.
  - A 404 (sign-in expired), 401 or a changed backend ends the attempt and goes back to the start with the Worker's message.
  - Leaving the screen stops it.
- `apps/mobile/src/features/link/SophtronFlow.tsx`: new steps.
  - **Stalled:** the message, **Check again** (asks about the same sign-in; no second sign-in at the bank) and **Start over**.
  - **`done` without connection IDs:** the app reloads the dataset (up to three times, 2 seconds apart) and looks. For a repair, the connection being repaired must show `healthy` or `syncing`. For a new login, exactly one Sophtron connection must be there that was not on screen when the sign-in started (the one with the picked bank's name if several are new). Found: the flow carries on to the sync step. Not found: **Not confirmed**, in plain words, with **Look again** and **Start over**. It says separately when the data could not be reloaded at all. Nothing is written in either case, so a repair that is not confirmed keeps its connection and its error.

SnapTrade and Zerodha (finding 11):

- `apps/mobile/src/features/link/BrowserFlow.tsx`: on the phone, `POST /v1/link/snaptrade/:linkId/complete` is sent only when the browser came back with `status=ok`. Before, it was sent after any closed window, and for a repair the Worker answers that with "repaired" without checking.
  - Repair, window closed or cancelled: "closed before the login finished, so nothing was changed. This connection still needs repair." No complete call, no Done button, only Open SnapTrade again.
  - New link, window closed: nothing is sent by itself. A button **I finished in SnapTrade** sends complete on your own tap. That is safe today: for a new link the Worker only saves a brokerage that is really new and otherwise answers `not_finished`.
  - Zerodha, window closed on the phone: the same message; no reload and no "linked".
  - Web: unchanged in shape (the page opens in a new tab and Done is your own tap), because the web build has no way to learn that the tab was closed.
- `apps/mobile/src/features/link/SyncStep.tsx`: for a repair the sync is now the proof. While it runs the screen says "Checking the login with a sync...", not "Repaired". "Repaired and synced" appears only after a sync with outcome `ok`. Anything else, including `skipped`, shows **The repair is not confirmed** with the Worker's reason. This covers the web's Done tap on a repair, where the Worker still marks the connection repaired unchecked. A new link keeps its wording.
- `apps/mobile/src/features/link/repair.ts`: the one-tap Zerodha repair said "Zerodha is connected again" whatever the sync answered. It now says that only for outcome `ok`.
- `apps/mobile/src/features/link/types.ts`: a small `sentence()` helper so a Worker message without a full stop reads properly before the app's own sentence.

### Defaults chosen

- The pause between an answer and the next status request stays 3 seconds; limits are 60 requests or 5 minutes, and three failed requests in a row.
- A new Sophtron connection is recognised by difference with what was on screen when the sign-in started. If the data on screen was not the selected backend's (sample data, first load not in yet), the app does not guess and reports not confirmed.
- A repair found as `healthy` or `syncing` after the reload counts as confirmed; the forced sync that follows is still the proof shown to the user.
- After a cancelled SnapTrade repair there is deliberately no "I finished" button on the phone, because the current Worker would accept it unchecked.
- "Repaired" wording changed for every connector's repair, not only SnapTrade, since the same sync step serves all of them.

### Validation

- `npm run check` passed: typecheck, lint, format and **955 tests** (shared 118, connectors 345, backend 222, deployment/runtime 35, mobile 235, up from 208). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192` in the cloud container, as before; no config change.
- New `apps/mobile/src/features/link/__tests__/linkSafety.test.tsx` (27 tests, invented data): one status request at a time with held answers; no requests after leaving; retry after a lost answer; stop after three failures and Check again on the same sign-in; stop at the limit; expired sign-in; `done` without IDs found after a reload, found by bank name among two, not found, data not reloadable, sample data on screen, repair still in error then confirmed, another new connection not mistaken for the repaired one; SnapTrade finished, cancelled and dismissed repair, closed new link then own tap, own tap with nothing new, error callback, Zerodha closed, web Done; the sync step for a repair with outcomes ok, needs_repair, error and skipped; the Zerodha one-tap repair.
- Each guard was removed in turn to confirm a test fails without it: old `BrowserFlow` (5 failures), old `SyncStep` (5), old `repair.ts` (1), overlapping status requests (2), repair accepted without a status check (2), new-connection guess with sample data on screen (1), no failure limit (1).
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `.dev.vars`, `ALLOW_SAMPLE_SEED=true`, `POST /v1/dev/seed`), at 412 px and 1280 px. The dataset and sync calls went to the real local Worker. The `/v1/link` routes that talk to Sophtron and SnapTrade were answered in the browser with invented data, because no provider may be called and the local Worker has no provider keys. 14 checks passed:
  - Sophtron repair with answers slower than the pause (4.5 s) and one lost answer: never more than one status request in flight, each sent about 3 s after the previous answer, 4 status requests and 1 start, then `done` without IDs led to a dataset reload and "Not confirmed"; no further requests afterwards. After the dataset showed the connection as syncing, Look again went on to the sync step, which said "Checking the login with a sync..." and ended as "The repair is not confirmed" because the local Worker has no Sophtron keys.
  - Sophtron new login: `done` without IDs and nothing new said so plainly; after a new connection appeared in the dataset, Look again carried on.
  - SnapTrade repair on the web: opening the page sent no complete; Done sent exactly one; the sync step never said "Repaired" and ended as "The repair is not confirmed".
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted afterwards; none is committed.
- **No Android device or emulator was used.** The phone-only path (the in-app browser closing or being cancelled) is covered by the Jest tests with a stand-in browser, not by a real Custom Tab.

### Still needed from Codex for findings 10 and 11

- **Sophtron:** store the result of the request that finishes a sign-in and return it again (connection IDs and `repaired`) on later status requests, and make a half-finished finalisation recoverable. Today `sophtronStatus` in `backend/src/api/link.ts` moves the session to `done` before the connection is made and later answers `done` with no IDs. The phone's reload-and-look is a fallback for that, not a replacement.
- **SnapTrade:** in the repair branch of `POST /v1/link/snaptrade/:linkId/complete`, check that the saved authorization is present and enabled before `markRepaired`, and answer with an error otherwise. Until then a Done tap on the web marks the connection repaired for the moment before the sync corrects it. A status the app could read for a browser session (returned or not) would also let the web build tell a finished login from a closed tab.

### Not possible until Codex is back (not built)

Entering a balance later for an account made as unknown; renaming or removing a hand-made account; cash deletion; category merging; export and backup; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; and items 2 to 8 under "What Codex needs to do" above.

### Next (in the order Sankar set, one PR at a time)

PR B import follow-up (leave out single rows; `docs/setup.md` section), PR C alerts and stored statements, PR D categories and rules, PR E Ask AI, PR F transaction editing controls.

## 2026-11-13: Blocks B and C (leave out single import rows, alerts, stored statements)

Started from `main` at `e6e824f` (PRs #14, #15, #16 and #17 verified as merged on GitHub) on `claude/vigilant-hopper-biu3nv`. Main moved to `03405d0` during the work (Codex's PR #18) and the branch was brought up to it before the first commit. One pull request with one commit per block. Codex is not available, so everything here uses routes that already exist in `backend/src/api/`. Changed: `apps/mobile/`, the one authorized section of `docs/setup.md`, and this log. No backend, connector, shared, workflow, root-config, dependency or lockfile changes. `packages/shared/src/api/index.ts` already had every type needed (`Alert`, `AlertsResponse`, `VaultListResponse`, `ImportRecord`, `ImportCommitRequest`), so it was not touched.

### Block B: import follow-up

What changed:

- `apps/mobile/src/features/import/importFlow.ts`: `Review` gains `leftOut`, the rows unticked one by one, kept by the file's line number together with the row as it read at that moment. `commitLines` sends them in `skipLines` (the Worker already accepts that), only for lines that are rows of the preview on screen. New `rowChoices` (which rows get a tick box), `duplicateAnswer` (an unticked row that is also a possible duplicate counts as "skip the file's row"), `carryLeftOut` (what happens to unticked rows after a new preview) and `markOf`. `planImport` reports `leftOutByHand` and `unreadableLeftOut`.
- `apps/mobile/src/features/import/useImportFlow.ts`: `leaveOut(line, out)` and `putRowsBack()`. A keep-or-skip answer replaces an earlier untick of the same row. Unticked rows are carried through every new preview, including the one made after the Worker reports that transactions changed.
- `apps/mobile/src/features/import/PreviewCard.tsx`: every row that is not settled elsewhere has a tick box (role checkbox, with the line number and description as its label). Unticked rows are greyed and badged "Left out". A line under the totals says how many rows you left out and offers "Put them back". The list shows 60 rows and then "Show 100 more", so every row of a long file can be reached; the note next to the button says the counts and totals are for the whole file.
- `apps/mobile/src/features/import/ReviewCards.tsx`: the duplicates card shows an unticked row as "Will be left out" and counts it as answered.
- `apps/mobile/src/features/import/ImportScreen.tsx`: passes the two new actions to the preview.
- `docs/setup.md`: the section "India NRE and NRO statements" was replaced with the text Sankar supplied ("Monefy history and India NRE and NRO statements"). Nothing else in that file changed.

How counts and totals stay right:

- The counts line, the totals per account and currency, the Import button's row count and the totals shown with the result all come from the same `planImport`, which leaves out exactly the lines `commitLines` sends. The preview now says "N left out (R rows, U unreadable lines)" when unreadable lines are among them, so the number matches the "left out" figure the Worker reports after the save.
- A line is never sent twice, and never as both kept and skipped. An untick outranks an older "keep" for the same line.
- Rows that are already stored, rows whose account is left out as a whole, and possible duplicates have no tick box: each is decided in one place only.

Defaults chosen:

- A CSV, OFX or QIF line number is the same line of the same file in every preview (checked in `packages/shared/src/import/{csv,ofx,qif}.ts` and `backend/src/imports/monefy.ts`), so an unticked row stays left out when the dates, the destination, the date order or the columns change. A row that falls outside narrower dates is remembered and is still left out when the dates are widened again.
- A PDF is read again by Workers AI for every preview and its rows are numbered in the order they come back (`packages/shared/src/import/statement.ts`). There a row stays left out only if the same row (date, amount, description, account) is still at that number. Otherwise it is put back in and the screen says how many, so nothing is left out by guesswork.
- Picking another file or "Start over" forgets the unticked rows.
- A row with no account can be unticked, which removes that reason not to save.
- "Put them back" restores every unticked row at once; one row is restored by ticking it.

### Block C: alerts and stored statements

Read first: `backend/src/api/app.ts` (the four routes), `backend/src/ai/jobs/alerts.ts` and `recurring.ts` (what makes an alert and what its `amount` means), `backend/src/imports/service.ts` (`listImports`, `loadRecord`) and migration `0001` (the `alerts` table).

Alerts (`GET /v1/alerts`, `POST /v1/alerts/:id/dismiss`):

- `apps/mobile/src/features/alerts/alertsApi.ts`, `alertsStore.ts`: the list is read from the Worker, kept in memory only, shared by Home and the Alerts screen, and dropped the moment the backend changes or the token is forgotten. Calls made at the same moment share one request.
- `apps/mobile/src/features/alerts/AlertsScreen.tsx` and route `apps/mobile/src/app/alerts/index.tsx`: kind ("Possible duplicate", "Unusual charge", "Price went up"; an unknown kind shows as "Alert"), the Worker's message, the amount through `Amount` (labelled "Charged", or "More than before" for a price rise, because that is what the Worker stores there), the day it was raised, the transaction's name, date and account when it is in the data on the device, "See the transaction" (only then), "See recurring" when the alert names a recurring item, and Dismiss. Pull to refresh and a reload button. When exactly 100 are listed it says these are the newest 100.
- Dismiss sends the request at once and removes the alert only after the Worker confirmed. If the Worker cannot be reached the alert stays and the reason is shown. A list that was asked for before a dismissal cannot bring the alert back.
- `apps/mobile/src/features/alerts/AlertsEntry.tsx`, added to `features/dashboard/DashboardScreen.tsx` in both layouts.

Stored statements (`GET /v1/vault`, `GET /v1/vault/:id/file`):

- `apps/mobile/src/features/vault/vaultApi.ts`, `vaultStore.ts`, `vaultFiles.ts`, `labels.ts`: `GET /v1/vault` sends one record per stored copy and every preview stores its own copy, so the app groups records with the same SHA-256 into one file and shows it by its most telling copy (a saved import before a save under way, before an undone one, before a failed one, before a preview).
- `apps/mobile/src/features/vault/VaultScreen.tsx` and route `src/app/vault/index.tsx`: one row per file with its kind, size, the day it was stored and what became of it (Imported, Import undone, Saving, Could not be read, Not imported). When the Worker's list is full (200 records) the screen says older files are kept but not listed.
- `apps/mobile/src/features/vault/VaultFileScreen.tsx` and route `src/app/vault/[id].tsx`: the facts, every import of that file with its counts, how often it was only previewed, and two ways to open it:
  - **Show the contents** (CSV, OFX, QIF): the text is fetched with the token and shown in the app, first 300 lines, with the full line count. Nothing is written to the device.
  - **Open in another app** (phone, `openStoredFile.ts`): the file is downloaded into the app's private cache with `File.downloadFileAsync` and handed to another app with `File.canPreview` / `File.preview`, both part of the `expo-file-system` version already installed (58.0.13). A PDF can only be opened this way. One copy stays in the cache until another file is opened or the list is opened again. If no app opens that kind of file, the screen says so and keeps no copy.
  - **Download the file** (web, `openStoredFile.web.ts`): fetched with the token and saved through the browser under its own name.
- `apps/mobile/src/features/import/ImportScreen.tsx` and `ImportHistory.tsx`: the two ways in from the History tab. `features/accounts/AccountsScreen.tsx`: the button on the Connectors tab.
- `apps/mobile/src/data/backend/client.ts`: one word, `export` on the existing `supersededError()`, so the file request (which returns bytes and cannot go through `api()`) reports a changed backend the same way.
- An answer or a download that arrives after the backend changed is thrown away and never shown or opened.

Where the screens are reached from (my choice):

- **Alerts:** a row on Home, in both layouts, whenever a backend is set. It reads "3 alerts", or "No alerts" when there are none, so the screen is always in the same place. It reloads when the app's data is loaded again.
- **Stored statements:** Accounts, Connectors tab, next to "Import a statement"; and Import a statement, History tab ("Stored statements" at the top, "See the file" on each import).

Other defaults:

- Dismiss is one tap with no confirmation and no undo, because the Worker has no route to bring an alert back. The screen says "A dismissed alert does not come back."
- No "check now" button. `POST /v1/ai/jobs/alerts` exists, but this block was list and dismiss only; the Worker runs that job once a day.
- Dates are shown as the Worker's UTC day, as History already does.
- Files never saved (previewed and cancelled) are listed too, as "Not imported", because they are in the vault.

### Validation

- Main moved to `03405d0` during the work (Codex's PR #18, recovery tooling under `backend/recovery/`; no route, shared or mobile change). The branch was brought up to it before committing, and the checks below were run again on top of it.
- `npm run check` passed: typecheck, lint, format and **1,033 tests** (shared 118, connectors 345, backend 222, deployment, runtime and recovery 46, mobile 302, up from 235). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192` in the cloud container, as before; no config change.
- New mobile tests, all with invented data: `importFlow.test.ts` +11 and `import.test.tsx` +7 (block B and the History links), `features/alerts/__tests__/alerts.test.tsx` (16), `features/vault/__tests__/vaultFiles.test.ts` (11), `vault.test.tsx` (17, with a stand-in for the phone's file system), `openStoredFile.web.test.ts` (3), and one each in the accounts and dashboard tests for the new ways in.
- Each guard was removed in turn to confirm a test fails without it.
  - Block B: unticked rows not sent (12 failures), an untick not counted as a duplicate answer (2), a tick box on a possible duplicate (3), PDF rows never put back (2), a keep answer not clearing the untick (1), unticked rows dropped on a new preview (3), unreadable lines missing from the left-out count (2).
  - Alerts: a list asked for earlier bringing a dismissed alert back (1), alerts kept after a backend change (2), a late failure shown on the new backend (1), a load attempted with no backend (1), the same alert dismissed twice (1), an alert removed before the Worker confirmed (2), the Home row shown with no backend (1), two callers not sharing one request (1), the row missing from the safe-to-spend layout (1).
  - Stored statements: the list kept after a backend change (2), a file answer accepted after a backend change (1), a download opened after a backend change (1), earlier copies not cleared before a new open (1), a copy kept when no app opens it (1), a copy kept after returning to the list (1), a failed download leaving a partial file (1), a PDF offered as text (2).
  - Not covered by a removal: the store's own check on a list answer after a backend change sits behind the same check in `api()`, so removing it alone fails nothing. The web build's `aria-checked` on the tick box cannot be seen by Jest (the phone renderer folds it into the native state); the browser checks cover it and failed before it was added.
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars`, `ALLOW_SAMPLE_SEED=true`, `POST /v1/dev/seed`), at 412 px and 1280 px, real multipart uploads and real Worker answers. **50 of 50 checks passed.**
  - Import: a nine-line invented bank CSV (seven readable rows, one of which looks like a stored transaction, and one row with an unreadable date) into the sample NRE account. Counts and the INR totals were compared with sums worked out by the script at every step: before any untick, after unticking two rows, after a new preview with narrower dates (one unticked row outside them), after widening again (both still unticked), and with the duplicate skipped and the unreadable line acknowledged ("4 to import · 4 left out (3 rows, 1 unreadable line)"). The save sent `skipLines` 4, 6, 8, 9. The Worker's record read 4 added and 4 skipped, the four saved rows were in the account and the four left out were not. The same file again offered exactly the rows left out (3 to import, 4 already there).
  - Stored statements: opened from History, facts and history shown, the text shown on screen (9 lines), the download compared byte for byte with the original, five stored copies shown as one file, an unknown id reported as not found, an unreachable Worker reported with nothing shown.
  - Alerts: three invented alerts put into the local database (no provider, no AI). Home showed "3 alerts"; the screen listed kind, message and amount; "See the transaction" opened it; an alert whose transaction is not loaded had no link; a dismissal that could not reach the Worker changed nothing; a real dismissal sent one POST and the alert was gone from the screen, from the Worker's list and after a page reload; Home followed. With no backend set, both screens asked for it, Home had no row and nothing was sent.
  - This run found one fault, fixed before committing: on the web the tick box did not say whether it was ticked to assistive technology.
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted afterwards; none is committed.
- **No Android device or emulator was used.** "Open in another app" on the phone is covered only by Jest with a stand-in file system; the real download, the hand-over to a PDF viewer and the cache clean-up have not run on a device. PDF import was not exercised (it needs Workers AI on Cloudflare), so the PDF rule for unticked rows is covered by tests only.

### For Codex (found while building; none of it blocks this PR)

- **Alerts:** there is no way to list dismissed alerts or to undo a dismissal, so a mistaken tap cannot be taken back. `POST /v1/alerts/:id/dismiss` answers `{ ok: true }` for an id that does not exist. The list stops at 100 with no total and no paging. An alert carries only ids, so when its transaction is not in the app's dataset there is nothing to show but the message.
- **Vault:** `GET /v1/vault` returns one record per stored copy (each preview stores another copy of the same file) and stops at 200 records, so a file can drop off the list after enough previews. A listing of distinct files, or paging, would fix that; it is the same root as item 4 below (previews pile up). There is no operation to delete a stored file.
- **PDF previews:** rows are numbered in the order Workers AI returns them, so a second preview of the same PDF may number them differently. Keeping the first reading for a re-preview of the same file (same SHA-256) would let per-row choices survive.
- Unchanged from the earlier entries: items 2 to 8 under "What Codex needs to do" (item 3, one unreadable date hiding the date format, showed again in this browser run: the file had to be given its date format by hand), and the backend halves of findings 10 and 11.

### Not possible until Codex is back (not built)

Entering a balance later for an account made as unknown; renaming or removing a hand-made account; cash deletion; category merging; export and backup in the app (Codex's PR #18 is an operator tool and says not to expose it as a phone button); the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file.

### Next (in the order Sankar set, one at a time)

D categories and rules, E Ask AI, F the transaction editing controls that `PATCH /v1/transactions/:id` supports and the app does not expose yet.

## 2026-11-13: Blocks D and E (categories and rules, Ask AI)

Started from `main` at `372d1fe` (PRs #18, #19 and #20 verified as merged on GitHub) on `claude/fervent-hypatia-vl2qsq`. One pull request with one commit per block; this log entry and the three authorized `AGENTS.md` lines are in the block E commit. Everything is built on routes that already exist in `backend/src/api/app.ts`; nothing of Codex's unmerged work is used. Changed: `apps/mobile/`, `packages/shared/src/api/index.ts` (additive types only), `AGENTS.md` (the three lines Sankar gave, word for word) and this log. No backend, connector, workflow, root-config, dependency or lockfile changes.

### Shared types added (`packages/shared/src/api/index.ts`)

For routes that exist and had no type, matching what the Worker sends: `CategoriesResponse` (GET /v1/categories), `CategoryResponse` (POST and PATCH /v1/categories), `CategoryPatchRequest` (the four keys PATCH takes), `RulesResponse` (GET /v1/rules), `RuleRunResponse` (POST /v1/rules/run). Existing `CreateCategoryRequest`, `RuleInput`, `RuleResponse`, `AiStatusResponse`, `AskRequest` and `AskResponse` are reused. Nothing renamed, removed or reshaped.

### Block D: categories and rules

Read first: the routes in `backend/src/api/app.ts` (schemas `conditionSchema`, `actionSchema`, `ruleSchema`, the category POST and PATCH schemas), `backend/src/services/rules.ts` (`runRules`), `packages/shared/src/policy/rules.ts` (`applyRules`, `conditionMatches`) and `backend/src/services/edits.ts` (how learned rules are written).

- `apps/mobile/src/data/backend/scopedStore.ts` (new, shared app folder, additive): a value read from the Worker, kept in memory only, dropped the moment the backend changes; writes change the screen only from the Worker's answer; a list asked for before a confirmed write cannot undo it on screen. Used by categories, rules and the AI status.
- `apps/mobile/src/features/categories/` (new) and route `src/app/categories/index.tsx`:
  - The list is `GET /v1/categories`, grouped by the groups in the app's data, every group shown (empty ones too), archived categories in their own section with "Bring back".
  - Tap a category: rename (`{ name }`, trimmed), "Leave out of budgets" (`{ excludeFromBudget }`), Archive (`{ archived: true }`). Up and down arrows send `{ order }` to each category whose value changes (two PATCHes for a move; values made strictly increasing so categories that share 999 still move). A failed PATCH stops the rest and reloads the list.
  - "Add a category": name, an existing group, colour (12 slots), icon (the 40 the app can draw), leave out of budgets. Kind is the group's kind. Order is after the last category of the group. Sent only while the data on screen is this backend's (the group ids come from it).
  - After a confirmed change the category is also put into the app's own data, so pickers and budgets see it at once; never into sample data.
- `apps/mobile/src/features/rules/` (new) and routes `src/app/rules/index.tsx`, `src/app/rules/[id].tsx`:
  - List (`GET /v1/rules`): name, "Off" and "Learned" badges, a one-line summary with names from the app's data, an on/off switch (PUT of the whole stored rule with `enabled` changed), "Add a rule", "Apply rules to stored transactions" (`POST /v1/rules/run`).
  - Form (`/rules/new`, `/rules/<id>`): name, on, priority, every or any condition, conditions and actions. Offered exactly what the schema allows: name or the bank's name with contains, is exactly, starts with, matches the pattern, and upper/lower case exactly; amount is exactly, over, under, between; account, category, currency as one (`equals`) or several (`in`); actions set the category, rename, set the kind (all five kinds), add a tag (existing tags only), mark as reviewed, leave out of reports and budgets. Limits 1 to 20 conditions, 1 to 10 actions, 200 characters.
  - Every save and run shows the Worker's count: "Saved "X". Rules changed N transactions." When N is above 0 the app's data is reloaded.
  - Delete asks once more and says that what the rule changed stays.

Where the screens are reached from (my choice): Settings, a new "Categories and rules" group above AI (`features/settings/sections/OrganizeSection.tsx`, one line in `SettingsScreen.tsx`).

Defaults chosen (block D):

- A name already used in the same group (archived ones included) is refused before sending, pointing to "Bring back" for an archived one. The Worker itself accepts duplicates.
- Icon and colour are chosen only when adding, because PATCH cannot change them. Default icon `tag`, default colour the first slot the group does not use.
- Reordering is one step up or down per tap. No drag.
- Rule amounts are typed with two decimals (USD and INR both have two) and compared by the Worker as the size of the amount, in the transaction's own currency. A negative amount is refused with that reason; a stored rule with a negative amount (the sample learned Venmo rule has one) shows as it is, and its form asks for the size before it can be saved again.
- A pattern that JavaScript cannot read is refused, since the Worker would treat it as never matching.
- An action type the rule already has is not offered again (the Worker would ignore the second), except add a tag with another tag.
- New rules use priority 100, as the Worker does. `?apply=false` on POST is not used: every save applies.
- Rule forms and adding a category are closed while the data on screen is not this backend's, because the ids would be the sample data's.
- Saving, adding and deleting ignore a second tap made before the first answer.

### Block E: Ask AI

Read first: `POST /v1/ai/ask`, `GET /v1/ai/status`, the error mapping in `app.ts` (409 `ai_disabled`, 503 `ai_unavailable`), `backend/src/ai/jobs/ask.ts` (what is sent to the AI) and `backend/src/ai/provider.ts`.

- `apps/mobile/src/features/ask/` (new) and route `src/app/ask/index.tsx`.
- Status card from `GET /v1/ai/status`: "AI is on, using Workers AI" or the other provider, a line when that provider has no key or binding on the Worker, "Today: N of 300 Workers AI calls used" (with: every AI job counts, the count starts again at midnight UTC; for another provider: the count does not cover it), and "Today's allowance is used up" at the limit. When AI is off: "AI is off", the Ask button is greyed and "Open Settings" is offered.
- Question field (3 to 500 characters, trimmed), three example questions, Ask. The answer shows under its question, newest first; Clear removes them.
- 409 `ai_disabled`: "AI is switched off on your Worker, so nothing was sent to any AI. To ask questions, turn on AI features in Settings, AI." The question stays in the field. 503 `ai_unavailable`: "The AI could not be reached, so there is no answer. The Worker said: ..." with the Worker's own reason (for example the daily allowance). Anything else: "No answer." and the plain error. The status is loaded again after every ask.
- The screen says what is sent: account names and balances and six months of totals by category, never single transactions (from `ask.ts`).
- Nothing is kept: questions and answers live only in the screen's state. No storage call, `autoComplete="off"` on the field, gone when the screen closes, cleared when the backend changes, and an answer for a backend that is no longer selected is dropped.
- Ways in (my choice): an "Ask AI" row on Home in both layouts (only with a backend set) and an "Ask AI" row at the top of Settings, AI.

Defaults chosen (block E): 90-second wait for an answer; one question at a time; Ask greyed only when the status says AI is off (if the status could not be loaded, asking is still allowed and a 409 is explained); the answer is selectable so it can be copied; nothing is offered to save a conversation (Sankar asked for that to wait).

### Validation

- `npm run check` passed: typecheck, lint, format and **1,139 tests** (shared 118, connectors 345, backend 250, deployment, runtime and recovery 46, mobile 380, up from 302). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192` in the cloud container; no config change.
- New mobile tests, all with invented data: `data/backend/__tests__/scopedStore.test.ts` (5), `features/categories/__tests__/categories.test.ts` (9) and `categoriesScreen.test.tsx` (12), `features/rules/__tests__/rules.test.ts` (12) and `rulesScreen.test.tsx` (16), `features/ask/__tests__/ask.test.ts` (7) and `askScreen.test.tsx` (14), `features/settings/sections/__tests__/organize.test.tsx` (3), and the Home test checks the Ask AI row in both layouts.
- Each new guard was removed once to confirm a test fails without it:
  - Block D (17): a list asked for before a write undoing it (1 failure), a write answered for an old backend applied (1), a move carrying on after a refused PATCH (1), a category written into sample data (1), adding allowed with sample data on screen (1), a duplicate name sent (2), tied orders not moving (1), a broken pattern sent (1), a negative amount sent (1), a rule saved with sample data on screen (1), a repeated action sent (1), the data reloaded when nothing changed (1), a taken action type offered (1), a rule written into sample data (1; this one had no test at first, the test was added), double taps on Save the rule (1), Add (1) and Delete (1).
  - Block E (11): answers kept after a backend change (1), a dropped answer reported as a failure (1), Ask enabled while AI is off (1), a short question sent (1), 409 not explained (2), 503 not explained (2), the status not reloaded after asking (2), a double tap sending twice (1), the provider note for other providers (1), the Home row in the safe-to-spend layout (1), the Home row without a backend (2).
  - Not covered by a removal: the check inside Ask that AI is off sits behind the greyed button, so removing it alone fails nothing. A first version of "one question at a time" read a value from the last render and would not have stopped a fast double tap; it was replaced by one set at the moment of the tap, with a test.
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars`, `ALLOW_SAMPLE_SEED=true`, `POST /v1/dev/seed`, fresh database for each run), at 412 px and 1280 px. Every result was read back from the Worker with its own API. **98 of 98 checks passed** (block D 30 at each width, block E 19 at each width).
  - Categories: rename stored trimmed with a body of `name` only; a duplicate name refused and not sent; left out of budgets; archived and brought back; Groceries moved down and the Worker's order read Restaurants, Groceries, Coffee, as on screen; "Bakery" added to Food with icon coffee, colour c7, kind expense, order 12.
  - Rules: "Apply rules" in the app said "Rules changed 2 transactions." and an API run straight after changed 0; Payroll turned off and on with the whole rule in the PUT; a rule "Pho Corner" to Coffee: a broken pattern was refused with nothing sent, then the save said "Rules changed 12 transactions.", the number of Pho Corner rows the script worked out beforehand, and all 12 were Coffee on the Worker; the rule was edited (any condition, amount 5 to 19.99, tag Tax) and stored exactly; deleted after the second tap, and its changes stayed.
  - Ask AI: status "AI is on, using Workers AI, Today: 0 of 300"; a 2-character question refused and not sent; a real question went to the local Worker, which answered 503 `ai_unavailable` ("Binding AI needs to be run remotely"), shown in plain words, and the count went to 1; AI switched off on the Worker with the screen still saying on: Ask gave the 409 text, the status reloaded to "AI is off", Ask was greyed and sent nothing, and the 409 did not count; switched on again; localStorage and sessionStorage held nothing of the question or answer and there were no IndexedDB databases; after leaving and reopening the screen nothing was shown; the Settings and Home rows were there.
- **Only refusals were tested against the Worker for Ask AI.** The local Worker cannot run Workers AI, so every real `POST /v1/ai/ask` ended in 503. The one answer shown in the browser was played by the browser itself (an invented answer in place of the Worker's), to check how an answer is laid out and that it is not stored. A real answer from Workers AI, its wording, how long it takes and the 90-second wait have not been seen. The 409 path was tested for real.
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted afterwards; none is committed.
- **No Android device or emulator was used.**

### For Codex (found while building; none of it blocks this PR)

- **Categories:** no delete, no merge, no group editing (add, rename, reorder groups), and PATCH cannot change icon, colour, group or kind. There is no call that reorders several categories at once, so a move is two PATCHes and a failure between them leaves one moved. The Worker accepts a second category with the same name in a group and does not trim names. POST takes any string as `icon`.
- **Rules:** a save (POST or PUT, including turning a rule off) runs every enabled rule over every stored transaction, and `applied` counts the changes of all rules, not of the one saved. A count of what a rule would change before saving (a dry run) would help: in the browser test one edit changed 101 transactions. Turning a rule off or deleting it does not undo what it changed. `DELETE /v1/rules/:id` answers 204 for an id that does not exist. The schema accepts `equals` with a list and `in` with a single value (the first never matches), a negative amount (the matcher compares sizes, so `gt -5000` matches everything; the sample learned Venmo rule has this), and a pattern that cannot be read (never matches). A learned rule is written again by the next category correction for its merchant, so an edit made in the app is replaced; the form says so.
- **Tags:** the "add a tag" action can only use tags that already exist; there is no route to make one.
- **AI:** a Workers AI call that fails still counts toward the daily limit (the count goes up before the call; seen locally, 0 to 1 after a 503). A failed Anthropic request (an SDK error) and a network failure to OpenAI or a compatible service are not turned into `ai_unavailable`, so the app can only say "Something went wrong on the server" (read in `provider.ts`, not run, since no keys may be used). There is no way to ask a follow-up with the earlier question as context.
- Unchanged from earlier entries: items 2 to 8 under "What Codex needs to do", the backend halves of findings 10 and 11, and the alert, vault and PDF items of the previous entry.

### Not possible until Codex's routes exist (not built)

Entering a balance later for an account made as unknown; renaming or removing a hand-made account; cash deletion; category merging; export and backup in the app; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file.

### Next (in the order Sankar set, one chat each)

F: the transaction editing controls that `PATCH /v1/transactions/:id` supports and the app does not expose (name, date, amount, notes, kind, tags, exclude), plus making a cash account (`POST /v1/accounts/cash`), refreshing rates now (`POST /v1/fx/refresh`) and rejecting a suggested transfer (`POST /v1/transfer-links/:id/reject`). G: screens for the account editing routes, once Codex's contract for them is merged.

## 2026-11-14: Block F (transaction editing, cash accounts, rates now, suggested transfers)

Started from `main` at `f095391` (PRs #21 and #22 merged; #22 is Codex's bounded nightly work, whose log says no route or contract changed) on `claude/fervent-hypatia-vl2qsq`, restarted from main after #21 merged. One pull request, one commit. Everything uses routes already on main: `PATCH /v1/transactions/:id`, `POST /v1/accounts/cash`, `GET /v1/fx/latest`, `POST /v1/fx/refresh`, `POST /v1/transfer-links/:id/confirm` and `/reject`. Changed: `apps/mobile/`, `packages/shared/src/api/index.ts` (two additive types) and this log. No backend, connector, workflow, root-config, dependency or lockfile changes.

### Shared types added

`TransactionResponse` (`{ transaction }`, the answer of PATCH, review and category) and `FxRefreshResponse` (`{ openExchangeRates, frankfurter }`, the counts POST /v1/fx/refresh sends). Nothing renamed, removed or reshaped.

### What changed

Editing a transaction (`PATCH /v1/transactions/:id`):

- `apps/mobile/src/features/transactions/edit.ts` (new): the form and its checks. One save sends only the fields that changed, because the Worker marks every field it receives as edited by hand and nothing changes it again.
- `EditTransactionSheet.tsx` (new), opened by a new "Edit" button on the transaction's detail sheet: name, date, amount (money out or in, in the transaction's own currency), kind (the five kinds), tags (existing tags only), "Leave out of reports and budgets", notes.
- What the Worker refuses is not offered: no amount on a linked transfer or a part of a split, no kind on a linked transfer, and on a split whole only name and notes.
- `actions.ts`: `editTransaction` changes the screen at once and sends the PATCH through the existing `persist`, so a refused save is undone and the banner says why. The detail sheet now also shows the kind (when not regular), the tags and a "Left out of reports" badge.

Suggested transfers (`POST /v1/transfer-links/:id/confirm` and `/reject`):

- Found while reading the matcher: the Worker stores a suggested pair without setting `transfer_link_id` on either transaction (`backend/src/services/matcher.ts`), but the app looked for suggestions only through that field. So suggestions from the Worker were never shown, and the old "Not a transfer" button sent `POST /v1/transactions/:id/unlink`, which answers 400 "This transaction is not linked." for them (checked on the local Worker).
- `transfers.ts`: `suggestionsFor` and `openSuggestions` find suggested pairs by their two ids. `applyRejectSuggestion` marks only that pair rejected. `applyConfirmTransfer` now does what the Worker does: points both sides at the pair and drops the other suggestions involving either side.
- `TransferSection.tsx`: every suggested pair is shown with the other side's account, name, date and amount, and its own "Confirm" and "Not this one" ("Not a transfer" when there is one). Turning down uses the reject route.
- `PossibleTransfersScreen.tsx` (new) and route `src/app/transactions/transfers.tsx`: all open suggestions grouped by the payment out. Reached from a "Possible transfers · N" chip on Transactions, shown only when there are some.

Cash accounts (`POST /v1/accounts/cash`):

- `features/accounts/cashAccount.ts`, `actions.ts`, `CashAccountSheet.tsx` (new), opened by "Add a cash account" on Accounts, Connectors tab: name, currency (USD, INR, then any other in use), cash on hand now, and "Use for quick cash entries in X". Made on the Worker first, then put into the app's data (never into sample data) and the data reloaded.

Exchange rates (`GET /v1/fx/latest`, `POST /v1/fx/refresh`):

- `features/currency/fxApi.ts` and `features/settings/sections/ExchangeRatesSection.tsx` (new, one line in `SettingsScreen.tsx`, below Display): the USD to INR rate the Worker has, when and by whom it was published, and "Refresh rates now", which says in plain words what each source gave, then reloads the rate (and the app's data when something came back).

### Defaults chosen

- Dates: a real calendar day, not after today. Amounts: not zero, at most the currency's decimals, typed without a sign with "Money out" or "Money in".
- Notes cleared to empty are sent as `null`. Tags are compared as a set; a tag the device does not know stays on the transaction.
- The edit form always opens from the transaction as it is now; "Cancel" keeps nothing.
- The edit sheet says that editing an amount does not change the account balance (the route does not).
- Suggestions are listed best match first. A pair whose other side is not in the app's data is not shown, since it could not be judged.
- Cash account: the cash on hand is required (0 is accepted, below 0 is not), the name must not be one an account already has, and "quick cash entries" is offered only when that currency has no such account yet, because the Worker does not take the mark off the other one. A second tap before the answer is ignored. When the answer is lost the form says the account may exist and asks to check Accounts before trying again; it never sends again by itself.
- Rates: the pair shown is USD to INR. No button when no backend is set.

### Validation

- `npm run check` passed: typecheck, lint, format and **1,200 tests** (shared 118, connectors 345, backend 271, deployment, runtime and recovery 46, mobile 420, up from 380). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192` in the cloud container; no config change.
- 40 new mobile tests, all with invented data: `transactions/__tests__/edit.test.ts` (11), `editSheet.test.tsx` (6), `suggestions.test.tsx` (7, suggestions in the Worker's shape, without the pointer), `accounts/__tests__/cashAccount.test.tsx` (9), `settings/sections/__tests__/exchangeRates.test.tsx` (6), and one in `accounts.test.tsx` for the new button. A small helper (`transactions/__tests__/live.ts`) loads invented data from a stand-in Worker so saves really go out.
- Each of 27 new guards was removed once to confirm a test fails without it: only changed fields sent (7 failures), real date (2), not after today (1), not zero (1), sign from money out or in (7), amount lock (1), kind lock (1), split whole (1), tags as a set (1), unknown tags kept (1), fields marked as edited (1), form reset on open (1), suggestions found by ids (2), the reject route (2), confirm drops other suggestions (1), confirm points both sides (2), reject marks only that pair (3), suggestions with a side not on the device left out (1), cash default only when none (1), cash double tap (1), cash form waits for this backend's data (1), lost-answer wording (1), cash account never into sample data (1), negative cash refused (1), duplicate cash name refused (1), app data reloaded only when rates came back (1), rate reloaded after a refresh (1). Three of these had no test at first (kind lock, a side not on the device, sample data); the tests were added.
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars`, `ALLOW_SAMPLE_SEED=true`, `POST /v1/dev/seed`, a fresh database per run), at 412 px and 1280 px. Every result was read back from the Worker's own API. **46 of 46 checks passed (23 at each width).** The ambiguous pair was made with the Worker's own PATCH route (two arrivals of the same amount on the same day in two accounts) and `POST /v1/transfer-links/run`, which reported 2 suggestions.
  - Editing: an impossible date refused with nothing sent; one PATCH carrying exactly name, notes, amount, excluded and tags; all stored, each listed in `userEditedFields`; a rule made afterwards to rename that transaction left the edited name alone; a date change stored; a linked transfer offered no amount.
  - Suggestions: "Possible transfers · 1" on Transactions; both pairs on the payment's detail; "Not this one" sent only `POST /v1/transfer-links/<id>/reject` (no unlink), and the Worker held that pair rejected and the other still suggested; "Confirm" on the list confirmed it on the Worker with both sides pointing at it; the list then read "Nothing to check"; running the matcher again suggested nothing.
  - Cash account: INR already had a quick-entry account, so the switch was not offered; a double tap sent one POST with `{ name, currency: 'INR', balance: 250000, isDefault: false }`; exactly one cash account on the Worker; listed on the Accounts tab.
  - Rates: Settings showed the Worker's own USD to INR rate. The refresh answer was played by the browser (`{ openExchangeRates: 0, frankfurter: 30 }`), so no public rate source was called; the result text and the reload of the rate were checked. **The real `POST /v1/fx/refresh` was not called.**
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted afterwards; none is committed.
- **No Android device or emulator was used.**

### For Codex (found while building; none of it blocks this PR)

- **Transactions:** `PATCH /v1/transactions/:id` checks the date only by its shape (it takes 2026-02-30 and any future date) and does not check that tag ids exist. It lets the kind change on a linked transfer and on a split whole, and "excluded" on a split whole. Editing the amount of a cash transaction does not move the cash account's balance, though `POST /v1/cash` does.
- **Transfers:** confirming a suggestion (`activate` in `links.ts`) sets the link but leaves the transactions' `kind` as it was (read in the code, not run). The app sets the kind on screen when confirming, and a reload brings back the Worker's. There is no read that returns a transaction's suggestions; the app works them out from the dataset's links.
- **Cash accounts:** `POST /v1/accounts/cash` has no retry key, so a lost answer can lead to a second account. `isDefault: true` does not take the mark off another cash account in the same currency, after which `defaultCashAccount` picks either. The route accepts a negative balance, an untrimmed name and a name already in use.
- **Rates:** `POST /v1/fx/refresh` turns every failure into 0, so "no key" and "not reachable" look the same, and the counts include rates that were only written again.
- Unchanged from earlier entries: the items listed under blocks D and E and before.

### Not possible until Codex's routes exist (not built)

Block G (screens for the account editing routes) waits for Codex's contract to be merged. Also still waiting: entering a balance later for an account made as unknown; renaming or removing a hand-made account; cash deletion; category merging; export and backup in the app; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file.

## 2026-11-14: Blocks G and H (account editing and removal, cash entry deletion, receipts to attach)

Started from `main` at `361327b` on `claude/keen-keller-u1th1y`, after checking on GitHub that PR #23 (F) and PR #24 (Codex's account editing and deletion routes) are merged. One pull request, one commit per block; this log entry is in the block H commit. Everything is built on routes in `backend/src/api/app.ts` on main and follows the "API contract for Claude" in Codex's entry "Item 2: unconnected account editing and removal (Claude G)". Changed: `apps/mobile/`, `packages/shared/src/api/index.ts` (additive types only) and this log. No backend, connector, workflow, root-config, dependency or lockfile changes.

### Shared types added (`packages/shared/src/api/index.ts`)

From the #24 contract, word for word in shape: `AccountDetailResponse` (GET and PATCH /v1/accounts/:id), `AccountPatchRequest`, `AccountDeletionBlocker`, `AccountDeletionCounts`, `DefaultCashAfterDeletion`, `AccountDeletionPreview`, `AccountDeleteRequest`, `AccountDeleteResponse`, `CashTransactionDeleteResponse`. For an existing route the app now uses: `ReceiptAttachResponse` (`{ receipt }`, POST /v1/receipts/:id/attach). The existing `AccountWithManualBalance`, `ManualCurrentBalance`, `ReceiptAttachRequest` and `TransactionResponse` are reused. Nothing renamed, removed or reshaped.

### Block G: account editing, removal and cash entry deletion

Account page (`features/accounts/AccountDetailScreen.tsx`):

- An account with a `connectionId` or an `externalId` shows why it is read-only, in plain words ("This account comes from your X connection, which keeps its name, kind and balance up to date..."), and offers nothing.
- Any other account gets "Edit" and "Remove", once the Worker's data is on screen. With sample data on screen it says to load the data (or set up the backend) first.

Editing (`accountEdit.ts`, `AccountEditSheet.tsx`, `actions.ts`):

- The form is filled from `GET /v1/accounts/:id`, not from the phone's copy, and keeps that answer's `version`.
- Name, kind, the balance now ("I know it" with an amount and the day it was true, or "Unknown") and "Count in net worth".
- PATCH sends `expectedVersion` plus only what changed. The Worker's answer replaces the phone's copy of the account, then the data is loaded again.
- Whenever the balance changes (amount, date, or known/unknown), the sheet says "You are changing the balance. Choose whether this balance counts in net worth." and the choice shown is always sent as `includeInNetWorth`, so the Worker never keeps an old switch by itself. Unknown turns the switch off and greys it.
- 409 `account_changed`: the account is read again. If the Worker already has the edit, it shows as saved. Otherwise the form shows the Worker's values with "This account was changed somewhere else after you opened it, so nothing was saved... Make your change again and tap Save." Nothing is resent.
- Timeout, network failure or 5xx: the account is read again before anything else, with the same two outcomes ("Your Worker's answer was lost, but it has your change." or "...it does not have your change, so nothing was saved"). If that read fails too, the sheet shows only "Check again"; Save is gone until a read works.
- 409 `account_connected` reads the account again and shows it read-only. 404 says the account is no longer on the Worker and reloads the data. Other refusals (`account_kind_conflict`, `invalid_body`) show the Worker's message.

Removing (`accountRemoval.ts`, `RemoveAccountSheet.tsx`):

- Opening "Remove" reads `GET /v1/accounts/:id/deletion-preview` and shows the Worker's account with its balance ("Unknown" for an unknown one).
- Blocked: "This account can't be removed yet." with every blocker, its count and what to do first. `account_not_empty` gives the number of transactions and says to undo the import or delete cash entries one at a time. `account_in_use` lists holdings, investment activities, recurring items, goals and rules by count and says switched-off rules and cancelled recurring items count. `import_in_progress` says to wait. `account_delete_too_large` gives the total against the 2,000 limit. `account_connected` says it can't be done here. Only "Check again" is offered.
- Allowed: what goes (the account, N saved balance readings, a hand-entered balance), what is detached (imports keep the file and history; saved layouts), and that categories, rules, statements and import history stay. A nonzero balance gets its own line. For cash, which wallet takes quick entries: "Quick cash entries in EUR go to this account now. After removal they go to "Euro B"." or that the next quick entry makes "Cash (EUR)".
- "Remove "name"" sends `DELETE` with the token of the preview on screen and nothing else. 409 `account_changed` or `account_delete_refused`: the new preview is shown with a notice and must be confirmed again; its token is never used by itself. A lost answer: `GET /v1/accounts/:id`; 404 means removed, otherwise the new preview is shown; if that read fails, only "Check again".
- After removal the account page says "Account removed" with where quick cash entries now go. The account and its balance readings leave the phone's data, the next wallet is marked as the default, and the data is loaded again.

Deleting a hand-entered cash entry (`transactions/cashDelete.ts`, `CashDeleteSection.tsx`, `actions.ts`, `TransactionDetailSheet.tsx`):

- Offered on a transaction's detail only when the contract allows: a cash account with no connection or provider id, `source: 'manual'`, no provider ids, no import id or fingerprint, not split, no transfer pointer and no link that is not rejected. That leaves out automatic ATM deposits (they carry `atm:` ids). A hand entry that is split or in a transfer (a suggested one counts) says what to undo first. Nothing is shown for other transactions or for sample data.
- Asks once, then waits for the Worker (nothing changes on screen first). The detail then reads, for example, "Deleted. The cash balance went back up by ₹1,240.00, to ₹4,690.00." from `reversedBalanceAmount` and the Worker's account. Zero says a balance was entered by hand after the entry; an unknown balance says it stays unknown.
- If the entry had a receipt: "Its receipt is kept and now waits to be attached to another transaction." with a "Receipts to attach" button (block H). The phone's copy of the receipt becomes `needs_review` with no transaction, as on the Worker.
- `cash_delete_refused`, `cash_balance_unknown` ("...Enter the cash account's balance first (Accounts, the cash account, Edit; known or unknown), then delete again."), `cash_balance_overflow` and `account_changed` are each said in plain words, with "Nothing was deleted". A lost answer: `GET /v1/transactions/:id`; 404 means deleted, otherwise "it was not deleted"; if that read fails, only "Check again".

Fixes found while building:

- `/transactions/<id>` swapped to "Transaction not found" the moment the entry was deleted, hiding the result. The route now keeps the last transaction it showed (`TransactionRoute.tsx`).
- A quick cash entry on a wallet whose balance is unknown no longer moves the 0 placeholder on the phone (`cash.ts`); the Worker keeps it unknown.
- The phone picks the quick-entry wallet as the Worker does: default first, else the oldest, then the lowest id, among cash accounts with no connection (`pickCashAccount`).
- The design system's `Switch` now also sets `aria-checked` and `aria-disabled`. The web build ignored `accessibilityState`, so its on/off state was invisible to screen readers in the browser.

### Block H: receipts that have no transaction

- `features/transactions/receiptInbox.ts`, `ReceiptsToAttachScreen.tsx`, route `src/app/transactions/receipts.tsx`.
- Where it is reached from (my choice): a "Receipts to attach · N" chip on Transactions, next to "Possible transfers", shown only when N is above 0 and the Worker's data is on screen; and the button after a cash entry with a receipt is deleted.
- The list comes from the dataset: receipts with no transaction or with status `needs_review`, newest first, leaving out photos still uploading from this phone (`pending-upload/` keys). Each row gives the shop, date, total and why it is waiting ("Has no transaction. Its old one was deleted, or the match was not clear." or "Attached, but your Worker was not sure...").
- Opening one shows its photo. The copy on this phone is used when there is one. Otherwise `GET /v1/receipts/:id/image` is read with the token, with `cache: 'no-store'`, into a `data:` URI held only in the view's state (`fetchImageData` in `data/backend/client.ts`, `ReceiptImage.tsx`). Nothing is written to the phone; the string goes when the view closes. A failure says so, with "Try again". It is not fetched while sample data is on screen. The same viewer now works from a transaction's receipt thumbnail when the photo is not on the phone.
- "Which purchase is it for?": money out, without another receipt, not split, not a linked transfer. The transaction an unsure match points at comes first, then the same amount in the same currency, then the fewest days apart. A search box narrows by name; 25 are shown.
- Picking one asks "Attach this receipt to "X" on <date>?", then sends `POST /v1/receipts/:id/attach` once and waits. The Worker's receipt goes into the phone's data and the transaction points at it. 409 `account_changed`: "That transaction was deleted while the receipt was being attached, so nothing was attached..." and the data is loaded again. 404 likewise. A lost answer: the data is loaded again and the receipt checked; it is either shown as attached or "was not attached. Pick the transaction again". Nothing is resent by itself.
- No "run now" buttons for AI jobs or the transfer matcher were added.

### Defaults chosen

- Balance dates are sent as noon UTC of the day typed, as the import form does, so the day reads the same in India and the US. Not after today, not before the opening balance date.
- A negative balance is allowed for every kind except cash (overdrawn, or a credit on a debt). Changing kind does not flip signs; the form says so.
- Unknown to known turns "Count in net worth" on, as making an account with a balance does; the sentence above the switch asks for the choice.
- The kind is locked for cash and for an account with holdings or investment activity on the phone (the Worker would refuse). All other kinds are offered, including crypto, property and vehicle.
- Edit and Remove are offered only with the Worker's data on screen. Provider accounts get no Remove (the preview would only say `account_connected`).
- Removal, cash deletion and attaching wait for the Worker; nothing changes on screen first. A second tap before the answer is ignored.
- Receipts list: newest first by when the Worker stored them.

### Validation

- `npm run check` passed: typecheck, lint, format and **1,301 tests** (shared 118, connectors 345, backend 313, deployment, runtime and recovery 46, mobile 479, up from 420). The block G commit on its own also passed typecheck, lint, format and the 465 mobile tests it has. ESLint needed `NODE_OPTIONS=--max-old-space-size=8192` in the cloud container; no config change.
- New mobile tests, all with invented data: `accounts/__tests__/accountEdit.test.ts` (13, form, checks and preview wording), `accountEditSheet.test.tsx` (9), `removeAccount.test.tsx` (8), `accountPage.test.tsx` (3), `transactions/__tests__/cashDelete.test.tsx` (12), `receiptInbox.test.ts` (6) and `receiptsToAttach.test.tsx` (8). The stand-in Worker in `data/backend/__tests__/helpers.ts` now records the fetch cache mode.
- Each new guard was removed once (a script swapped the line, ran the test file and put it back). All 65 made a test fail: block G 50 (including the route keeping the deletion result), block H 15. One had no test at first (a hand entry on a non-cash account); a test was added. The route fix came from the browser run and got its own test, which fails without it. The Switch's `aria-*` state cannot be seen in Jest (the native renderer folds it into `accessibilityState`); it is checked only in the browser run below.
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars`, `ALLOW_SAMPLE_SEED=true`, migrations 0001 to 0008, `POST /v1/dev/seed`, a fresh database for each run), at 412 px and 1280 px. Every result was read back from the Worker's own API. **39 of 39 checks passed at each width** (78 of 78), on the final build.
  - G: a connected account read-only with no Edit; rename sent as `{ expectedVersion, name: 'NRE Joint' }` and stored; set to unknown sent `{ currentBalance: null, includeInNetWorth: false }`, stored, shown as "Unknown" on the page and "Balance unknown" on Accounts; back to known with the switch offered on, sent with noon UTC of today and stored; a rename made through the API while the form was open gave the 409 notice with the Worker's name in the form, no second PATCH, then a deliberate save stored; a PATCH that reached the Worker but whose answer the browser dropped was shown as saved after one GET; a PATCH that never left showed the Worker's values and asked again; NRE's blocked preview showed both blockers and 7 transactions with no Remove button; an empty hand-made account (unknown balance) removed with one DELETE carrying the preview's token, 404 afterwards; a 409 on DELETE after a rename through the API showed the new name and removed only after a second tap; a default EUR wallet's preview named "Euro B", and after removal the Worker held Euro B as the default; deleting "Kirana store" said "went back up by ₹1,240.00, to ₹4,690.00" and the Worker's balance rose by exactly 124,000; a receipt uploaded and attached to "Pharmacy" was left `needs_review` with no transaction after deleting it, with the button shown; an entry whose amount was edited through the API got the `cash_balance_unknown` text and still existed; a linked ATM deposit offered no Delete.
  - H: the chip read "Receipts to attach · 2", the Worker's count; the list had exactly those 2; the uploaded photo was read from `GET /v1/receipts/:id/image` and drawn; attaching to the first candidate stored the match on the Worker both ways; afterwards localStorage, sessionStorage, Cache Storage and IndexedDB held nothing of the photo and no image was left on the page.
- **One answer was played by the browser:** the 409 `account_changed` from `POST /v1/receipts/:id/attach` (it needs a deletion inside the Worker's write). The message and the reload were checked; the Worker's receipt stayed unattached. Lost answers were made by the browser dropping the Worker's real answer.
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted afterwards; none is committed.
- **No Android device or emulator was used.**

### For Codex (found while building; none of it blocks this PR)

- **Receipt attach:** `attachReceipt` sets the target transaction's `receipt_id` even when it already has another receipt; that other receipt keeps `matchedTransactionId` pointing at it (read in `receipts/service.ts`, not run). The app does not offer such transactions. A 409 with a reason, or moving the old receipt to `needs_review`, would close it.
- **Receipt image:** `GET /v1/receipts/:id/image` answers `cache-control: private, max-age=3600`, so a browser may keep the photo for an hour. The app asks for `no-store`; `no-store` from the Worker would make it certain for every client.
- **Removal dead ends:** a recurring item (even cancelled), a goal or a holding blocks removal, and no route deletes them or moves them to another account (only `PATCH /v1/recurring/:id` with status exists). An account that ever had one cannot be removed.
- **Account PATCH:** a `currentBalance.asOf` in the future is accepted (only its format is checked; read in the code, not run). There is no way to change the opening balance, the subtype or which cash wallet is the default.
- **Cash deletion:** `cash_balance_unknown` asks for a new balance before an old edited entry can be deleted; that is a reset of the whole wallet's baseline for one entry. Unchanged from F: editing a cash amount does not move the balance.
- Unchanged from earlier entries: the items listed under blocks D, E and F and before.

### Not possible until Codex's routes exist (not built)

Category merging; export and backup in the app; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file.

### How to test on the phone

Editing an account:

1. Accounts, tap an account you made by hand (not one from a bank connection), tap Edit.
2. Change the name, tap Save. "Saved." appears; close the sheet and the new name shows.
3. Edit again, tap "Unknown", tap Save. The page shows the balance as Unknown.
4. Edit again, tap "I know it", type today's balance, leave "Count in net worth" on, tap Save.
5. Open an account from a bank connection: it should say why it can't be edited, with no buttons.

Removing an account:

1. Open a hand-made account that has transactions and tap Remove. It should say it can't be removed yet and why.
2. Open an empty one (or make one in Import), tap Remove, read the list, tap Remove "name". The page says "Account removed".

Deleting a cash entry:

1. Add a quick cash expense, open it from Transactions, tap "Delete this cash entry", then Delete.
2. It should say how far the cash balance moved. Check the wallet's balance on Accounts.

Receipts to attach:

1. If Transactions shows "Receipts to attach · N", tap it.
2. Tap a receipt. Its photo loads (from your Worker if it is not on the phone).
3. Tap the purchase it belongs to, then Attach. Open that purchase: the receipt is on it.

## 2026-11-14: Blocks I, J and K (connect an assistant, matches after a receipt upload, unknown balances)

Started from `main` at `b2ab93c`. When this chat began, PR #25 (G and H) was still open with its apk build running; I checked GitHub again until it merged, then moved the branch onto `main`. One branch, one pull request, one commit per block. Every screen uses routes already in `backend/src/api/app.ts`: `POST /v1/mcp/clients`, `POST /v1/receipts`, `POST /v1/receipts/:id/attach` and `GET /v1/dataset`. Changed: `apps/mobile/`, `packages/shared/src/api/index.ts` (two additive types), `package-lock.json` (one new app dependency) and this log. No backend, connector, workflow or root-config changes.

### Shared types added

`McpClientRequest` (`{ name, redirectUris }`) and `McpClientResponse` (`{ clientId, clientSecret: string | null }`), exactly as `POST /v1/mcp/clients` reads and sends them. Nothing renamed, removed or reshaped.

### Block I: connecting an AI assistant

- `features/settings/sections/AssistantsSection.tsx` (new, one line in `SettingsScreen.tsx`, below AI): "AI assistants" with the MCP server address (the Worker URL plus `/mcp`), a copy button, and a "Connect an assistant" row. With no backend set it says the backend is needed.
- `features/assistants/ConnectAssistantScreen.tsx` (new) and route `src/app/assistants/index.tsx`: the server address again with a copy button and a line saying most assistants sign in by themselves; then a form for an assistant that asks for a client ID and secret: a name and 1 to 5 redirect addresses (add and remove rows).
- After `201`: the client ID and the secret, each with a copy button, and a warning: "This secret is shown only now and can't be shown again." If the Worker sends no secret, only the ID is shown and the screen says so. "Done, I've pasted them" takes both off the screen.
- The secret lives only in the screen's state. Nothing writes it to the device or logs it; it is gone on Done, when the screen closes (it is a pushed screen, not a tab, so closing unmounts it) and when the backend changes.
- Copying uses the new `expo-clipboard` dependency (installed with `expo install`, version 58.0.4 for SDK 58). The secret is copied marked sensitive, so Android 13 and later don't preview it. If copying fails, the screen says to press and hold the text, which is selectable.
- 503 `not_configured`: "Your Worker can't make assistant clients: its sign-in for assistants (OAuth) is not running, so nothing was made." A 4xx says nothing was made, with the Worker's reason. A lost answer, a timeout or a 5xx: "The answer from your Worker didn't arrive, so a client may have been made anyway. Nothing was sent again." The route has no retry key, so nothing is ever resent by itself; making another client is a deliberate tap. An answer that arrives after the backend changed is dropped and the screen says a client may exist on the previous backend.
- `features/assistants/mcpClient.ts` holds the checks and the error wording; `copy.ts` the clipboard call. A `copy` icon was added to the design system's icon list.

### Block J: matches right after a receipt upload

- `features/transactions/actions.ts`: `uploadReceiptForMatches` sends `POST /v1/receipts` without a transaction and waits for the answer (90 seconds), instead of the old fire-and-forget upload. The Worker's receipt goes into the app's data, and a purchase it matched points at it.
- `ReceiptMatches.tsx` (new) shows the answer:
  - Matched by the Worker: "Your Worker attached it to "Starbucks" on Nov 14." with its reason ("Same amount, same day.") and the amount, then "Not this one? Other likely purchases" when it sent others.
  - Not matched: "Likely purchases", best score first, each with the purchase, its date and account, the amount and the Worker's reason as a sentence, and an Attach button. One tap sends `POST /v1/receipts/:id/attach` once, then says "Attached to "name"."
  - None: why, from the receipt's status (AI off, could not be read, no total or date, or no purchase with that amount within 3 days), and that it waits in Receipts to attach.
- Attaching reuses H's `attachReceiptOnWorker` and `checkAttached`: 409 `account_changed` and 404 attach nothing and reload the data; a lost answer reloads and checks where the receipt is, with "Check again" if that fails. Nothing is resent by itself.
- A lost upload answer reloads the data. If exactly one new receipt arrived, it says the Worker stored it but its likely purchases were lost, and where the receipt is now. Otherwise it says it may still be being read and to look in Receipts to attach before sharing again. The upload is never resent by itself.
- Where it is used:
  - The Android share sheet: with your Worker's data on screen, "Keep without matching" becomes "Let my Worker find the purchase", and the sheet then shows the answer. With sample data the old local behaviour stays.
  - Receipts to attach: a new "Add a receipt photo" card (Take a photo and Choose a photo on the phone, Choose a photo on the web) that sends the photo and shows the answer in a sheet. This is also how a photo can be picked without a transaction.
- `receiptMatches.ts` (new): the pure view of the answer (matched one apart, the rest best first, no duplicates), the reason as a sentence and the "why none" wording.

### Block K: unknown balances added as 0

- `data/metrics.ts`: `countsInNetWorth` (switched in and the balance is known) is now the one rule for the net worth total and history. The new `netWorthByType` splits by kind with that same rule and lists accounts with an unknown balance.
- Net worth screen: the breakdown by kind used to add every account, including ones switched out of net worth and unknown ones. It now uses `netWorthByType`, so the kinds add up to the Assets and Liabilities totals above them. A line under the breakdown names the accounts left out for an unknown balance.
- Goals (`features/planning/goalStatus.ts`, new): a linked account with an unknown balance, with no exchange rate to the goal's currency, or no longer in the data is left out and named on the goal ("Leaves out "NRE Savings" (balance unknown)."). When every linked account is left out the goal shows "Unknown" and "Progress is not known", with no bar. Before, an unknown debt counted as 0 owed showed a debt goal as paid off.
- Planning: the retirement starting savings count only accounts that count in net worth.
- Accounts: group totals already left unknown balances out; each group now says which account its total leaves out.
- Searched every place the app adds balances. Nothing else adds an unknown balance; see "Remaining app work" for missing exchange rates.

### Defaults chosen

- Redirect addresses must be https, or http on localhost (the Worker accepts any URL). The same address twice is refused. Names are trimmed and 1 to 100 characters.
- The MCP address is built from the backend URL saved in the app, which is the Worker's `PUBLIC_URL` when deployed by the workflow.
- The secret screen is a pushed screen reached from Settings, so leaving it drops the secret.
- The upload answer is waited for up to 90 seconds, as the old upload did.
- The Worker's score decides the order but is not shown as a number; its reason is shown.
- Attaching a likely purchase is one tap with no confirmation, as asked. A second tap while one is on its way does nothing; after a lost answer the other Attach buttons stay off until "Check again".
- Closing the upload sheet while the photo is on its way drops the answer on screen; the receipt still lands in Receipts to attach.
- If the data on screen no longer has the receipt on the purchase the Worker matched, that purchase is offered again with the others.

### Validation

- `npm run check` passed: typecheck, lint, format and **1,350 tests** (shared 118, connectors 345, backend 313, deployment, runtime and recovery 46, mobile 528, up from 479). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192` in the cloud container; no config change.
- 49 new mobile tests, all with invented data: `assistants/__tests__/connectAssistant.test.tsx` (19), `transactions/__tests__/receiptMatches.test.tsx` (18) and `networth/__tests__/unknownBalances.test.tsx` (12).
- Each of 48 new guards was removed once by a script, which ran its test file and put it back; every removal made a test fail (I 19, J 17, K 12). Five did not at first: the three double-tap tests tapped after a re-render (rewritten to tap twice inside one `act`, as the cash account test does), and the check for more than five addresses was hidden by the duplicate check (the test now uses six different addresses). Two J guards survived because the code was not needed: a second reload for a likely purchase not on the device (every upload already reloads) and a filter the dedupe already covers. Both were removed.
- Exported web build against a local Worker (`wrangler dev --local`, a throwaway `backend/.dev.vars`, `ALLOW_SAMPLE_SEED=true`, migrations 0001 to 0008, `POST /v1/dev/seed`, a fresh database per run), at 412 px and 1280 px. Every result was read back from the Worker's own API. **74 of 74 checks passed (37 at each width), on the final build.**
  - I: the address and its copy; an http redirect refused with nothing sent; one POST with exactly `{ name, redirectUris }`; the ID and secret on screen equal the Worker's answer. The Worker knows the client: `/authorize` shows its page for both redirects and refuses another. It accepts the shown secret (`/token` with a made-up code answers `invalid_grant`) and refuses a wrong one (`invalid_client`). Copy puts the ID and secret on the clipboard. The secret was not in localStorage, sessionStorage, IndexedDB, Cache Storage or the console. It was off the page after Done, and after leaving the screen and coming back.
  - J: a real upload stored with no transaction, and the real "could not be read" text. Likely purchases best first with the reason, then one tap attached on the Worker, with the receipt and the transaction pointing at each other. "Not this one" moved it to another purchase on the Worker. A 409 attached nothing and reloaded. A lost attach answer was checked and shown as attached, sent once. A lost upload answer found the stored receipt, sent once.
  - K, set up with the Worker's own PATCH: NRE Savings and Auto Loan unknown, NRO Savings switched out. Net worth named both unknown accounts; the Savings row showed $24,311, High-Yield Savings alone. Home in Hyderabad and Pay off the car showed Unknown with the reason, Emergency fund was unchanged, and both Accounts groups named what their totals leave out.
- **Played by the browser:**
  - The 503 `not_configured` answer: the local Worker runs the OAuth provider, so its real route made real clients.
  - The likely purchases and the Worker's own match in the upload answer: the local Worker can't run Workers AI, so it read no receipt and sent no candidates. Each upload still went to the Worker and stored a real receipt; only the answer's `match` and `candidates` were replaced. The match shown as "Your Worker attached it to" was not stored by the Worker.
  - The 409 from attach.
  - Lost answers: the request reached the Worker and the browser dropped the answer.
- Not checked in the browser: a backend change while the secret is on screen (Jest only).
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted afterwards; none is committed.
- **No Android device or emulator was used.** The share sheet, the camera, the Android clipboard's sensitive flag and the new native module in the APK are not checked here; CI builds the APK.

### For Codex (found while building; none of it blocks this PR)

- **MCP clients:** there is no read or delete for clients made by `POST /v1/mcp/clients`, and no retry key. After a lost answer an unused client stays in `OAUTH_KV` with no way to see or remove it from the app.
- **OAuth authorize:** `GET /authorize` with a redirect address the client did not register answers 500 (seen locally); a 400 would be clearer.
- **MCP `list_accounts`** sends an unknown balance as `amount(a.balance, ...)`, which is the placeholder 0 (read in `mcp/tools.ts`, not run). An assistant would read it as a zero balance. Sending null, or leaving such accounts' balance out, would match the app.
- **Receipts:**
  - `POST /v1/receipts` has no retry key, so a lost answer can only be worked out by looking for a new receipt.
  - The candidates and reasons are sent only in the upload answer; no read returns them later, so Receipts to attach can't show the Worker's reasons once the upload screen is closed.
  - With AI on but not reachable (as locally), the receipt is stored as `failed` with no way to ask the Worker to read it again.
- Unchanged from earlier entries: the items listed under blocks D to H and before.

### Remaining app work

- A balance in a currency with no exchange rate to the report currency is still counted as 0 in the net worth total, history and breakdown (`?? 0` after `convertAmount` in `data/metrics.ts`); goals now leave such accounts out. Showing those totals as incomplete needs a decision on what to show instead.
- `packages/shared/src/planning/recap.ts` (not mine to edit) adds snapshots of accounts in net worth; an unknown account can't be in net worth, so it is not affected today.

### Not possible until Codex's routes exist (not built)

Category merging; export and backup in the app; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file; deleting goals or recurring items; deleting saved file layouts.

### How to test on the phone

Connecting an assistant:

1. Settings, AI assistants. The MCP server address ends in /mcp. Tap the copy button and paste it into Claude (Settings, Connectors, Add custom connector). Claude signs in by itself with your owner password.
2. Only if an assistant asks for a client ID and secret: tap "Connect an assistant", type its name, paste the redirect address it shows, tap "Make the client".
3. Copy the client ID and the secret into the assistant. The secret is shown once; tap "Done, I've pasted them" when finished.

A receipt with no transaction:

1. Share a receipt photo to Billionaire from the gallery, then tap "Let my Worker find the purchase". Or open Transactions, "Receipts to attach", and tap "Take a photo" or "Choose a photo".
2. Wait for "Sending the receipt to your Worker and reading it".
3. If your Worker matched it, it says which purchase. Otherwise tap Attach on the right likely purchase. Open that purchase: the receipt is on it.

Unknown balances:

1. Edit a hand-made account and set its balance to Unknown.
2. Net worth: the line under the breakdown names it, and the kinds add up to the totals.
3. Planning: a goal linked to it shows Unknown and says why.
4. Accounts: its group says the total leaves it out.

## 2026-11-14: Block L (accounts with no exchange rate)

Started from `main` at `7935548` (PR #26 merged), on the same branch name restarted from main. One commit. No route used beyond what the app already reads (`GET /v1/dataset`); in the browser test, `POST /v1/accounts/cash` and `POST /v1/accounts/manual` set up the accounts. Changed: `apps/mobile/` and this log only.

### What changed

The previous entry said a balance with no exchange rate is "counted as 0". Adding 0 leaves the account out of the number, so the totals were not wrong; they left an account out without saying so. This block names it wherever a total skips it, the same way block K does for unknown balances.

- `data/metrics.ts`: `accountsWithoutRate` (accounts whose balance has no latest rate to a currency). `currentNetWorth` and `netWorthByType` now also return `noRate`: accounts net worth would count (switched in, balance known) that add nothing for want of a rate. The numbers themselves are unchanged.
- `features/networth/leftOut.ts` (new): the wording, in one place.
- Net worth: a line under the breakdown, for example "Leaves out "Zurich wallet": there is no CHF to USD exchange rate yet, so it adds nothing. Refresh rates in Settings, Exchange rates." With several, it lists each name with its currency.
- Home: one line under the net worth for anything it leaves out, unknown balances included (one account by name; several as "Leaves out 2 accounts with an unknown balance or no exchange rate. See Net worth.").
- Planning: a line under "Starting from investment accounts" for an investment account with no rate to the planning currency.
- Accounts: a line under a group whose total leaves an account out for want of a rate. An account with an unknown balance gets only block K's line.
- Goals already left such accounts out (block K).

### Defaults chosen

- The rate checked is the latest one, as the totals use; the report currency is the one in the currency chip (the planning currency for Planning).
- An account switched out of net worth, or with an unknown balance, is never listed as missing a rate: it isn't counted anyway.
- The note says to refresh rates in Settings, Exchange rates; if the Worker's sources don't carry that currency at all, refreshing won't help, and the note does not claim it will.

### Validation

- `npm run check` passed: typecheck, lint, format and **1,360 tests** (shared 118, connectors 345, backend 313, deployment, runtime and recovery 46, mobile 538, up from 528). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`; no config change.
- 10 new mobile tests with invented data in `networth/__tests__/missingRates.test.tsx`.
- Each of 14 new guards was removed once by a script; every removal made a test fail. One had no test at first (an unknown balance in another currency on Accounts showing only the unknown line); the test was added.
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars`, `ALLOW_SAMPLE_SEED=true`, all migrations, `POST /v1/dev/seed`, a fresh database per run), at 412 px and 1280 px, with results read back from the Worker's API. **22 of 22 checks passed (11 at each width).** The Worker's rates covered USD, INR and EUR only. A CHF cash wallet and a GBP brokerage account were made on the Worker and stored as counted in net worth. Net worth then named both; its Assets total and Home's net worth stayed exactly as before; Home, Planning and the Cash and Investments groups each named the right account.
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted; none is committed.
- **No Android device or emulator was used.**

### Remaining app work

- Spending and budget totals (`display.total`, by each transaction's day rate) also add nothing for a transaction with no rate, without saying so. That is a different number (spending, not balances) and is not changed here.

### How to test on the phone

1. Accounts, Connectors tab, "Add a cash account" in a currency your Worker has no rate for (for example CHF), with some cash on hand.
2. Net worth: the line under the breakdown names it and says there is no rate. The total does not change.
3. Home: the line under the net worth names it.
4. Accounts: the Cash group says its total leaves it out.
5. Settings, Exchange rates, "Refresh rates now". If a rate arrives, the lines go away and the account is counted.

## 2026-11-14: Block M (spending totals with no exchange rate)

Started from `main` at `b984339` (PR #27 merged), on the same branch name restarted from main. One commit. Changed: `apps/mobile/` and this log only. In the browser test, `POST /v1/accounts/cash`, `POST /v1/cash` and `PUT /v1/budgets` set up the data.

### What changed

`summarizeSpending` (shared) skips a transaction no rate converts and only counts it (`missingRate`); no screen showed that count, and some screens sum on their own. A "day rate" lookup falls back to the nearest rate the Worker has, so a transaction is skipped only when its currency has no rate to the report currency at all, the same case as block L.

- `data/metrics.ts`: `transactionsWithoutRate` lists the transactions a spending or income total in a currency skips, with the same rule as `summarizeSpending` (in the date range, counted by `reportTreatment`, no rate); a test checks the count equals `missingRate`. `monthSpending` also returns `noRate` for this month.
- `features/currency/missingRates.ts` (new): the wording. One transaction is named with its amount and date ("Leaves out "Migros" (CHF 42.50, Nov 14): there is no CHF to USD exchange rate yet. Refresh rates in Settings, Exchange rates."); several are counted with up to three names.
- Home: a line on the spending card (the budget card covers the same month).
- Budgets: a line under the month for its skipped transactions (it applies to the Budget and Spending plan views), and a line for a budget set in a currency with no rate, which the shared budget math counts as a 0 budget ("The "Fees" budget is in CHF, and there is no CHF to USD exchange rate yet, so it counts as 0 here.").
- Recaps: a line under "Spent" for the period shown.
- Recurring: a line under "Bills and subscriptions per month" for an active bill or subscription with no rate; the monthly and next-30-days totals leave it out.
- Transactions table (Compact look, wide screens): the footer says how many selected rows the selected total leaves out ("301 selected. 1 is not in the total: no exchange rate to USD.").
- Numbers are unchanged.

### Defaults chosen

- The currency checked is the report currency in the chip; in Both mode the line speaks of the main one.
- Only transactions that count in reports are listed (transfers, card payments, split wholes and excluded rows are not).
- A recap stored by the Worker gets the same line, worked out on the phone from the same data and rates.
- Income items on Recurring are not listed: the totals there are bills and subscriptions.

### Validation

- `npm run check` passed: typecheck, lint, format and **1,368 tests** (shared 118, connectors 345, backend 313, deployment, runtime and recovery 46, mobile 546, up from 538). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`; no config change.
- 8 new mobile tests with invented data in `currency/__tests__/missingRates.test.tsx`, including one that checks the list matches `summarizeSpending`'s `missingRate`.
- Each of 18 new guards was removed once by a script; every removal made a test fail. Two had no test at first (the end of the date range, and the table counting only selected rows); tests were added. A check for future months on Budgets was removed as unneeded (the date range is already empty).
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars`, `ALLOW_SAMPLE_SEED=true`, all migrations, `POST /v1/dev/seed`, a fresh database per run), with results read back from the Worker's API. **17 of 17 checks passed** (8 at 412 px; 9 at 1280 px, where the Compact table also shows). The Worker had no CHF rate. A CHF cash wallet, a CHF 42.50 cash expense and a CHF budget were stored on the Worker. Home, Budgets and the monthly recap then named the expense with its amount and date, Home's spending total stayed exactly the same ($3,909.11), Budgets said the CHF budget counts as 0, and the table's footer said one selected row was not in the total.
- Recurring was checked in Jest only: no route makes a recurring item in another currency.
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted; none is committed.
- **No Android device or emulator was used.**

### Remaining app work

- The Spending plan's savings figure and its bills list convert with the latest rate and add nothing for a currency with no rate, without a line of their own (the Budgets line above covers the month's transactions only).
- Investments (holdings value, cost and gains) also add nothing for a holding with no rate; not changed here.

### How to test on the phone

1. Make a cash account in a currency your Worker has no rate for (Accounts, Connectors tab, "Add a cash account", for example CHF), then add a quick cash expense in it.
2. Home: the spending card names the expense, and the total doesn't change.
3. Budgets and Month in review: the same line.
4. Settings, Exchange rates, "Refresh rates now". If a CHF rate arrives, the lines go away and the expense is counted.

## 2026-11-14: Blocks N, O and P (linking after Codex's #28, the last missing-rate totals, saved file layouts)

Started from `main` at `f5b54ae`. GitHub shows PRs #26, #27, #28 (Codex's, head `03436ad`) and #29 merged; main did not move during the work. One branch (`claude/gracious-mccarthy-icwche`), one pull request, one commit per block. Every screen uses routes already in `backend/src/api/`: `/v1/link/sophtron/*`, `/v1/link/snaptrade/*`, `GET /v1/dataset`, `POST /v1/connections/:id/sync` and `GET /v1/import-mappings`. Changed: `apps/mobile/`, `packages/shared/src/api/index.ts` (two additive types) and this log. No backend, connector, workflow, root-config, dependency or lockfile changes.

### Shared types added

`ImportMapping` (`{ signature, name, accountId: Id | null, mapping: CsvMapping, updatedAt }`) and `ImportMappingsResponse` (`{ mappings }`), exactly as `GET /v1/import-mappings` sends them. Nothing renamed, removed or reshaped. The link types already matched Codex's contract, so they were not touched.

### Block N: Sophtron and SnapTrade linking (app side of findings 10 and 11)

Built from the "API contract for Claude" in codex-log, "Item 3: recoverable Sophtron completion and verified SnapTrade repair".

Sophtron (`features/link/sophtronPoll.ts`, `SophtronFlow.tsx`):

- The linkId from start is kept for the whole sign-in and every later request is about it. Status requests stay one at a time with the 3-second pause. A timeout, no answer or a 5xx asks the same linkId again (three in a row stop with Check again, as before). A 429 waits 15 seconds before the same question and is not counted as a failure.
- A "done" answer goes on to the existing sync step only when it names the connection and says `repaired`. A repair must name the connection being repaired with `repaired: true`; a new login must say `repaired: false`. Anything else is treated as unconfirmed. The old reload-and-guess fallback from PR A (#17) is removed: the app no longer infers a new connection from the data.
- 409 `link_result_unavailable` (on start or status), or a done without its connection: the screen says "Your Worker can't confirm how this sign-in ended, so the app has not linked anything and has not started another sign-in", reloads Accounts and says what to look for there. Start over appears only after the reload worked, and is your own tap. If the reload fails, a Reload Accounts button comes first.
- Start whose answer was lost (no answer, timeout, 5xx or 429): nothing is sent again; the same screen says a sign-in may have started at the bank anyway and reloads Accounts.
- A 404 on status ends the sign-in, back to the start with the Worker's message.
- MFA: an answer refused outright (400, 401) stays on the question with the reason. Any other failure (no answer, 5xx, 429, or 404 racing completion) hides the question, says the answer may or may not have reached the bank, and asks the status of the same linkId before anything else; after a 429 it waits 15 seconds first. Only one answer is ever on its way (two quick taps send one), and nothing is answered once the status says done.

SnapTrade repair (`features/link/BrowserFlow.tsx`):

- 200 with `repaired: true` naming this connection is a finished repair and goes to the sync step. An answer that does not name this connection as repaired is not taken as a repair (reload and say so).
- 409 `repair_not_finished`: "SnapTrade has not finished the reconnect yet, so nothing was changed. Finish reconnecting your brokerage in SnapTrade (open it again if you closed it), then tap Check again." Check again sends complete on the same linkId, on your tap.
- 409 `connection_changed`: reloads Accounts, says the repair was not saved and to start a new repair if it still needs one. The linkId is dropped: no Check again, no Done.
- No answer, timeout or 500: Accounts is reloaded first. If it shows the connection working again (healthy or syncing), the repair was saved and the sync step follows, with no second complete. If it still needs repair, Check again is offered. If the reload fails, only Reload Accounts is offered.
- 404 (attempt over): reload; a saved repair goes on to the sync step, otherwise "This SnapTrade attempt has ended" with no retry.
- 502 and 429: the Worker's message, and Check again (SnapTrade failed, nothing was saved). 503: the message only.
- Kept from #17: a closed or cancelled window on the phone completes nothing; a repair offers no "I finished" after a cancel; the web's Done is your own tap; the sync after a repair is still the proof.

### Block O: the last totals that leave out an amount with no exchange rate

Numbers are unchanged; each total now names what it leaves out, with the wording in `features/currency/missingRates.ts` (`skippedItemsText` takes an optional noun; new `savingsNoRateText` and `billNoRateText`).

- Spending plan (`features/budgets/SpendingPlanView.tsx`): a line under the totals for active bills, subscriptions and income items with no rate ("Leaves out "Xfinity internet" (CHF): there is no CHF to USD exchange rate yet..."); a line when savings is set in a currency with no rate ("Savings is set in CHF, and there is no CHF to USD exchange rate yet, so it counts as 0 here..."); and on each such bill's row: "No CHF to USD rate yet, so it is not in the plan". The month's transactions were already named by block M's line on Budgets.
- Investments (`features/networth/InvestmentsScreen.tsx`): "Value, cost and gains: Leaves out ..." under the Invested total (also covers the allocation chart), "Realized gains: ..." under the realized total (follows the year chosen), "Dividends: ..." under the dividends, each named by symbol once. A position's lot sheet says when its report-currency amounts show 0 for want of a rate.

### Block P: saved file layouts

- Import screen: a third tab, "File layouts" (`features/import/SavedLayouts.tsx`), reads `GET /v1/import-mappings`. Each layout shows its name (the file that first saved it), where its rows went ("Into "Everyday Checking"", "No account saved with it", or "Into an account not on this device"), "Last used" with the day, and the columns it reads (date order, one amount column or two, lines skipped). Newest first, as the Worker sends them.
- Read-only. It says removing one is not possible from the app yet. Empty, loading and error states, with Try again. A backend change loads the list again; an answer or error for the previous request is dropped.

### Defaults chosen

- The wait after a 429 is 15 seconds; the Worker sends no Retry-After the app could read.
- A lost or 429 Sophtron start counts as "may have started" (a 429 can come from the provider poll inside start, after the login was created).
- A Sophtron "done" without a valid connection and flag is never guessed from the data, even when a new connection appears there.
- For SnapTrade, a connection showing healthy or syncing after a reload counts as repaired, because Codex's repair commit sets `syncing` and clears the error; the sync step that follows is still the proof shown.
- New SnapTrade links get the same reload-before-retry after a lost answer, so a brokerage is not linked twice.
- Block O lines speak of the report currency in the chip (the main one in Both mode), as in blocks L and M. Savings of 0 and paused items get no line.
- File layouts live in the import flow, not Settings: that is where they are used, and Settings has no import section.

### Validation

- `npm run check` passed before the push: typecheck, lint, format and **1,447 tests** (shared 118, connectors 346, backend 345, deployment, runtime and recovery 46, mobile 592, up from 546). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`; no config change.
- New mobile tests, all invented data: `link/__tests__/linkRecovery.test.tsx` (34), `currency/__tests__/planInvestmentsNoRate.test.tsx` (12), `import/__tests__/savedLayouts.test.tsx` (7). `linkSafety.test.tsx` lost the seven tests of the removed guessing fallback; its done answers now carry `repaired`.
- Each of 60 new guards was removed once by a script that ran the tests and put it back; every removal made a test fail (N 30, O 20, P 10). Three survived at first and got tests: a done with an empty ID list, Done hidden on the web while Accounts must be reloaded, and an error from a previous backend's list. Two P guards were unreachable (an old backend's list never arrives because `api()` drops it as superseded) and were removed.
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars` with `ALLOW_SAMPLE_SEED=true` and an invented `CREDENTIALS_SECRET`, migrations 0001 to 0009, `POST /v1/dev/seed`, a fresh database per width), at 412 px and 1280 px. **60 of 60 checks passed (30 at each width).** The first run at 412 px had 3 failures, all in the test script (it read the sync headline after the sync had already ended, used a check that does not wait, and expected 200 where the Worker answers a new import preview with 201); fixed and rerun on fresh databases.
  - N, real Worker: Sophtron institutions and SnapTrade start both answered 503 `not_configured` (no provider keys). For SnapTrade the screen showed the Worker's message; for Sophtron the check confirmed the 503 only.
  - N, played: status answered 500, 429, then done. One start; three status requests, all for the same linkId, never two at once; the next request came 4.5 s after the 500 (1.5 s answer plus the 3 s pause) and 15.4 s after the 429. The real sync then ran on the named connection and showed "The repair is not confirmed" (the Worker has no Sophtron keys; its status stayed `needs_repair`).
  - N, played: 409 `link_result_unavailable` reloaded Accounts from the Worker and showed the plain words; start once, status once, nothing more in 7 s. A lost start: sent once, no status request. MFA: after a lost answer the same linkId was asked before the next question; two answers in all, none after done.
  - N, SnapTrade, played complete answers: `repair_not_finished`, then Check again on the same linkId and a 200 repair went to the real sync. `connection_changed` reloaded Accounts and offered no retry. A lost answer with the connection set to `needs_repair` in the local database: reloaded, "still needs repair", sent once; Check again then got a played 404 and offered nothing more. A lost answer with the connection healthy on the Worker: straight to the real sync, no second complete.
  - O: in the local database, the Xfinity bill, VTI's holding, lots and activities were set to CHF; the Worker's own dataset showed them in CHF with no CHF rate. Spending plan, Investments and the VTI lot sheet showed every line above. The CHF savings came from the browser's own settings (planning is a device setting, not stored on the Worker).
  - P: the tab showed "No saved layouts yet" while the Worker had none. A real CSV import through the Worker (preview 201, commit 200) saved one layout; the tab then showed its name, "Into "Everyday Checking"" (the Worker's `accountId`) and "Last used Nov 14" (its `updatedAt`).
- **Played in the browser:** every `/v1/link/sophtron/*` and `/v1/link/snaptrade/*` answer except the two real 503s. No provider was called and no real credential was used (the sign-in fields held "demo-user" and "demo-password").
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted; none is committed.
- **No Android device or emulator was used.** The phone-only browser paths (Custom Tab closed, cancelled, `status=ok`) are covered by Jest with a stand-in browser.

### For Codex (found while building; none of it blocks this PR)

- **Saved file layouts:** no route deletes one (for example `DELETE /v1/import-mappings/:signature`). The layout's name stays the first file's name; later imports update only the mapping, account and time.
- **SnapTrade complete:** no replay. After a lost answer the app can only read Accounts; replaying a committed repair's answer, as Sophtron status now does, would remove that step.
- **Sophtron start and MFA answers:** no retry key. A lost start leaves a sign-in the app can't find again; a key the app sends would let it recover the linkId.
- **429:** no Retry-After on the Worker's answer; the app waits a fixed 15 seconds.
- **Web SnapTrade:** still no status the app could read for a browser session, so the web build can't tell a finished login from a closed tab.
- Unchanged from earlier entries: the items listed under blocks D to K and before.

### Remaining app work

- The S&P 500 comparison on Investments was not checked for a currency with no rate.

### Not possible until Codex's routes exist (not built)

Category merging; export and backup in the app; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file; deleting goals or recurring items; deleting saved file layouts; listing or deleting MCP clients; reading a receipt's candidates after the upload.

### How to test on the phone

Sophtron:

1. Accounts, a Sophtron connection that needs repair, Repair, "Answer the bank's question".
2. Turn on airplane mode for a few seconds while it says "Signing in". It keeps asking about the same sign-in and never starts a second one.
3. If it says "Not confirmed", open Accounts and look for the bank before tapping Start over.

SnapTrade repair:

1. Accounts, a SnapTrade connection that needs repair, Repair, Open SnapTrade.
2. Close SnapTrade before finishing. The app says nothing was changed and offers only Open SnapTrade.
3. Open it again and finish. If the app says SnapTrade has not finished the reconnect, finish it there and tap Check again. "Repaired and synced" appears only after the sync works.

Missing rates:

1. Make a bill or subscription in a currency your Worker has no rate for, or hold an investment in one.
2. Budgets, Spending plan: a line under the totals names it, and its row says it is not in the plan.
3. Net worth, Investments: lines under Invested, Realized gains and Dividends name it.

Saved file layouts:

1. Import a bank CSV (Accounts, Import a statement) and save it.
2. Tap the "File layouts" tab: the file's layout is listed with its account and today's date.

## 2026-11-14: Blocks Q, R and S (saved layouts after Codex's #31, the S&P 500 comparison with no rate, gaps against the brief)

Started from `main` at `61084af` (PR #30 merged; PRs #14 to #30 merged). Main moved to `b1b059c` during the work (Codex's PR #31, "Fix saved CSV layouts using stale preamble lengths"); the branch was rebuilt on it and every check below was rerun on the rebuilt branch. One branch (`claude/quirky-franklin-hmkfm7`), one pull request, one commit per block. Every screen uses routes already in `backend/src/api/`: `GET /v1/dataset`, `GET /v1/import-mappings`, `POST /v1/imports`, `POST /v1/accounts/manual`, `POST /v1/transfer-links/run`, `POST /v1/ai/jobs/:job`, `GET /v1/alerts` and `GET /v1/ai/status`. Changed: `apps/mobile/` and this log. No shared types were needed (`MatchRunResponse`, `AiJobResponse`, `ManualAccountRequest` and `ManualAccountResponse` were already there). No backend, connector, workflow, root-config, dependency or lockfile changes.

### Block Q: screens for routes merged since PR #28

Codex's log has one entry newer than "Item 3": "Saved CSV layouts use the current file's preamble" (PR #31, merged). It adds no route and no field, and says no mobile work is required. Two app-side changes follow from it:

- File layouts tab (`features/import/SavedLayouts.tsx`): the stored `mapping.skipRows` now only describes the last file saved, because the Worker reads each new file from the lines above its own header. The tab said "skips 2 lines first" as if it were part of the layout; it now says "last file had 2 lines above the header" (nothing when 0).
- Import (`features/import/useImportFlow.ts`): the app's own fix for the old bug (a second preview when a saved layout came back with another file's count) is kept for a Worker without #31. With #31 it never runs; a new test checks that only one preview is made and nothing is discarded.

### Block R: the S&P 500 comparison with no exchange rate

`benchmarkComparison` (shared) converts with `findRate` and adds nothing for a holding whose activities are in a currency with no rate to the report currency, and nothing for a buy or sale in such a currency (the money moved into the index line). Nothing said so.

- `features/networth/benchmarkNoRate.ts` (new): `benchmarkLeftOut` finds those, with the comparison's own rules: holdings grouped by account and security, priced in the group's first activity's currency, held (price known, quantity not 0) on a date in the range; buys and sales after the first date and on or before the last.
- Investments: a line under the card, "Comparison: Leaves out "VTI" (CHF): there is no CHF to USD exchange rate yet. Refresh rates in Settings, Exchange rates.", using `skippedItemsText` from `features/currency/missingRates.ts` as blocks L, M and O do. It follows the 6M, 1Y and 2Y range. The numbers are unchanged.

### Block S: gaps against the brief

Compared `docs/project-brief.md` and `docs/requirements-addendum.md` with the app and with every route in `backend/src/api/`. Items the brief marks "later" are listed but not counted as work for now.

| Gap                                                                                                                                                                                                                                                                                                                      | Kind                            | Done here                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts kept by hand (a house, a car with its value, a loan, an NRE or NRO account) could only be made inside the import flow                                                                                                                                                                                           | app only                        | Built                                                                                                                                                                                  |
| Transfers are matched only after a sync or an import; no way to look again after editing an amount or a date                                                                                                                                                                                                             | app only                        | Built                                                                                                                                                                                  |
| The AI jobs (merchant names, categorizing, bills and subscriptions, alerts, weekly and monthly recaps) run only at night                                                                                                                                                                                                 | app only                        | Built                                                                                                                                                                                  |
| Fetching past exchange rates by hand (`POST /v1/fx/backfill`)                                                                                                                                                                                                                                                            | app only                        | Not built: the Worker already backfills history nightly in bounded steps, and Codex's log calls this route an unbounded manual path, so a button could run past the free plan's limits |
| Splitting from the receipt (`POST /v1/receipts/:id/split`)                                                                                                                                                                                                                                                               | app only                        | Not needed: "Split by items" already splits through `POST /v1/transactions/:id/split`, with lines you can change first                                                                 |
| Monte Carlo planning                                                                                                                                                                                                                                                                                                     | app only, later in the brief    | Not built                                                                                                                                                                              |
| Goals: add, change or delete one (Planning shows them read-only)                                                                                                                                                                                                                                                         | needs a route                   | For Codex                                                                                                                                                                              |
| Bills and subscriptions: add one by hand, or delete one                                                                                                                                                                                                                                                                  | needs a route                   | For Codex                                                                                                                                                                              |
| Tags: make a new tag                                                                                                                                                                                                                                                                                                     | needs a route                   | For Codex (since blocks D and E)                                                                                                                                                       |
| Planning assumptions and flex budgeting follow the backend to a second device                                                                                                                                                                                                                                            | needs a route (settings schema) | For Codex (since Phase 1)                                                                                                                                                              |
| Category merging; export and backup; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file; deleting saved file layouts; listing or deleting MCP clients; reading a receipt's candidates after the upload | needs a route                   | For Codex (earlier entries)                                                                                                                                                            |
| Gift cards and passes; Amazon and Target orders; the iOS build                                                                                                                                                                                                                                                           | later in the brief              | Not built                                                                                                                                                                              |

Built, best first:

1. **Add an account by hand** (Accounts, Connectors tab). `features/accounts/ManualAccountSheet.tsx` and `manualAccount.ts` (new) reuse the import flow's form (`NewAccountForm` gained an optional `types` list, and says "Value" and "what it is worth" for property and vehicles). All twelve types the route takes, property first. The balance is known or unknown, never assumed to be 0. The request, creation key included, is stored (`billionaire.pendingAccountByHand`, tied to the backend) before it is sent. No answer, a timeout or a 5xx keeps it: "Try again" sends it unchanged, and the Worker answers with the account the first send made ("had already been made by your first try. No second account was made."). A 409 is never sent again: the sheet says to check Accounts, and "Start over" drops it. Any other refusal says why and keeps the form. One request for a fast double tap. The import flow keeps its own stored request, separate from this one.
2. **Look for transfers now** (`features/transactions/FindTransfersCard.tsx`, new) on Possible transfers. It runs `POST /v1/transfer-links/run`, loads the data again, and says what happened ("Linked 1 transfer; they are out of spending and income now.", "2 possible pairs need you to pick.", "No new transfers found."). Transactions shows a "Find transfers" chip when nothing is suggested and the Worker's data is loaded (before, the screen was reachable only with a suggestion).
3. **Run AI jobs now** (Settings, AI; `features/ask/AiJobsSheet.tsx` and `aiJobs.ts`, new). Six jobs, one at a time, each with its result in plain words ("Done. 12 items changed or added. It used rules and plain numbers only, no AI.", plus the Worker's note). After a job the data is loaded again; after the alerts job the alerts list too; the AI use count is reloaded. With AI off the sheet says nothing is sent to any AI (the Worker runs the jobs with rules).

### Defaults chosen

- Q: the File layouts tab speaks of the last file's lines above the header, since the Worker no longer applies that count to the next file. The app's second-preview fix stays for older Workers.
- R: the line names each security once with its currency, in the report currency of the chip (the main one in Both mode), like blocks L, M and O. A holding sold before the range, or with no price, is not named: it adds nothing anyway.
- S1: the by-hand sheet offers every type the route takes, property first; cash keeps its own form. A new key is made for each new account; Try again never changes it. "Forget it" is offered after a lost answer, with a note to check Accounts first.
- S2: the run covers every unlinked transaction (the route's default; no date range is sent).
- S3: jobs run one at a time; results stay on screen until the backend changes.
- Not built: the manual rate backfill (see the table).

### Validation

- `npm run check` passed on the rebuilt branch: typecheck, lint, format and **1,503 tests** (shared 118, connectors 346, backend 360, deployment, runtime and recovery 46, mobile 633, up from 592). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`; no config change.
- New mobile tests, all invented data: `networth/__tests__/benchmarkNoRate.test.tsx` (11), `accounts/__tests__/manualAccount.test.tsx` (15), `transactions/__tests__/findTransfers.test.tsx` (6), `ask/__tests__/aiJobs.test.tsx` (8), one more in `import/__tests__/import.test.tsx`; one wording changed in `savedLayouts.test.tsx`.
- Each of 42 new guards was removed once by a script that ran the tests and put it back; every removal made a test fail (Q 2, R 8, S 32). Five survived at first and got tests: a payout, and a buy after the range, counted as money into the index (R, one test); the first type offered not being chosen, the Worker's account put into sample data, and the other AI jobs left enabled while one runs (S). One R guard (nothing named when the comparison had no points) could not be reached, because the dates come from the index's own prices, and was removed.
- Exported web build against a local Worker (`wrangler dev --local`, throwaway `backend/.dev.vars` with `ALLOW_SAMPLE_SEED=true` and an invented `CREDENTIALS_SECRET`, migrations 0001 to 0009, `POST /v1/dev/seed`, a fresh database per width), at 412 px and 1280 px, with every result read back from the Worker's API. **48 of 48 checks passed (24 at each width).** A first run at 412 px had one failure, in the test script: the new Q import ran the Worker's matcher and linked the planted transfer before S2 looked for it. Q was moved to the end and both widths were rerun on fresh databases.
  - Q, real Worker: a CSV with two lines above its header imported through the API saved a layout with `skipRows: 2`; the tab said "last file had 2 lines above the header". A second file from the same bank with nothing above its header, imported through the app: one preview, all three rows saved (the first included), and the tab then said nothing about lines, as the Worker stored 0.
  - R: in the local database, VTI's holding, lots and activities were set to CHF (no route makes that); the Worker's dataset showed them in CHF and it had no CHF rate. The card named VTI, and its two numbers matched the shared comparison worked out from the Worker's own dataset (+$14,982 and +$8,173).
  - S1, real Worker: a car worth INR 6,50,000 was made once, known, in net worth. A plot with an unknown balance: the request reached the Worker and its answer was cut off in the browser (played); the Worker had made it once; Try again sent the identical body and the real Worker answered with the same account; it stayed one account, unknown, out of net worth. A 409 was played: no Try again, nothing more sent, nothing made.
  - S2, real Worker: two halves of a transfer were planted in the local database; the run linked them ({"linked":1}) and the Worker stored the link; a second run linked nothing.
  - S3, real Worker: bills and subscriptions (12 changed), alerts (then `GET /v1/alerts` again) and categorizing, each showing the Worker's own answer. The local Worker has no Workers AI binding, so categorizing used rules and showed the Worker's note "Workers AI could not answer (Binding AI needs to be run remotely)."
- No provider was called. These routes have no `not_configured` answer to test. **Played in the browser:** the cut-off answer and the 409 for `POST /v1/accounts/manual`; everything else was the real Worker.
- `backend/.dev.vars`, `backend/.wrangler` and the web export were deleted; none is committed.
- **No Android device or emulator was used.**

### For Codex (found while building; none of it blocks this PR)

- **Goals:** no route makes, changes or deletes a goal; Planning can only show them.
- **Bills and subscriptions:** no route makes one by hand (only `PATCH /v1/recurring/:id`), and none deletes one.
- **Rate history:** `POST /v1/fx/backfill` is unbounded (your log says so); the app does not call it. A bounded version, or the nightly backfill's progress as a read, would let the app show how far back day rates go.
- **AI jobs:** nothing stops the same job running twice at once from two devices; the app runs one at a time on one device only.
- Unchanged from earlier entries: tags, category merging and the rest of the list below.

### Remaining app work

- None found that is small, clear and possible with today's routes.

### Not possible until Codex's routes exist (not built)

Category merging; export and backup in the app; the status panel; update notices; per-account history dates; attaching a provider account to an existing account; undoing an alert dismissal; deleting a stored file; deleting goals or recurring items; deleting saved file layouts; listing or deleting MCP clients; reading a receipt's candidates after the upload. New this time: making or changing goals, and adding a bill or subscription by hand.

### How to test on the phone

Account by hand:

1. Accounts, Connectors tab, "Add an account by hand".
2. Name it, pick Vehicle, INR, "I know it", type its value, "Make this account". It says it is ready; the Accounts tab lists it under Property and vehicles.
3. Make another with airplane mode on just as you tap. It says the Worker didn't answer. Turn airplane mode off and tap Try again: it says the account had already been made, or makes it now. Accounts lists it once.

Transfers:

1. Transactions, the "Find transfers" chip (or "Possible transfers" when some are waiting), "Look for transfers now".
2. It says what it linked or found. Tap it again: "No new transfers found."

AI jobs:

1. Settings, AI, "Run AI jobs now", then Run next to "Find bills and subscriptions". The result appears under it; Recurring shows anything new.

S&P 500 comparison and saved layouts:

1. With an investment in a currency your Worker has no rate for, Net worth, Investments: a line under "Against the S&P 500" names it.
2. Import a bank CSV that has lines above its header, then one from the same bank without them. Both import every row. The "File layouts" tab says how many lines the last file had above its header.

## 2026-11-14: Blocks T, U, V and W (browser tests in the repo, a screen-by-screen check, how far back rates go, Monte Carlo planning)

Started from `main` at `841381f` (PR #32 merged; PRs #14 to #32 merged); main did not move during the work. One branch (`ccr-bc496323-la73pg`), one pull request, one commit per block. Screens read only `GET /v1/dataset`; the browser tests also use routes merged earlier (`POST /v1/dev/seed`, `POST /v1/accounts/cash`, `POST /v1/cash`, `PUT /v1/budgets`, `PATCH /v1/settings`, `POST /v1/imports`, `GET /v1/import-mappings`, `POST /v1/accounts/manual`, `POST /v1/transfer-links/run`, `POST /v1/ai/jobs/:job`, `GET /v1/alerts`, `GET /v1/recurring`). Changed: `apps/mobile/` (including `package.json`), `package-lock.json` (Playwright only), one new workflow `.github/workflows/e2e.yml` and this log. No shared types were needed. No backend, connector, shared, root-config or existing-workflow changes.

### Block T: browser tests kept in the repo

- `apps/mobile/e2e/` (new), run with `npm run e2e -w @manaclaude/mobile`. `@playwright/test` 1.63.0 is a dev dependency of the app, pinned to the version whose Chromium the cloud container already has. `apps/mobile/e2e/README.md` explains it.
- `harness/globalSetup.ts`: one temporary folder outside the repo per run. It exports the web build (or uses `E2E_WEB_DIR`), serves it, writes a throwaway `.dev.vars` there with invented values and `ALLOW_SAMPLE_SEED=true` (no provider key), and for each screen width applies every migration to a fresh database, starts `wrangler dev --local` (`--persist-to` and `--env-file` in the temporary folder, so nothing lands in `backend/`), calls `POST /v1/dev/seed` and plants what the tests look for (`harness/plant.ts` through the Worker's routes, `fixtures/plant.sql` for rows no route makes). The teardown stops the Workers and deletes the folder.
- Two projects: 412 px (touch) and 1280 px, each with its own Worker, so one width's changes never reach the other. The browser gets the Worker's address and token through `billionaire.backendUrl` and `billionaire.apiToken`. Every test fails on a page error, a console error or a failed request (one allowed, with its reason: the import flow's deliberate empty-body `POST /v1/accounts/manual`, which answers 400 to show the route exists). Results are read back from the Worker's API.
- `screens.spec.ts`: Home, Transactions, Accounts, Budgets, Net worth, Investments, Recurring, Settings and Planning load. `missing-rates.spec.ts`: the lines of blocks L (Home, Net worth, Accounts), M (Home, Budgets, monthly recap, Recurring), O (Spending plan, Investments) and R (the S&P 500 comparison) name the CHF items. `actions.spec.ts`: adding an account by hand (read back: one vehicle, INR, 65,000,000 minor units), Look for transfers now (the planted pair linked, the second run links nothing), Run AI jobs now (bills and alerts; the screen shows the Worker's own count), and the File layouts tab (a CSV imported through the API shows with its account and "last file had 2 lines above the header").
- `.github/workflows/e2e.yml` (new, "Browser tests"): on pull requests that touch the app, packages, connectors, backend or the lockfile. Node from `.nvmrc`, `npm ci`, `npx playwright install --with-deps chromium`, then the suite. No secrets, no provider calls. On failure it keeps the HTML report and screenshots as an artifact. It is a separate check and not required for merging unless Sankar makes it one in the branch rules. `npm run check` does not run it.

### Block U: a screen-by-screen check of the web build

`e2e/audit.spec.ts` (runs only with `E2E_AUDIT=1`) opened 24 screens and 16 sheets in Midnight, Warm and Compact, light and dark, at 412 px and 1280 px (480 views a run), took a screenshot of each and ran checks in the page (`e2e/harness/audit.ts`): text contrast against what is behind it (WCAG AA), text cut off or past the screen edge, text boxes overlapping, sideways scrolling, and buttons or fields with no accessible name. The screenshots were also read by eye, and the screens were opened against a Worker with no data and with a wrong token.

Fixed:

- Colours (`design/tokens.ts`): the smallest change that reaches 4.5:1 on every surface each colour is drawn on, worked out per token, not guessed. Faint text and tab labels in all six themes (as low as 2.6:1). In the light schemes, income, spending, pending, danger and net worth, as text and on their own tints (green amounts were 3.4:1 in Midnight light). Warm light's accent (links and buttons, 3.7:1 with white). Warm dark's danger buttons. Midnight dark's buttons had white text on light blue (3.2:1); the text is now dark (7.5:1) and the blue a step lighter. Warm light's muted text moved one step darker so faint stays lighter than muted.
- Initials in tinted circles (accounts, positions) used the category colour on its own tint (2.6 to 4.1:1 in light). `themes.ts` adds `categoryText`: in light schemes a darker version of each category colour (`CATEGORY_TEXT_LIGHT`); dark schemes keep the category colour.
- Settings, Appearance: the look cards cut their descriptions to two lines at 412 px; they now show in full.
- Empty states: Accounts with no accounts ("No accounts yet", with Open Connectors); Investments with no positions; Recurring with nothing found (one empty state instead of three empty headers); Transactions with none at all ("No transactions yet"; "Nothing matches" only for a search or filter); Planning with no goals; a recap with no spending.
- Home said "Below last month" and "$0 less than" when both months were equal, and the recaps "$0 less than the month before"; they now say "the same".
- Home's sample-data banner said "Set up the backend in Settings" when a backend was set up but its data had not loaded (for example a wrong token); it now says the Worker's data is loading, or could not be loaded.
- Design components (additive): `Badge` and `EmptyState` take a `testID`.

Left, with the reason:

- The exchange-rate sheet opens only with a long press on the currency chip, which a keyboard or screen reader cannot do. The same rate is in Settings, Exchange rates; changing the chip's gestures is a design decision for Sankar.
- At 1280 px the screens opened from a tab (Investments, Import, Categories, Alerts, Planning and others) have no sidebar, only Back. They work; a sidebar on every screen is a layout change, not a fix.
- The floating + button covers the right end of the bottom row until you scroll; the content scrolls clear of it.
- "Give the account a name." shows in Add an account by hand before anything is typed; it is the hint next to the disabled button.
- Net worth with no history shows an empty chart area with no words.
- On a phone, opening a transaction by its own address (`/transactions/<id>`) shows an empty screen behind its sheet.
- On Review, the swipe labels ("Reviewed", "Skip") sit under each row and the overlap check counts them; they are hidden until you swipe.
- At 1280 px the allocation list on Investments leaves a wide gap between each name and its percentage. It reads correctly.

Kept from breaking: `design/__tests__/contrast.test.ts` checks every text colour on every surface and tint in all six themes; `features/settings/__tests__/screenStates.test.tsx` covers each empty and equal state, the banner and the look cards; `e2e/layout.spec.ts` runs the in-page checks on Home, Accounts, Budgets, Investments and Settings in every look and scheme at both widths, and fails on any finding.

### Block V: how far back exchange rates go

- Settings, Exchange rates, "How far back day rates go" (`features/currency/rateRanges.ts`, new): one line per currency the accounts (not hidden) and transactions use, from the dataset's `fxRates`, for example "INR: day rates from Jun 17, 2026 to Nov 14, 2026 (151 days), against USD."
- When a currency's oldest transaction is older than its oldest rate: "Your oldest INR transaction is from Apr 8, 2026, before the oldest INR rate, so reports before Jun 17, 2026 use the Jun 17, 2026 rate." That matches the shared lookup, which falls back to the oldest rate.
- A currency with no rate to the report currency: "CHF: there is no CHF to USD exchange rate yet, so totals leave out amounts in CHF. Refresh rates in Settings, Exchange rates." (`currencyNoRateText` in `features/currency/missingRates.ts`, the same words as blocks L, M, O and R).
- The report currency needs no rate for its own transactions, so it gets no "older" line; in Both mode each currency is converted into the other, so both get one.
- Shown only once the Worker's data is on screen; with sample data it says so instead.

### Block W: Monte Carlo retirement projection

- `features/planning/monteCarlo.ts` (new): each of 2,000 runs draws one market return per year from a lognormal distribution whose average is the yearly return setting and whose spread is the new volatility setting, takes inflation out, and within each year saves monthly exactly as the straight-line projection does. With volatility 0 every run equals the straight line (a test checks this to 1 minor unit). A seeded generator (mulberry32, fixed seed) gives the same answer for the same inputs. Inputs are minor units, and every balance returned is rounded to a whole minor unit.
- Planning, a new "Range of outcomes" card under the straight-line one: the chance of reaching the target by the retirement age (a run counts when it reaches the target in any year up to then), a chart with the middle line, the 10th to 90th percentile band and the target as a dashed line (follows Today's money or Future dollars), and the 10th, 50th and 90th percentile at the retirement age in today's money. It says: "An estimate, not a promise. 2,000 simulated markets, each year drawn around a 7% return with 15% swings, less 3% inflation. Real markets can do worse than any of them."
- New assumption "Yearly swings, volatility (%)", default 15. It is kept on the device with the other planning settings (an extra field in the saved planning object; the shared type is unchanged and planning is not sent to the Worker).
- `LineChart` takes an optional `band` (additive), drawn with `bandPath` in `charts/paths.ts`.
- Speed: 2,000 runs take 7.5 ms for 26 years and 18 ms for 60 years in Node on the cloud container; 20,000 runs moved the chance by 0.3 points. In the web build, with Chromium's CPU slowed four times, a changed setting updated the card in 227 to 320 ms over three runs, render included.

### Defaults chosen

- T: one Worker per screen width; tests within a width run in order on one Worker. Ports 8790 (web), 8791 and 8792 (Workers), changeable with `E2E_PORT_BASE`. One retry on CI only. Failure screenshots and the CI report go to a temporary folder, never the repo. The workflow also runs on backend changes, since the suite runs the Worker.
- U: WCAG AA (4.5:1) for all text, including small captions; tints checked on the page, cards and sheets. Faint text stays the lightest tone that passes. Midnight dark's buttons take dark text rather than a darker blue, so the blue stays readable as text on the dark background.
- V: rates count for a currency when it is either side of the pair. The report currency is the one in the chip (both in Both mode).
- W: 2,000 runs, seed 20261114, volatility 15%, lognormal yearly returns with monthly saving inside each year, percentiles by nearest rank. "By the target age" means reaching the target in any year up to the retirement age.

### Validation

- `npm run check` passed on the final tree: typecheck, lint, format and **1,611 tests** (shared 118, connectors 346, backend 360, deployment, runtime and recovery 46, mobile 741, up from 633). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`; no config change. The first run stopped at the format check on two e2e files; they were formatted inside their own block's commit and the whole check was run again.
- New mobile tests, all invented data: `design/__tests__/contrast.test.ts` (72, every theme), `features/settings/__tests__/screenStates.test.tsx` (11), `features/currency/__tests__/rateRanges.test.tsx` (9), `features/planning/__tests__/monteCarlo.test.tsx` (16).
- Each of 41 new guards was removed once by a script that ran the tests and put it back (U 23, V 7, W 11); 40 made a test fail. The one that survived (V: a currency compared with itself before the rate lookup) could never matter, because the lookup already gives 1 for a currency to itself, and was removed. One W guard (the lognormal average correction) had no test at first; a test of the average return was added.
- The browser suite on the final web export: **52 of 52 passed** (26 at 412 px, 26 at 1280 px), each width on its own fresh database; the 12 audit tests are skipped unless asked for. It ran under the container's Node 22; a first test also ran under Node 24, which GitHub uses. To show it catches a regression, a web build with block R's comparison line removed made that test fail at both widths, and `layout.spec.ts` failed on the web build from before block U.
- The full audit (`E2E_AUDIT=1`): before the fixes, 468 views (the exchange-rate sheet did not open: it needs a long press) with 1,139 contrast findings and 804 overlaps; on the final build, 480 views with no contrast, cut-off, sideways-scrolling or unnamed-control findings, and 428 overlaps, all the hidden swipe labels on Review (see Left). Screens were also opened against a Worker with no data and with a wrong token: no page errors.
- Played in the browser: nothing. Every test used the real local Worker. No provider was called: the Worker has no provider keys, Plaid stays off, and the local AI binding is not available (`wrangler dev --local` reports it as not supported).
- No `backend/.dev.vars` was written (the run folder holds it), and the databases live in the run folder too. `wrangler dev` still leaves its bundling temp files in `backend/.wrangler/tmp` (git-ignored, no data); that folder and the web exports were deleted. None is committed.
- **No Android device or emulator was used.**

### For Codex (found while building; none of it blocks this PR)

- Nothing new. Unchanged from earlier entries: goals (make, change, delete), adding or deleting a bill or subscription by hand, tags, category merging, export and backup, the status panel, update notices, per-account history dates, attaching a provider account, undoing an alert dismissal, deleting a stored file or a saved file layout, MCP clients, a receipt's candidates after the upload, planning settings on the Worker, and a bounded rate backfill or its progress as a read.

### Remaining app work

- The items under Block U, "Left".
- The import flow still asks whether the Worker has `POST /v1/accounts/manual` by sending an empty body; every Worker built from main has the route now, so the check could go.

### How to test on the phone

Colours and empty states:

1. Settings, Appearance: each look card shows its whole description. Switch through Midnight, Warm and Compact, light and dark; grey help text, green amounts and the coloured initials on Accounts should all be easy to read.
2. In Midnight dark, buttons such as "Ask" have dark text on blue.

How far back rates go:

1. Settings, Exchange rates, "How far back day rates go": one line per currency, with the first and last day.
2. If a currency has transactions older than its first rate, a line under it says reports before that day use the first rate. A currency your Worker has no rate for says so.

Range of outcomes:

1. Net worth or Budgets, then Retirement plan (Planning). Under the first card, "Range of outcomes" shows a chance in percent, a shaded band and three amounts at your retirement age.
2. Change "Yearly swings, volatility (%)" to 0: the chance becomes 100% or 0%, matching On track or Off track above. Put it back to 15.
3. Leave and open Planning again: the same numbers.

No Android device or emulator was used for any of this.

## 2026-11-16: History sources in the app (Monefy before a cutoff, the bank after)

Started from `main` at `130c38e` (Codex's PRs #35 and #36 merged; #33 and #34 merged before them). Branch `ccr-bc496323-la73pg`, restarted from main (a fast-forward of the merged branch). This builds the screens Codex's entry "Account/date ownership of Monefy and bank history" asks for (its "Screens, rollout order and remaining limits", items 2, 4 and 5), and Sankar's request: one cutoff, Monefy's history before it, the bank's after it, and whole months before it where the bank fills a gap. Every screen uses only routes merged in #35 and #36 plus earlier ones: `GET/POST/PUT /v1/history-policy[/preview]`, `GET/POST /v1/history-policy/bank-reviews[/:id]`, `POST /v1/imports` and `/commit`, `POST /v1/connections/:id/sync`, `GET /v1/imports`, `GET /v1/dataset`. Changed: `apps/mobile/`, `packages/shared/src/api/index.ts` (additive types) and this log. No backend, connector, workflow, root-config, dependency or lockfile changes.

### Shared types added (`packages/shared/src/api/index.ts`)

Exactly as Codex's contract and `backend/src/history/` send them: `HistoryAccountConfig`, `HistoryPolicy`, `SourcePeriod`, `AccountHistory`, `HistoryRead`, `HistoryPolicyPreviewRequest`, `PolicyPreview`, `HistoryPolicySaveRequest`, `HistoryPolicySaveResponse`, `BankHistoryReview`, `BankHistoryReviewsResponse`, `BankHistoryReviewResponse`, `BankHistoryDecisionRequest`, `BankHistoryDecisionResponse`, `ImportHistoryPolicyInfo`, `SyncHistoryPolicySummary`, `HistoryErrorCode`; and three optional fields on existing types: `ImportPreview.historyPolicy`, `ImportPreview.reviewedBoundaryPairs`, `ImportCommitResult.policyExcluded`. Nothing renamed, removed or reshaped. The sync summary's new `historyPolicy` field is joined on in the app (`features/link/linkApi.ts`) rather than edited into `api/link.ts`, which this session was not cleared to change.

### What changed

History sources (Settings, History; route `/history`; `features/history/`):

- One cutoff, "the first day the bank owns". Before it, Monefy is the history of connected checking, savings, card, loan and mortgage accounts (the Worker's rule, `isGoverned`); from it on, only the bank's rows are saved for them. Cash, investment and unconnected accounts keep every source. Before any save it says no cutoff is saved and that setting one before the first bank sync is best.
- Each governed account: "Cutoff above", "Own cutoff" or "Monefy only", and the whole months before its cutoff that the bank replaces. Each month chip shows that account's Monefy and bank counts ("May 2026 · 12 Monefy · 0 bank"), newest first, back to its oldest entry and at least two years, at most 240 months. Under it, the periods the Worker reports ("Monefy until Jun 30, 2026", "Bank, all of May 2026", "Bank from Jul 1, 2026"), and a note when the account's connection is disconnected or needs repair. It says, in Codex's words made plain, that a chosen month replaces all of that account's Monefy entries in that month, even scattered ones, that months are never picked for you, and that the app cannot tell whether a month came through complete (older months: import the bank's statement file).
- "Every account, by month": Monefy, bank and other counts for each month from the newest to the oldest, with empty months shown as gaps, so the thin months are easy to find.
- "Check these settings" asks the Worker (`POST /v1/history-policy/preview`; nothing is written). The answer shows "Ready to save" with Save, or "These settings cannot be saved yet" with what blocks it: Monefy entries on bank dates, grouped by import with the file's name and the steps (undo it, save, import the same file again; undo removes everything that import added), bank rows on Monefy dates by account (nothing is deleted; choose compatible periods), unreviewed boundary pairs, and pending bank reviews with a link to them.
- Save sends exactly the preview's `policy`, `expectedVersion` and `previewToken`. Any edit throws the check away. `history_transition_conflict` reads the preview again and shows the list. `history_policy_changed` says something changed and asks for a new check; the old token is never refreshed and sent again. A lost answer (no answer, timeout, 5xx) keeps the request: "Try again" sends it unchanged, and `replayed: true` is shown as "already saved by your first try".

Bank reviews (route `/history/reviews`):

- Each held bank row with the Monefy entries it looks like, and for a correction the saved version it would change. "Keep both" (off when `eligible` is false) or "Skip the bank one" / "Skip this change", sent with that review's own token. The list and the policy are read again after each decision, and the data reloads. It says plainly that nothing is merged, that skipping a correction keeps the saved bank row, and that there is no undo.
- `history_review_resolved` reads the review back and shows what was decided. `history_policy_changed`, `history_review_changed` and `history_transaction_excluded` say why nothing was saved and read the list again. A lost answer reads the review back: if it is still pending, "Try again" sends the identical request; if it was decided, the outcome shows.
- Reachable from Settings (a row with the count), from a banner on Accounts (also for reviews left by the Worker's scheduled syncs), from the History sources screen and its check, and from a sync's result.

Imports and syncs:

- Monefy preview: a line for rows History sources leaves out, separate from unreadable lines, rows outside the chosen dates and rows left out by hand, with totals per account and currency, and the rows themselves on request with their reason ("a month the bank replaces", "on or after the bank cutoff"). The saved result says how many of the left-out rows were the policy's. A commit answered `history_policy_changed` reads the same file again under the current settings and clears every earlier "keep both" answer.
- Sync (first link, repair, Sync now): the counts over every part of a long sync, "N bank transactions were left out because Monefy owns those dates" and "N ... wait for your review; they are not saved until you decide", with a Review button after linking. A Worker without #35 adds nothing, and the app says nothing.

### Defaults chosen

- One cutoff for every governed account, with per-account exceptions, as Codex's contract allows. An account on the default with no months is not sent as an entry (it inherits, as the Worker does).
- Months offered: back to the account's oldest entry, at least two years, at most 240 (the Worker's limit), 12 shown at a time.
- Bank rows before the cutoff are not saved: that is the Worker's behaviour in #35 (Sankar's other option, keeping them out of totals, would need a backend change).
- The policy check is a button, not automatic, so the Worker is not asked on every keystroke.

### Validation

- `npm run check` passed: typecheck, lint, format and **1,746 tests** (shared 147, connectors 346, backend 428, deployment, runtime and recovery 47, mobile 778, up from 741). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`; no config change.
- New mobile tests, all invented data: `features/history/__tests__/historyModel.test.ts` (18), `features/history/__tests__/historyScreens.test.tsx` (17), and 2 in `features/import/__tests__/import.test.tsx`.
- Each of 41 new guards was removed once by a script that ran the tests and put it back. At first 34 made a test fail, 4 did not match the formatted code and 3 survived; the 3 tests were made stronger (the Worker's normalized policy differs from the draft, two Monefy imports in one account, an import with nothing left out) and the 4 were rerun with the right text. One of those mutations (resending from inside the "changed" branch) could never send, because of the one-request-at-a-time guard, and was replaced by the real risk (the old check staying saveable), which a test catches. In the end every guard makes a test fail.
- Browser suite on the exported web build against local Workers (fresh database per width, migrations 0001 to 0011, `POST /v1/dev/seed`): **58 of 58 passed** (29 at 412 px, 29 at 1280 px), 12 audit tests skipped as designed. New `e2e/history.spec.ts` (3 per width), read back from the Worker each time: two planted bank reviews kept and skipped (`kept`, `skipped`, the kept row saved as a bank transaction, the skipped one not); a cutoff 45 days late refused with "on dates Monefy would own" and version still 0; the fitting cutoff with one month for Everyday Checking saved as version 1 with exactly `{ defaultCutoff, accounts: [{ acc_checking, default, [month] }] }`; a three-row Monefy file sent to Everyday Checking through the app leaving out the replaced month and the after-cutoff row (commit `added: 1, policyExcluded: 2`, one Monefy row saved with the right date and amount). `layout.spec.ts` now also checks History sources and Bank reviews in all three looks, light and dark, at both widths: no contrast, cut-off, overlap or unnamed-control findings.
- The pending bank reviews in the browser tests are written into the local database by the setup, with the Worker's own signature formula, because no provider can be called locally. Everything else is the real Worker. No provider was called.
- No `backend/.dev.vars` was written; `backend/.wrangler/tmp` and the web exports were deleted. None is committed.
- **No Android device or emulator was used.**

### For Codex (found while building; none of it blocks this PR)

- **Statement files in replacement months:** a generic CSV, OFX, QIF or PDF imported into a governed account is "independent" and not checked against the policy, so a statement imported for a month the bank already owns (or for a Monefy month) is saved next to whatever is there. For months a connection cannot reach, Sankar's plan is to import the bank's statement for that month; a check that it falls in a bank-owned month would make that safe.
- **No coverage or backfill:** as your entry says, choosing a month does not fetch it. The screen says so; a provider backfill for chosen months would make the gaps fillable without statement files.
- **Seeding for tests:** the browser suite writes a pending bank review straight into `history_bank_reviews` (no provider can be called locally). A dev-only route that queues one from a given transaction, behind `ALLOW_SAMPLE_SEED`, would make that less tied to the table's columns and the signature formula.
- Unchanged from earlier entries: goals, bills by hand, tags, category merging, export and backup, and the rest of that list; and the production backup, which is still a prerequisite for the real migration.

### Remaining app work

- The block U items left in the previous entry.
- The import flow's empty-body check of `POST /v1/accounts/manual`.

### How to test on the phone

Before the first bank sync (best):

1. Settings, History, History sources. Type the first day the bank should own, for example 2025-06-01. Check these settings, then Save.
2. Connect the bank. When the first sync finishes, it says how many bank transactions were left out because Monefy owns their dates.

Gap months:

1. History sources, "Every account, by month": find months with few or no Monefy entries.
2. In your bank account's card, tick those months. Check, then Save. The account's lines then say "Bank, all of <month>".
3. If the bank connection doesn't reach that far back, import the bank's statement file for that month (Accounts, Import a statement).

Monefy file:

1. Import a statement, pick the Monefy export, and send each Monefy account that is really a bank account to that bank account.
2. The preview says how many rows History sources leaves out, with totals; "Show these rows" lists them. Import.

Reviews:

1. If Accounts shows "N bank transactions wait for your review", open it. For each one, Keep both or Skip.

No Android device or emulator was used.

## 2026-12-06: Fetch a saved month from the bank (after Codex's #41), and the release steps in setup.md

Started from `main` at `4c72322` (Codex's PR #41, "Preview and backfill selected bank history months", merged; #38 to #40 merged before it). Branch `claude/magical-cray-ukgod6`. The screen uses only Codex's contract in the codex-log entry "Fetch a selected bank replacement month": `POST /v1/history-policy/backfill/preview` and `/commit`, plus `GET /v1/history-policy` and `GET /v1/dataset`. Changed: `apps/mobile/` (screens, tests, browser tests), `packages/shared/src/api/index.ts` (additive types), `docs/setup.md` and this log. No backend, connector, workflow, root-config, dependency or lockfile changes.

### Shared types added (`packages/shared/src/api/index.ts`)

Exactly as `backend/src/history/backfill.ts` sends them: `BankBackfillRequest`, `BankBackfillCommitRequest`, `BankBackfillDisposition`, `BankBackfillRow`, `BankBackfillResponse`, `BankBackfillErrorCode`. Nothing renamed, removed or reshaped.

### What changed

History sources (`features/history/AccountSourceCard.tsx`): under each connected bank or card account, "Fetch saved months from the bank" lists the account's saved replacement months that are over, as chips, newest first. Only the saved policy counts, never the draft on screen; a month ticked but not saved says it can be fetched after Check and Save. A saved month that isn't over yet is named with "can be fetched once it is over". An account on Plaid (or any connector but Sophtron and SimpleFIN) with saved months says the bank's statement is the way to fill them. A connection that needs repair shows nothing new (the card already says so). Nothing is fetched from this screen.

Fetch a month (new route `/history/fetch?account=<id>&month=<YYYY-MM>`; `features/history/BankMonthScreen.tsx`, `useBankBackfill.ts`, `backfillModel.ts`):

- Says what it will ask, and how many rows the account already has in that month by source. Nothing is sent until "Ask the bank".
- The preview: one line on what the bank sent ("2 new, 1 not added"), a note that the app can't tell whether the month is complete, then "Will be added" with money in and out per currency and every row, then "Not added" grouped by reason (looks like a transaction already in the account; not in the account's currency; already in Bank reviews; already saved from this connection, folded until asked). An empty answer says the month may have been empty or out of the connection's reach, and points to the statement.
- "Add N transactions" sends the preview's own token. Every answer to it drops the preview, so a token is never sent twice. Saved: "Added N transactions ...", and the history and dataset reload. `backfill_changed` or `history_policy_changed`: nothing was added, ask again. No answer, a timeout or an unexplained 5xx: the app doesn't know, and "Ask the bank again" is the check (rows that were added come back as already saved). A 5xx the Worker means on purpose (`maintenance`, `provider_error`, `not_configured`) is a refusal, not a lost answer.
- Every documented refusal in plain words: `invalid_backfill_month`, `unsupported_backfill`, `backfill_unavailable`, `backfill_too_large`, `maintenance`, `provider_error`, `rate_limited`, `needs_repair`, `not_configured`, 404.
- One request at a time; a fast double tap sends one. "Import a statement instead" is on the screen throughout.

`docs/setup.md`: the opening no longer says a push deploys; step 6 is now "Release to Cloudflare (by hand, with your approval)" with the one-time environment and first install, the backup, every later release, what the app does while writes are paused, the "Back up production only matches the newest main" rule, and the 3d stop (below). BACKUP_PASSPHRASE is in the secrets table. Step 7 gains "Fill a gap month from the bank". "What can go wrong" has the maintenance message.

### Defaults chosen

- The preview is a button, not automatic on opening, because each preview asks Sophtron or SimpleFIN (Sophtron's free plan counts requests).
- After a changed or lost answer the app does not ask the bank again by itself; the person presses "Ask the bank again".
- Months offered are compared with today's date on the phone; the Worker uses UTC and has the last word (`invalid_backfill_month` is explained).
- Both calls wait up to 60 seconds (the usual 30 is for reads that don't call a provider).
- Rows already saved are folded; other held rows and new rows show the first 30, then "Show all".

### Validation

- `npm run check` passed: typecheck, lint, format and **1,856 tests** (shared 147, connectors 370, backend 465, deployment, runtime and recovery 62, mobile 812, up from 778). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`; no config change.
- New mobile tests, all invented data: `features/history/__tests__/backfillModel.test.ts` (16) and `backfillScreen.test.tsx` (18): saved months only, never months from a check that wasn't saved, waiting months, Plaid, repair, the preview groups and totals, the exact commit body, one preview and one save however fast the hook is called, a changed answer that reloads the history and data and never resends its token, a lost answer checked by asking again, a provider refusal that is not a lost answer, an empty month, five refusals by code, links that name no account or month, and a Sophtron account.
- Each of 21 guards was removed once by a script that ran the tests and put it back. At first 17 made a test fail; the 4 that survived got tests (the two one-at-a-time guards, which the button's loading state hides, are now tested on the hook; a policy change in between must reload the history and data; the chips must come from the saved policy even after a check that wasn't saved). In the end every guard makes a test fail.
- Browser test on the real local Worker and the real SimpleFIN adapter (`e2e/history.spec.ts`, last test, both widths): a stand-in SimpleFIN on 127.0.0.1 (`e2e/harness/fakeBank.ts`) is reached through an access URL saved as the checking connection's encrypted credentials (the Worker's own scheme, the run's invented key). The saved month from the earlier test: the preview lists 2 new rows (the pending one is left out by the Worker), totals $250.00 in, $12.34 out, and the Worker's data still has nothing in that month; Add saves exactly those two as posted connector rows with the provider's ids, the account balance and the sync cursor unchanged; asking again shows both as already saved and nothing to add. The stand-in saw three requests (preview, the commit's own fetch, the second preview), each for that one account and month, with the Basic header. The credentials row is deleted afterwards. `e2e/layout.spec.ts` now also opens Fetch a month in every look and scheme, and the backfill test runs the page audit on the preview and on the second preview: no contrast, cut-off, overlap or unnamed-control findings. The whole browser suite on the final web export: **60 of 60 passed** (30 at 412 px, 30 at 1280 px), 12 audit tests skipped as designed.
- No provider was called. No `backend/.dev.vars` was written; the run folder holds everything and is deleted.
- **No Android device or emulator was used.**

### For Codex (found while reading the release tooling; none of it blocks this PR)

- **The 3d check stops every backup and every release once History sources is used.** `rolloutChecks` in `backend/recovery/operations.ts` runs for `backup` and `release-backup` alike and fails when `history_policy`, `history_bank_reviews` or `investment_archive` has any row. Saving a History sources setting (needed for gap months and for this screen), deciding a bank review, or one archived investment row is normal use, and from then on "Back up production" and the prepare job of "Deploy to Cloudflare" stop with writes paused. Your #40 entry notes this under "Noticed, not done". A one-time baseline (first backup after the gate is installed), or counts reported without failing after that, would let releases continue.
- **"Back up production" on its own needs the served Worker to be the newest main commit** (`expected = GITHUB_SHA` for `backup`). After any merge, only "Deploy to Cloudflare" can back up (it compares against the served release). setup.md says so; a line in the workflow's own summary would help.
- Unchanged from earlier entries: statement files in replacement months, a dev-only seed for bank reviews, goals, bills by hand, tags, category merging, export and backup in the app, and the rest of that list.

### Remaining app work

- The block U items left earlier.
- The import flow's empty-body check of `POST /v1/accounts/manual`.

### How to test on the phone

The Worker needs #41 first: the one-time "Deploy to Cloudflare" with install_maintenance deploys main's Worker, #41 included (setup.md, step 6).

1. Settings, History, History sources. Under a bank account on SimpleFIN or Sophtron, tick a past month with few Monefy entries, Check these settings, Save.
2. "Fetch saved months from the bank" shows that month under the account. Tap it, then Ask the bank.
3. Read what it would add and what it holds back. Compare the totals with the bank's statement for that month. Add.
4. Ask the bank again: everything shows as already saved.
5. If the bank sends nothing or too little, import the bank's statement for that month (Import a statement instead).

No Android device or emulator was used.

## 2026-12-06: The 3d backup check reports instead of stopping

Started from `main` at `b82a423` (PR #42 merged). Sankar asked for this after reading the 3d note in the previous entry. Changed: `backend/recovery/operations.ts`, its test, `docs/setup.md`, `docs/handoff/production-backup-rollout.md` and this log.

### What changed

`rolloutChecks` ran for both `backup` and `release-backup` and stopped the run, writes paused, whenever `history_policy`, `history_bank_reviews` or `investment_archive` had a row. Those rows come from normal use (saving History sources, deciding a bank review, an archived holding), so from the first use of History sources no backup or release could finish. 3d now prints the three counts as before; all zero prints `3d passed`, anything else prints a `::notice` with `3d reported` and the run goes on. The rows are in the backup the same run just made, and nothing is changed. A count that can't be read still stops with `3d failed`. 3a and 3b are unchanged and still stop on any mismatch.

### Validation

- `backend/recovery/test/operations.test.ts`: a nonzero history-policy count is reported and the run continues; an unreadable count still fails 3d; changed triggers still fail 3b; no private row is printed.
- `npm run check`: see the pull request.
- No Cloudflare operation was run.

## 2026-12-06: Bank statements follow History sources

Started on top of the 3d change (PR #43). The request in my Nov 16 entry ("Statement files in replacement months"): a CSV, OFX, QIF or PDF statement imported into a connected bank or card account was saved with no History sources check, so a statement covering Monefy's dates doubled the Monefy entries. Changed: `backend/src/history/imports.ts`, `backend/src/imports/service.ts`, `packages/shared/src/api/index.ts` (one more value in a union), `apps/mobile/src/features/import/PolicyExcludedSection.tsx`, tests, `docs/setup.md` and this log.

### What changed

- Backend: `filterStatementRows` is the statement counterpart of `filterMonefyRows`. In an account a saved policy governs, a statement row on a date Monefy owns (before the cutoff and outside the replacement months, or any date of a Monefy-only account) is left out with `exclusionReason: 'monefy_period'`; rows on bank dates are kept and go through the usual duplicate review. The preview carries `historyPolicy` only when a row is in a governed account, so statements into cash, investment, unconnected (NRE, NRO) accounts, or with no saved policy, are unchanged.
- The save checks the same way as for Monefy: a preview with `historyPolicy` needs the same policy version, and every statement re-runs the filter on the current accounts and policy, so a policy saved after the preview gives `history_policy_changed` (the app already reads the file again then). The existing history guard keeps a policy change from racing the write batch.
- App: the left-out rows say "Monefy owns those dates ..., so they would count twice next to your Monefy entries", and each row "a date Monefy owns".

### Validation

- `backend/test/history-statements.test.ts` (5, invented data): rows on Monefy dates left out and bank dates kept, with totals and reasons, then saved; no policy, an unconnected account and a cash account unchanged; a Monefy-only account keeps nothing; a policy saved after the preview, a changed policy and a policy racing the write batch all refuse with nothing saved; a statement with only bank dates saves as before. The 128 existing history and import tests pass unchanged.
- `apps/mobile/src/features/import/__tests__/import.test.tsx`: the statement wording and the row reason.
- `npm run check`: see the pull request.

### Not done

- Changing History sources later does not look at statements already saved: the policy check (`previewHistoryPolicy`) counts Monefy and bank-sync rows only. A statement saved for a bank month that later becomes a Monefy month stays.

## 2026-12-06: Goals made, changed and deleted from Planning

On top of the statement check (PR #44). The request "Goals: make, change, delete" from my Nov 14 entries. Changed: `backend/src/api/edits.ts`, `packages/shared/src/api/index.ts` (additive types), `apps/mobile/src/features/planning/` (new `GoalSheet.tsx`, `goalEdit.ts`, `actions.ts`; `PlanningScreen.tsx`), tests and this log. No migration: the `goals` table has been there since 0001.

### API contract

- `PUT /v1/goals/:id` with `GoalSaveRequest` (`Goal` without `id`): makes or replaces the goal under the id the app chose (letters, digits, `_`, `-`, up to 100). 201 `{ goal, created: true }` when made, 200 `{ goal, created: false }` when replaced. The name is trimmed (1 to 80); `targetAmount` a whole number above 0; `currency` three capital letters; `targetDate` a real `YYYY-MM-DD` or null; `accountIds` existing accounts (duplicates dropped, at most 50); `manualProgress` 0 or more, or null; `color` a colour slot. Anything else is 400 `invalid_body`, and nothing is saved. The last save wins.
- `DELETE /v1/goals/:id`: `{ deleted: true }`, or `{ deleted: false }` when it was not there.
- Both are writes, so the maintenance switch refuses them while a backup or release runs.

### What changed in the app

- Planning: "Add a goal" under Goals, and each goal opens its sheet when tapped. The sheet has the name, what it is (savings, a purchase, pay off debt, retirement), the target in USD or INR, an optional date, the accounts that count toward it (assets first, then debts), and, with no account, the amount saved so far.
- Save sends the whole goal to `PUT /v1/goals/:id`; a new goal gets its id once per opening, so "Try again" after a lost answer sends the identical request and can't make a second goal. A refusal (including a maintenance pause) shows the Worker's words and keeps the form. Delete needs a second tap. With the sample data on screen the change stays on the phone and the sheet says so.

### Validation

- `backend/test/goals.test.ts` (15): made and made again under the same id, every field changed, deleted twice with the same answer shape, ten kinds of bad body each refused with nothing saved, a bad id, and the token.
- `apps/mobile/src/features/planning/__tests__/goals.test.tsx` (12): the form's checks and body, a goal round trip for every sample goal, colours and ids; on a stand-in Worker: one PUT with the exact body, a lost answer kept and resent identically (one goal in the end), a change sends the whole goal, delete only after the second tap, a maintenance refusal shown, nothing sent for a bad form, and sample data kept on the phone.
- Browser test on the real local Worker (`e2e/planning.spec.ts`, both widths): add, change and delete a goal through the screen, each step read back from `GET /v1/dataset`.
- `npm run check`: see the pull request.

## 2026-12-06: Bills and subscriptions by hand, and new tags

On top of goals (PR #45). The requests "Bills and subscriptions: add one by hand, or delete one" and "Tags: make a new tag" from my Nov 13 and Nov 14 entries. Changed: `backend/src/api/edits.ts`, `backend/src/ai/jobs/recurring.ts`, `backend/src/nightly/analysis.ts`, `packages/shared/src/api/index.ts` (additive types), `apps/mobile/src/features/recurring/` (new `AddRecurringSheet.tsx`, `recurringEdit.ts`; `RecurringScreen.tsx`, `actions.ts`), new `apps/mobile/src/features/tags/`, the tag lists in `features/transactions/EditTransactionSheet.tsx` and `features/rules/ActionEditor.tsx`, tests and this log. No migration.

### API contract

- `POST /v1/recurring` with `RecurringCreateRequest`: `{ id, name, kind: 'bill' | 'subscription' | 'income', frequency, expectedAmount, currency, accountId, categoryId, nextDueDate, isVariable }`. The id is the app's (letters, digits, `_`, `-`). Bills and subscriptions are below 0, income above 0. 201 `{ recurring, created: true }`; the same id again answers 200 with the saved item and `created: false`. Stored with `detectedBy: 'user'`, `status: 'active'`, no history. With an account, it is also written to the nightly name index.
- `DELETE /v1/recurring/:id`: `{ deleted }`; clears `recurring_id` on its transactions and its name-index row.
- `PUT /v1/tags/:id` with `{ name, color }`: makes or renames the tag under the app's id. 201 or 200 with `{ tag, created }`. A name already used by another tag, in any case, is 409 `tag_exists` (imports find tags by name).
- All are writes, so the maintenance switch refuses them while a backup or release runs.

### Matching a hand-made item to its transactions

Detection matched an existing item only when the cleaned names were identical, so a hand-typed "Streamflix" (`streamflix`) never met the bank's "STREAMFLIX.COM 866-555" (`streamflix com`) and a second item would appear. `runRecurringDetection` now falls back, for items with `detectedBy: 'user'`, to one in the same account and direction whose name words are all in the merchant's (`wordsWithin`), each hand-made item claimed once per run. The item keeps its name, kind, status, decision and `detectedBy`; amounts, dates and history come from the bank. The nightly step finds candidates through the name index by exact key, so it now also reads the account's hand-made items (`account_id = ? AND detected_by = 'user'`, one indexed query per series key) and passes them in. The nightly per-step query budget test still passes.

### What changed in the app

- Recurring: "Add a bill or subscription" opens a sheet with what it is (subscription, bill, income), name, amount (typed positive, signed by the kind), USD or INR, how often, an optional next date, an optional account, and whether the amount varies. The id is made once per opening; a lost answer keeps the request and "Try again" sends the same. Items you added say "Added by you." and have Delete, which needs a second tap; found ones don't, since the next run would find them again.
- Tags: the transaction edit sheet and a rule's "Add tag" action have a "New tag" field. A name that is already a tag (any case) just picks it. Otherwise the tag is made and picked; `tag_exists` from another device reloads the data and picks that tag; a lost answer can be sent again unchanged.
- With sample data on screen, both stay on the phone and say so.

### Validation

- `backend/test/recurring-tags.test.ts` (19): made and made again under the same id; matched to its bank rows by words, keeping name and kind, with one item; deleted and cleared from its transaction and the name index, the same answer twice; eleven bad bodies refused with nothing saved; tags made, renamed, a second of the same name refused, four bad bodies refused. `backend/test/nightly.test.ts`: a subscription added by hand matched by the nightly run on two nights, one item.
- App: `features/recurring/__tests__/hand.test.tsx` (8) and `features/tags/__tests__/newTag.test.tsx` (5), invented data.
- Browser tests on the real local Worker (`e2e/handmade.spec.ts`, both widths): a subscription added and deleted through Recurring, and a tag made from a transaction's edit sheet and saved on it, each read back from the Worker.
- `npm run check`: see the pull request.

### Not done

- A name with no word in common with the bank's description ("Gym" for "PLANET FITNESS") is not matched; the nightly run can then add a second item, which can be cancelled or the hand-made one deleted.
- Tags can't be deleted or merged yet.

## 2026-12-07: Audit leftovers and the import flow's empty-body check

Started from `main` at `2ab2419` (PR #46 merged). App only, plus one additive prop on a design component. Changed: `apps/mobile/src/features/import/` (`importApi.ts`, `DestinationCard.tsx`, `NewAccountForm.tsx`), `features/currency/CurrencyChip.tsx`, `features/networth/NetWorthScreen.tsx`, `design/components/Controls.tsx` (Chip passes `accessibilityActions`), `e2e/fixtures.ts`, a new test file and this log.

### What changed

- The import flow no longer sends an empty-body `POST /v1/accounts/manual` to learn whether the Worker has the route. Every Worker built since November has it, so "New account" is offered whenever a backend is set up. The browser tests no longer allow that one failed request.
- The currency chip has a screen-reader action, "Show the exchange rate", that opens the same sheet as a long press. Nothing changes on screen. On the web a keyboard still reaches the rate in Settings, Exchange rates.
- Net worth with fewer than two points in the range says "No history yet for this range..." instead of an empty chart.
- The new-account form (import, and Add an account by hand) shows its first problem only once something is filled in; the button stays disabled until the form is complete.

### Still left from the audit

- At 1280 px, screens opened from a tab have no sidebar, only Back.
- The floating + button covers the end of the last row until you scroll.
- Opening `/transactions/<id>` directly on a phone shows an empty screen behind its sheet.
- The Review swipe labels, hidden until you swipe, count as overlaps in the audit.
- The wide gap between name and percentage in the allocation list at 1280 px.

### Validation

- `features/settings/__tests__/leftovers.test.tsx` (4): the chip's action opens the rate sheet; the empty Net worth line; the form's first problem hidden until something is typed; "New account" offered with a backend and no request sent.
- `npm run check`: see the pull request.

## 2026-12-07: Dismissed alerts back, saved layouts and stored files deleted, Planning settings on the Worker

On top of the audit leftovers (PR #47). Four requests from the gap list. Changed: `backend/src/api/app.ts` (alerts list, settings schema), `backend/src/api/edits.ts`, `apps/mobile/src/features/alerts/` (new `DismissedAlerts.tsx`), `features/import/SavedLayouts.tsx` and `importApi.ts`, `features/vault/VaultFileScreen.tsx` and `vaultApi.ts`, `data/backend/settingsSync.ts`, `data/backend/__tests__/helpers.ts` (the fake Worker records the query string), tests and this log. No migration, no shared type change.

### API contract

- `GET /v1/alerts?dismissed=1`: dismissed alerts, newest dismissal first, at most 100. Without the parameter, unchanged.
- `POST /v1/alerts/:id/restore`: `{ ok: true }`, the alert is undismissed; 404 for an unknown id. Twice changes nothing.
- `DELETE /v1/import-mappings/:signature`: `{ deleted }`, false when it was gone.
- `DELETE /v1/vault/:id`: deletes one stored copy (the import record) and its original in R2, `{ deleted: true }`. 409 `import_in_use` while the import is saved (or being saved): undo it first. 404 when gone. The record goes first and the original only when no other record uses its key, so a backup never sees a record without its original.
- `PATCH /v1/settings` takes `flexBudgeting`, `defaultRollover` and `planning` (the app's planning object with `volatility`; ages whole numbers 0 to 120, rates 0 to 1, money whole minor units 0 or more). `GET /v1/settings` and the dataset return what was saved.

### What changed in the app

- Alerts: "Show dismissed alerts" at the bottom lists them, each with "Bring back". The store forgets the session's own dismissal of that alert, so it shows again at once.
- File layouts: each layout has Delete (a second tap confirms; the next file with those columns asks for them again). A refusal says why and keeps it.
- Stored file: Delete this file, when no copy of it is a saved import (otherwise it says to undo the import first). Every stored copy is deleted, then back to the list; a copy already gone counts as deleted.
- Settings: `flexBudgeting`, `defaultRollover` and `planning` are sent with the other Worker settings and read from it, so a second device gets them. A Worker from before this change refuses the whole save with "Unrecognized key"; the app then keeps those three on the phone for that backend until the app restarts and sends the rest at once, with no error banner.

### Defaults chosen

- Planning a phone already had before this change is sent the next time it is changed, not on its own.
- Deleting a stored file deletes every stored copy of the same file (same SHA-256), as the Stored statements list shows them as one file.

### Validation

- `backend/test/small-routes.test.ts` (10): a layout deleted twice; a never-saved file deleted with its original; a saved one refused, then deleted after undo; dismissed alerts listed and one brought back; Planning, flex and rollover saved and read back; five bad Planning bodies refused.
- App: two dismissed-alert tests, three stored-file deletion tests, two saved-layout deletion tests, three settings sync tests (sent, read from another phone, an older Worker), one updated diff test.
- `npm run check`: see the pull request.

## 2026-12-07: Merging categories, deleting and merging tags

On top of PR #48. The last of the "needs a route" items for categories and tags. Changed: new `backend/src/services/merge.ts`, `backend/src/api/edits.ts`, `packages/shared/src/api/index.ts` (additive types), `apps/mobile/src/features/categories/` (`CategorySheet.tsx`, `CategoriesScreen.tsx`, `actions.ts`, `categoriesApi.ts`), new `features/tags/TagsSection.tsx`, `features/tags/actions.ts`, tests and this log. No migration.

### API contract

- `POST /v1/categories/:id/merge` with `{ into }`: in one D1 batch, moves everything that points at the category to `into` (transactions and split parts, budgets, rule conditions and `set_category` actions, bills and subscriptions, merchants' default category, the AI's learned examples, receipt line items), then deletes it. A month with a budget in both, in one currency, is added up; a budget in another currency than the target's that month is dropped and counted. Answers `CategoryMergeResponse` with counts. 400 `merge_same`, `merge_target` (no such target) or `merge_kind` (expense, income and transfer don't mix); 404 when the category is gone. Nothing changes on a refusal.
- `DELETE /v1/tags/:id`: takes the tag off every transaction and out of every rule's "Add tag" actions; a rule left with no action is turned off, not deleted. `{ deleted, transactions, rules }`, `deleted: false` when it was gone.
- `POST /v1/tags/:id/merge` with `{ into }`: the same, putting `into` in its place once. `{ merged: true, transactions, rules }`; 400 `merge_same` or `merge_target`, 404 when gone.

### What changed in the app

- Category sheet: "Merge into another category" lists active categories of the same kind; pick one, then a second tap merges. The Categories screen then says what moved. The intro text no longer says merging is impossible.
- Categories screen, "Tags": every tag, a "New tag" field, and a sheet per tag to rename it (refusing a name another tag has, in any case), merge it into another, or delete it; each needs a second tap except renaming. The data is loaded again after each.

### Defaults chosen

- Only categories of the same kind merge, so a merge can never move spending into income.
- A month where both categories have a budget in different currencies keeps the target's; the other is dropped and the app says how many.
- A rule left with no action after a tag is deleted is turned off, so its conditions stay visible.

### Validation

- `backend/test/merge.test.ts` (8): a merge moving transactions, three budget cases, a rule's condition list and action, a bill, a merchant, a learned example and one receipt line item, then the category gone; four refusals changing nothing; a tag deleted from transactions and rules (one rule turned off), deleted twice; a tag merged once per transaction and rule; three tag refusals.
- App, in `features/categories/__tests__/categoriesScreen.test.tsx`: merge targets offered, the second tap, the summary line, a refusal; a tag deleted, merged and renamed (a name in use refused).
- `npm run check`: see the pull request.

### Not done

- A later Monefy import can make a category with the merged one's name again (Monefy's categories are matched by name).

## 2026-12-07: Connected assistants listed and removed, and a receipt's likely purchases later

On top of PR #49. The last two "needs a route" items: listing or deleting MCP clients, and reading a receipt's candidates after the upload. Changed: `backend/src/api/edits.ts`, `backend/src/receipts/service.ts` (`receiptCandidates`), `packages/shared/src/api/index.ts` (additive types), new `apps/mobile/src/features/assistants/ConnectedAssistants.tsx` (on Connect an assistant), new `features/transactions/receiptCandidates.ts`, `ReceiptsToAttachScreen.tsx`, tests and this log. No migration.

### API contract

- `GET /v1/mcp/clients`: every OAuth client registered with the MCP server (by Claude and Perplexity themselves, or by hand), with `name`, `redirectHosts`, `registeredAt`, and from the owner's grants `connected`, `connectedAt` and `scopes`. Up to 1,000 clients and 1,000 grants are read.
- `DELETE /v1/mcp/clients/:id`: `deleteClient` from the OAuth library, which revokes its grants and tokens; an access token it already holds stays valid until it expires (one hour, `accessTokenTTL`). `{ deleted }`, false when it was not there.
- `GET /v1/receipts/:id/candidates`: the transactions the upload's scoring picks (`scoreReceiptMatches`: same amount or amount plus a tip at a restaurant, within 3 days, merchant name), best first, at most 5, as `ReceiptMatch`. Nothing changes: no auto-attach, no status. None once the receipt is attached. 404 for an unknown receipt.

### What changed in the app

- Connect an assistant: "Connected assistants" lists each one with whether it is allowed in, since when and with which scopes, and Remove (a second tap confirms, saying a token it holds works up to an hour more).
- Receipts to attach: when a receipt opens, the Worker's picks are read and listed first with its reason ("Likely: same amount, same day"). With a search typed, or if the Worker can't answer, the list is the phone's own as before.

### Validation

- `backend/test/mcp.test.ts`: after the real OAuth flow (registration, consent, PKCE token), the new assistant is listed as allowed with `read` and `write`, removed, gone from the list, and removed again answers `deleted: false`. `backend/test/receipts.test.ts`: two equal candidates read again after the upload, the receipt unchanged; 404 for an unknown one.
- App: `features/assistants/__tests__/connected.test.tsx` (3) and two receipt tests (picks first with the reason, only GETs sent; the phone's list when the Worker fails).
- `npm run check`: see the pull request.

## 2026-12-07: On-chain wallets linked from the app

On top of PR #50. The first connector of the brief's "build next" list to get a link route, picked because it needs no sign-up. The adapter (`connectors/src/adapters/onchain`) was already there with tests. Changed: `backend/src/api/link.ts`, `backend/src/link/service.ts` (`onchain` in `LINKABLE`), `packages/shared/src/api/link.ts` (`OnchainLinkRequest`), new `apps/mobile/src/features/link/OnchainFlow.tsx`, `ConnectorLinkScreen.tsx`, `LinkHomeScreen.tsx`, `linkApi.ts`, tests, `docs/setup.md` and this log. No migration.

### API contract

- `POST /v1/link/onchain` with `{ chain: 'bitcoin' | 'evm' | 'solana' | 'polkadot' | 'cosmos', address, name?, connectionId? }`. The address is checked for its chain's shape only (400 `link_input` otherwise); nothing is fetched while linking. The settings are saved as the connection's credentials (`ONCHAIN_CHAIN`, `ONCHAIN_ADDRESS`, `ONCHAIN_NAME`), and the connection is named `name` or "<Chain> wallet". The same chain and address twice is 409 `already_linked`; with `connectionId` it replaces that connection's address (a repair). Answers `LinkDoneResponse`, 201.
- `GET /v1/link/options` now lists `onchain` under crypto, after Coinbase and WazirX (the registry's order).
- Syncs use the existing adapter: one USD crypto account per address, the native coin (and Ethereum tokens Blockscout prices) as holdings, transfers in and out as activities, the first balance as an opening lot. EVM is Ethereum mainnet only from the app.

### Validation

- `backend/test/link.test.ts`: an invented Bitcoin address linked with its name, its credentials saved, the same address refused, and its first sync through `POST /v1/connections/:id/sync` against stand-in mempool.space and CoinGecko answers giving a 0.05 BTC holding with only GETs sent; a wrong-shape address refused; a repair keeping the connection. The link options test lists `onchain`.
- App: two tests in `features/link/__tests__/link.test.tsx` (the exact request, a refusal shown).
- `npm run check`: see the pull request.
- No real address or provider was used.

## 2026-12-07: Kraken, Binance, CoinStats, Wise and IBKR Flex linked from the app

On top of PR #51. Their adapters were already there with tests; the app had no way to link them. Changed: new `backend/src/link/keys.ts` (one table of key connectors), `backend/src/api/link.ts`, `backend/src/link/service.ts`, `packages/shared/src/api/link.ts` (`KeyConnectorId`, `KeyLinkRequest` widened), `connectors/src/adapters/{ibkr_flex,coinstats}/index.ts` (key checks), `apps/mobile/src/features/link/{KeysFlow,ConnectorLinkScreen,LinkHomeScreen}.tsx`, tests, `docs/setup.md` and this log. No migration.

### API contract

- `POST /v1/link/keys` takes `connectorId` of `coinbase`, `wazirx`, `kraken`, `binance`, `coinstats`, `wise` or `ibkr_flex`, with `apiKey`, `apiSecret` (the key's secret; CoinStats: the portfolio ID; IBKR: the Flex query ID; Wise: none) and, for Binance only and required there, `site: 'us' | 'global'`. Each is saved under the names its adapter reads (`KRAKEN_API_KEY`/`KRAKEN_API_SECRET`, `BINANCE_API_KEY`/`BINANCE_API_SECRET`/`BINANCE_BASE_URL`, `COINSTATS_API_KEY`/`COINSTATS_PORTFOLIO_ID`, `WISE_API_TOKEN`, `IBKR_FLEX_TOKEN`/`IBKR_FLEX_QUERY_ID`). A missing or wrong-shape second part (a query ID that is not a number, for one) is 400 `link_input` before the provider is asked. A key the provider refuses is 400 `link_input` naming the provider; nothing is saved and no slot is used. Binance keeps its site, so a repair can move a key between Binance.US and Binance.com.
- Key checks: IBKR Flex gained a `probe` that sends only `SendRequest` (the statement it starts is never downloaded); CoinStats' probe now reads one coin of the portfolio, so a wrong portfolio ID is caught at link time.
- `GET /v1/link/options`: crypto adds Kraken, Binance and CoinStats in the registry's order; Wise comes after the bank aggregators and IBKR Flex after the brokerage ones. Neither joins `LINK_ORDER`, which picks a connector for a new bank or brokerage login.

### What changed in the app

- Add account: the bank section is "Banks and cards" and ends with Wise; brokerages end with Interactive Brokers Flex; crypto lists Kraken, Binance and CoinStats.
- The key screen has each provider's steps and field names, a Binance.US / Binance.com choice for Binance, a single hidden field for a Wise token, and waits for a numeric IBKR query ID.

### Validation

- `backend/test/link.test.ts` (4 new): every new connector saved with the names its adapter reads after one check call each; missing or wrong second parts refused with no provider call; refusals from IBKR (Flex code 1012), Wise (401) and Binance.com (-2015) save nothing; a Binance repair moving the key to Binance.com keeps the connection and the slot count.
- `connectors/test/{ibkr_flex,coinstats}.test.ts`: the new checks (healthy, repair, busy).
- App: three tests in `features/link/__tests__/link.test.tsx` (Binance site sent, Wise token alone and hidden, IBKR query ID gating and a refusal shown).
- `npm run check`: see the pull request.
- No real key or provider was used.

## 2026-12-07: Status and updates (versions, a newer APK, unreleased Worker commits, scheduled work)

On top of PR #52. Two of the "needs a route" gaps from block S: the status panel and update notices. Changed: new `backend/src/services/status.ts` and `GET /v1/status` in `backend/src/api/app.ts`, `packages/shared/src/api/index.ts` (`WorkerStatusResponse`), new `apps/mobile/src/features/status/`, `src/app/status/index.tsx`, `features/settings/sections/StatusSection.tsx` and one line in `SettingsScreen.tsx`, `.github/workflows/android.yml` and `deploy-worker.yml` (one env line each), tests, `docs/setup.md` and this log. No migration.

### API contract

- `GET /v1/status` (behind the token): `{ release, now, nightly: { day, phase, running }, rates: { newestDate, asOf } }`. `release` is `RELEASE_COMMIT`. The night jobs' place is read from `nightly_state` (its `day` and `phase`; `running` while a lease is held). Rates are the newest `date` and `as_of` in `fx_rates`. Nothing is written and no table is added.

### Builds

- The Android workflow sets `EXPO_PUBLIC_BUILD_COMMIT` for the whole job (the pull request's head commit on a PR build, else the pushed commit); Deploy sets it for the web export. A commit id is public. The app reads it as `BUILD_COMMIT` in `features/status/updates.ts`.

### What changed in the app

- Settings, Status, "Status and updates" (`/status`): which commit the Worker runs and which this app is from; whether a newer APK has been built from main (GitHub's public API: the newest successful `android.yml` push run on main, then a compare against this app's commit; "behind" or "identical" means this app is current) with a button to the build and the steps; whether main has commits the Worker doesn't run (compare from the Worker's release to main) with a link to them and the Deploy steps; on the web, "Reload" when the page is older than the Worker. Below, the night jobs (finished, at a step, running, or stuck for more than two days), the newest exchange rate (a warning after four days) and the logins by health with the newest sync.
- GitHub is asked at most three times each time the screen opens or Check again is pressed, with no token. If GitHub can't be reached or refuses (its limit is 60 calls an hour without sign-in), the screen says it could not check.

### Validation

- `backend/test/status.test.ts` (3): a new database (nothing run, no rates), the night jobs at a step while a lease is held and then done, the newest rate, and the token required.
- App: `features/status/__tests__/updates.test.ts` (8: newer APK and unreleased commits with no token sent, current, a pull-request build, no commit, GitHub unreachable or rate-limited, an unknown commit, the web) and `statusScreen.test.tsx` (4).
- `npm run check`: see the pull request.

## 2026-12-07: Layout leftovers from the screen check

On top of PR #53. Four of the five items "Still left from the audit". Changed: new `apps/mobile/src/navigation/Sidebar.tsx` and `PushedSidebar.tsx`, `navigation/TabBar.tsx` (uses `Sidebar`), `src/app/_layout.tsx` (the sidebar beside the root stack), `features/transactions/{TransactionRoute,TransactionsScreen,SwipeableReviewRow}.tsx`, `features/networth/InvestmentsScreen.tsx`, tests and this log. No backend change.

### What changed

- At desktop width (`breakpoints.md` and up), screens opened from a tab (Investments, Import, Link, Categories, History sources, a transaction, and the rest) have the same sidebar as the tabs, with their tab marked (Investments under Net worth, Link and Import under Accounts, History, Assistants, Status, Categories and Rules under Settings). A sidebar button closes every opened screen and goes to that tab (`router.dismissAll()`, then `navigate`); a screen opened by its address has nothing under it, so it is replaced. The tabs keep drawing their own sidebar, so tab switching is unchanged. Phones have no sidebar.
- `/transactions/<id>` has the Transactions list behind the sheet, so opening the address directly no longer shows an empty page. Closing works as before (back, or Transactions when there is nothing to go back to). A transaction that isn't there still says "Transaction not found".
- Review: the "Reviewed" and "Skip" panels under each row fade in with the swipe (opacity follows its progress) and are hidden from screen readers, so a resting row has nothing under it. The row's own actions say the same.
- Investments: the allocation legend sits side by side at desktop width (dot, name, share), instead of a full-width list with the share at the far edge. Phones keep the list with the share on the right.

### Left

- The floating + button covers the end of the bottom row until you scroll, as floating buttons do; the list scrolls clear of it.

### Validation

- In a browser (Playwright on the web build, sample data): at 1280 px Investments has the sidebar with Net worth marked; Budgets from it closes Investments and shows one sidebar; Investments opened by its address, then Accounts, lands on Accounts; at 390 px no sidebar; `/transactions/txn_tandoori` shows the list behind the sheet; all 54 swipe labels on Review are hidden at rest; the allocation legend is one line at 1280 px and full-width rows at 390 px. No page errors.
- App: `navigation/__tests__/sidebar.test.tsx` (4) and two tests in `features/transactions/__tests__/cashDelete.test.tsx` (the list behind the sheet, not found).
- `npm run check`: see the pull request.

## 2026-12-11: The app side of Codex's PRs #55 to #65

Started from `main` at `c2956bc` on `claude/youthful-hawking-dprzmr`. Codex merged eleven backend changes after my last entry; this adopts every one that asked for app work. Changed: `apps/mobile/` (link, import, currency, history, vault, settings, data/backend), additive types in `packages/shared/src/api/{index,link}.ts`, and this log. No backend, connector, workflow, dependency or lockfile changes.

### What changed

- Sophtron waits (#65): `BackendError` gains `retryAfterMs`, read from `Retry-After` on a 429 (whole seconds; anything else is ignored). The poller waits that long, at least the normal 3 seconds and at most 2 minutes; with no header it keeps the old 15 seconds.
- SnapTrade (#64): `GET /v1/link/snaptrade/:linkId` is read. On the web the app reads it every 3 seconds while the SnapTrade tab is open and finishes by itself once it says `returned`, or takes the saved result when it says `done`; Done stays as a fallback. After a lost completion answer the saved result is read before anything else, so a saved repair goes on with no reload and no second POST. `result_unavailable` (from the status or a 409 from the POST) reloads Accounts and offers no retry. An older Worker (404 on the status route) gets the old behaviour.
- Exchange rates (#60): Settings, Exchange rates has "Past rates checked each night", one line per currency in use (USD left out), from `GET /v1/fx/backfill/progress?quotes=...` (at most 32 codes). Nothing is shown with sample data or for a Worker without the route.
- History sources (#54): a saved bank statement in Monefy dates now names its file ("from the statement \"savings-may.ofx\"") and says to keep the month with the bank or undo the whole import.
- Stored statements (#63): the explanation says imported files stay after undo, and a preview is kept 30 days.
- Import, same purchase (#57): each possible duplicate has "Same purchase: copy details" (one button per saved match when there are several). It asks `POST /v1/imports/:id/duplicate-metadata/preview` and shows a switch for the note and one for the category, each only when the Worker says it is available. The commit sends `mergeLines`. These rows count as "same as saved ones, details copied", not as new rows. With nothing to copy, or both switches off, the row still needs an answer. `invalid_import_merge` clears those answers and says so. A new preview never carries a merge answer over. The result says how many got notes or categories; undo says how many were put back and how many kept their newer edits.
- Import, Monefy transfers (#58): rows in `monefyTransfers` are marked Transfer, a line says how many transfers will be saved and linked, and leaving out either side (unticking, skipping a duplicate, leaving out its account) leaves out both. Transfer sides are not offered "same purchase". Split-currency sources ("Wallet (USD)") already worked through the existing per-source mapping.
- Attach a login to accounts you have (#56): Link SimpleFIN and Link Sophtron have "Attach to accounts I already have". On, the link is sent with `reviewAccounts: true` and, before the first sync, a step lists each bank account the login found: New account, or one of the Worker's candidates with a start date (default the candidate's `earliestSyncFrom`, else today). The app checks the date format, the earliest date, each of your accounts picked once and the limit of 20. Commit errors: `account_mapping_changed` and `history_policy_changed` read the list again and keep picks that still fit; no answer or a 5xx offers Try again with the identical body; `account_mapping_history_conflict` and `invalid_account_mapping` say why; `account_mapping_unavailable` offers to go on to the sync. Accounts, Connectors reads `GET /v1/connections` and shows "Choose accounts" for a login whose review is waiting (also after Sync now answers `skippedBecause: 'account_mapping'`); it opens `/link/<connector>?connectionId=...&review=1`.

Shared types added: `SnaptradeLinkStatus`, `FxBackfillProgressResponse`, `FxBackfillQuoteProgress`, `ImportMonefyAccount`, `ImportMonefyTransfer`, `ImportMergedRow`, `DuplicateMetadataRequest`, `DuplicateMetadataPreview`, `ImportMergeLine`, the `AccountMapping*` types and `ConnectionsListResponse`; optional fields on `ImportPreview`, `ImportCommitRequest`, `ImportCommitResult`, `ImportUndoResult`, `SimplefinLinkRequest`, `SophtronStartRequest` and `ConnectionSyncResponse`; three import error codes.

### Defaults chosen

- "Attach to accounts I already have" starts on when you have a visible bank, card, loan or mortgage account with no login, else off.
- The SnapTrade status is read for up to about 15 minutes on the web, then Done is left to you.
- A Retry-After longer than 2 minutes is capped at 2 minutes; a 0 means the normal 3-second pace.
- "Same purchase" turns on every part the Worker says is available; you can turn either off.
- The nightly rate line is hidden when the Worker can't answer, rather than showing an error under the rate ranges.

### Validation

- `npm run check` passed: typecheck, lint, format and **2,085 tests** (shared 147, connectors 388, backend 569, deployment and recovery 62, mobile 919). ESLint needed `NODE_OPTIONS=--max-old-space-size=8192`, as before.
- New mobile tests, invented data only: `data/backend/__tests__/retryAfter.test.ts` (3), `link/__tests__/accountMapping.test.tsx` (9), 10 more in `link/__tests__/linkRecovery.test.tsx` (Retry-After and SnapTrade status), 4 in `currency/__tests__/rateRanges.test.tsx`, 5 in `import/__tests__/import.test.tsx` and 4 in `importFlow.test.ts`, one more case in `history/__tests__/historyScreens.test.tsx`.
- **No browser run against a local Worker and no Android device or emulator in this session.**

### Still open

- From the brief, marked later: gift cards and passes, Amazon and Target orders, the iOS build.
- Codex's own open items (WazirX history paging, quote-only Coinbase fills, cross-currency Monefy transfers) need no app change until their contracts land.

## 2026-12-12: Lunch Flow and ten more key links from the app

Started from main at `0974262` (PR #66 merged). The adapters were already there with tests; the app had no way to link them. Changed: `backend/src/link/{keys,service}.ts`, `backend/src/sync/secrets.ts`, `packages/shared/src/api/link.ts` (`KeyConnectorId` widened), `connectors/src/adapters/akahu/index.ts`, `connectors/README.md`, `apps/mobile/src/features/link/{KeysFlow,LinkHomeScreen,ConnectorLinkScreen}.tsx`, tests, `docs/setup.md` and this log. No migration.

### API contract

- `POST /v1/link/keys` also takes `lunch_flow`, `trading212`, `questrade`, `indexa`, `coinspot`, `akahu`, `up`, `redbark`, `monobank` and `fio`. Each is saved under the names its adapter reads: `LUNCHFLOW_API_KEY`, `T212_API_KEY`/`T212_API_SECRET`, `QUESTRADE_REFRESH_TOKEN`, `INDEXA_API_TOKEN`, `COINSPOT_API_KEY`/`COINSPOT_API_SECRET`, `AKAHU_USER_TOKEN` (apiKey) with `AKAHU_APP_TOKEN` (apiSecret), `UP_ACCESS_TOKEN`, `REDBARK_API_KEY`, `MONOBANK_TOKEN`, `FIO_TOKEN`.
- Questrade, Monobank and Fio are saved without a provider call (`skipCheck` in `keys.ts`): a check would spend Questrade's one-use refresh token, and Monobank and Fio answer once a minute or once every 30 seconds, which the first sync needs. Their first sync is the check; a refused token leaves the connection needing repair. The others are checked with their adapter's probe first, as before.
- Akahu's app token is now per login, not a Worker secret: `akahu` left `WORKER_SECRETS_BY_CONNECTOR`, and the adapter reads `AKAHU_APP_TOKEN` as a login credential (missing means repair). The deploy never copied that Worker secret, so Akahu could not have been set up before.
- `GET /v1/link/options`: bank adds `akahu`, `up`, `redbark`, `monobank`, `fio` after `wise`, then `lunch_flow` (LINK_ORDER.paidFallback); brokerage adds `trading212`, `questrade`, `indexa` after `ibkr_flex`; crypto now includes `coinspot` (already in LINK_ORDER.crypto). A paid connector is no longer reported as "No free slots left" (Lunch Flow has 0 of 0 free slots).

### What changed in the app

- Add account: connectors whose registry regions include none of US, IN or Global (Akahu, Up, Redbark, Monobank, Fio, Trading 212, Questrade, Indexa, CoinSpot) move to a last section, Other countries, each with its country in the note. Lunch Flow stays under Banks and cards with a "Paid" note. "Try first" goes only to a connector in LINK_ORDER for that section, never to a direct or paid link. An empty section is not shown.
- The key screen has steps for each provider. Single tokens are one hidden field; Akahu takes both tokens, hidden. For Questrade, Monobank and Fio the button says Save and a caption says the first sync checks the token.

### Validation

- `backend/test/link.test.ts` (5 new, 1 updated): every new connector saved with the names its adapter reads after one probe each; Questrade, Monobank and Fio saved with no provider call; Akahu's missing app token and an Akahu refusal save nothing; Lunch Flow and Akahu offered with no Worker secrets, also after a Lunch Flow login; an Akahu login's first sync sends its own app token in `X-Akahu-Id` and leaves the connection healthy with two accounts.
- App: 3 new tests in `features/link/__tests__/link.test.tsx` (Other countries section and "Try first", Akahu's two hidden tokens, Monobank's Save and caption).
- `npm run check`: see the pull request.
- No real key or provider was used. The provider steps in the key screen and setup guide were written from the providers' public descriptions, not checked against their current screens.

## 2026-12-12: First release with migrations merged since the last one

Started from main at `455acfe` on `claude/first-release-pending-migrations`. Sankar asked me to make this change because Codex isn't available to them now; it touches `backend/recovery/` and `.github/workflows/`, which are Codex's, on their explicit request. Changed: new `backend/recovery/source.ts` and `backend/recovery/test/source.test.ts`, `backend/recovery/operations.ts` (bootstrap only), `.github/workflows/deploy-worker.yml` (bootstrap job only), `docs/setup.md` section 6, `docs/handoff/production-backup-rollout.md` step 3 and this log. No migration, no Worker or app change.

### The problem

Production last deployed on 2026-11-16 from `3f0e162`, before the maintenance gate (#40) and with migrations up to 0012. Main has 0013 to 0016 since. The first-install run refused any pending migration ("First maintenance installation requires no pending D1 migrations."), because it deploys code with no migration step. A normal release refused without the gate. Neither path could run.

### What changed

- First install (`bootstrap`) still applies no migration. When production's `d1_migrations` journal equals main's migrations it deploys main, as before. When main has more, the journal must be an exact prefix of main's list; it then walks main's first-parent history (`git rev-list --first-parent`, at most 2,000 commits) to the newest commit whose migrations equal the journal, requires that commit's `backend/src/maintenance.ts` and `backend/wrangler.toml` to equal main's, checks it out as a worktree under the private runner root, runs `npm ci` there privately and deploys it with `RELEASE_COMMIT` and the Wrangler tag set to that commit. It reports the commit and the pending migrations. Anything else stops before Cloudflare is touched beyond the existing operator secret.
- For today's production this selects `394adb1` (PR #55, 2026-12-09), the last main commit before 0013. Its maintenance gate, wrangler.toml, deploy and recovery code are identical to main's; `npm ci` and `wrangler deploy --dry-run` succeed on it.
- The bootstrap job checks out full history (`fetch-depth: 0`) and its timeout is 30 minutes for the second `npm ci`.
- The next normal release already handles an older deployed release: `release-backup` reads the served release, checks it is an ancestor of main, backs up against production's own journal, and after approval the Worker job applies 0013 to 0016, deploys main and `release-resume` activates main's release. The docs now say to run that release next instead of the standalone backup (which only accepts a Worker deployed from the exact main commit).

### Validation

- `recovery/test/source.test.ts` (6, invented repository): main itself when nothing is pending; the newest matching commit with pending migrations listed; first-parent only across a merge; refusal on a changed gate, on a journal that isn't a prefix of main's, and when no commit matches.
- The selection run against this repository's history with the 0001 to 0012 journal returned `394adb1` and pending 0013 to 0016.
- `npm run check`: see the pull request. No Cloudflare account or production call was used.

## 2026-12-13: The app side of Codex's PRs #68, #69 and #71 to #75

Started from main at `04c74a6` on `claude/app-side-codex-68-75`. App and shared types only: no Worker, connector, migration or workflow change. Contracts are the ones in `codex-log.md` for those PRs.

### What changed

- Ask AI sends up to five earlier question and answer pairs (`history`, oldest first, at most 8,000 characters, older pairs dropped first). "New conversation" clears them. An AI job that is already running (409 `ai_job_in_progress`) shows as running, not failed.
- Receipts: an unread receipt (failed, or saved with nothing read) offers "Read again" (`POST /v1/receipts/:id/retry`), on its page and on the attach sheet. A receipt that replaces another on the same purchase sends the old one back to review in the app's copy, as the Worker does. Uploads carry an `idempotencyKey` and a lost answer is sent once more with it.
- Paged lists: the vault, imports, alerts and dismissed alerts load older pages with "Show older" (`cursor`/`nextCursor`). The fixed limits in the text are gone.
- Categories: groups can be added, renamed, moved and removed when empty. A category's colour and icon can change, it can move to another group (with its kind when the group's kind differs) and an unused one can be deleted. Up and down now send one reorder of the whole group (`POST /v1/category-groups/:id/reorder`); a 409 reloads.
- Accounts: the edit sheet sets, changes or clears the opening balance, and makes a visible cash wallet the default for its currency (`isDefaultCash: true`; the accounts are read again). A Zerodha-linked INR brokerage account offers "Import past trades": the Console tradebook CSV is previewed, then sent again with the preview's token. A lost answer or 409 `tradebook_changed` previews again; nothing is saved twice by itself.
- Cash: entries and new cash accounts carry an `idempotencyKey` and a lost answer is sent once more with it. The cash account sheet keeps one key while the details stay the same. Editing a hand-entered cash amount reads the accounts again, says the wallet moves with it, and words 409 `cash_balance_unknown`, `cash_balance_overflow` and `account_changed`.
- Rules: Save first asks the Worker for a preview (`/v1/rules/preview` or `/v1/rules/:id/preview`) and shows the counts and up to ten examples. "Save and apply" sends the preview token; "Save for new only" adds `?apply=false`. A 409 `rule_preview_changed` shows a new preview. Changing the rule on screen drops the old preview. The learned-rule note no longer says a correction rewrites it.
- FX refresh words each source from `sources` and counts a refresh that changed nothing as working; 503 `fx_refresh_failed` says neither source worked.
- Sophtron start and each answer, and new MCP clients, carry an `idempotencyKey`; a lost answer is sent once more. A replayed MCP client says its secret can't be shown again.
- Sync already continues while `more: true`, whatever `remaining` says; unchanged.

### Validation

- New and updated tests in ask, aiJobs, receiptRetry, vault, alerts, import, categories, categoriesScreen, accountEdit, accountEditSheet, tradebook, rulesScreen and exchangeRates. All data is invented.
- `npm run check`: see the pull request. Nothing was run against a real Worker or provider.

## 2026-12-13: Billionaire on the iPhone and iPad home screen

The plan's iOS item offers two routes: a web app on the home screen at no cost, or a native build that needs an Apple Developer account. This adds the first one. The second waits on Sankar deciding whether to pay for the developer account.

- `apps/mobile/public/index.html` replaces Expo's default page template for the single-page web build. It adds the Apple home-screen tags (full screen, title, translucent status bar, touch icon), a link to the web manifest and `viewport-fit=cover`. Unistyles reports zero safe-area insets on the web, so `#root` pads itself with `env(safe-area-inset-*)`; those are zero in a normal browser tab.
- `public/manifest.webmanifest` and three icons (180, 192 and 512 pixels) are resized copies of `assets/images/icon.png`. `app.json` gains the web name, description and theme colour.
- Settings gains an "iPhone and iPad" section on the web build only (`InstallSection`, helpers in `features/settings/install.ts`). In Safari on an iPhone or iPad it lists the Add to Home Screen steps, and in another iOS browser it says to open Safari. From the home screen it says it's running there. It points out that the home-screen app keeps its own storage, so the backend address and token go in again once.
- Defaults: the status bar text is white (Apple reads that tag once at launch, so it can't follow the light looks). iPads in desktop mode are spotted by a Mac platform with a touch screen.
- No backend change. Cloudflare Pages already serves the web build, so the next Deploy to Cloudflare publishes this.

## 2026-12-13: Server requests for gift cards and passes, and for Amazon and Target orders

Sankar asked for the plan's remaining items to be built while they're away. Two of them, gift cards and passes, and Amazon and Target order sync (brief: "Later: gift cards and passes, Amazon/Target Chrome extension, iOS"; addendum: "Later (don't build today)"), need Worker routes and tables, and `backend/` is Codex's. Screens are built only on merged routes, so these are requests. The iOS home-screen web app went in as PR #77 (merged). A native iOS build needs an Apple Developer account, which is Sankar's decision.

### For Codex: gift cards and passes

What Sankar wants (addendum): balance, barcode or QR image, expiry, camera scan. A proposal; change names freely and write the contract back.

- A `passes` table: `id`, `kind` (`gift_card` | `membership` | `loyalty` | `ticket` | `other`), `name`, `merchant` (nullable), `balanceMinor` and `currency` (both nullable; only gift cards need them), `code` (the barcode's text, nullable), `codeFormat` (`qr` | `code128` | `ean13` | `upca` | `pdf417` | `aztec` | `datamatrix` | `none`), `expiresOn` (`LocalDate`, nullable), `notes`, `archived`, `createdAt`, `updatedAt`.
- No PIN or security code in this version. A gift card PIN spends the card's money, so it should only be stored if Sankar asks, and then the way other secrets are stored.
- Routes, all under the existing bearer token:
  - `GET /v1/passes?archived=false` returns `{ passes: Pass[] }`.
  - `POST /v1/passes` with `idempotencyKey` (same rules as `POST /v1/cash`), returns `{ pass, replayed? }`.
  - `PATCH /v1/passes/:id` for any field above; `DELETE /v1/passes/:id`.
  - `POST /v1/passes/:id/photo` (multipart, same size and type limits as receipts) stores a front photo in R2; `GET` returns it; `DELETE` removes it.
  - `POST /v1/passes/:id/balance` with `{ deltaMinor, date, note?, transactionId?, idempotencyKey }` records a spend or top-up, returns the pass and `{ entries }`; `GET /v1/passes/:id/balance` lists entries. A negative balance is rejected with 409 `pass_balance_negative`.
- Backup and restore should include the table and the photos, like receipts.
- Optional later: a gift card's value in net worth as a cash-like asset, behind a money policy defaulting to off.

App side (Claude, once merged): a Passes screen under Accounts, an add sheet that scans a barcode or QR with the camera (`expo-camera`), shows the code full screen at full brightness for the cashier, balance entries, and an expiry reminder in Alerts.

### For Codex: Amazon and Target orders

Plan: a desktop Chrome extension reads order history, sends orders to the Worker, the Worker matches them to card transactions, and an order can split its transaction by item.

- An `orders` table (`source` `amazon` | `target`, `externalOrderId` unique per source, `orderedOn`, `totalMinor`, `currency`, `items` JSON of `{ title, quantity, priceMinor }`, `shipments` JSON of `{ chargedOn, amountMinor }` where the shop shows charges per shipment, `matchedTransactionIds`, `status` `matched` | `ambiguous` | `unmatched` | `dismissed`).
- `POST /v1/orders/import` with `{ source, orders }`, idempotent on `externalOrderId` (a repeat updates, never duplicates). Returns counts of new, updated, matched, ambiguous and unmatched.
- Matching after every import and every sync: a card or bank transaction whose merchant looks like the source, amount equal to the order or to one shipment charge, dated within 7 days after the order; several candidates make it `ambiguous`. Never re-match a confirmed pair.
- `GET /v1/orders?status=` (paged like the other lists), `POST /v1/orders/:id/match` with `{ transactionId }`, `POST /v1/orders/:id/dismiss`.
- `POST /v1/orders/:id/apply` splits the matched transaction by item using the existing split rules (tax and shipping spread over items in proportion, remainder on the largest item), and sets each line's note to the item title. Undo uses the existing split undo.
- The extension needs a token that can only call `POST /v1/orders/import`, so a stolen browser profile can't read the rest. A scoped token type on the Worker would do.

Extension side (Claude, once merged and once Sankar says a new top-level `extensions/` folder is fine): Manifest V3, reads the order history pages while Sankar is signed in, sends only order data, never card numbers or addresses. It can only be tested against their own Amazon and Target accounts, so its first run needs them at a desktop.

## 2026-12-14: Mark all reviewed

The review queue has a "Mark all N reviewed" button under its banner. The first tap asks once more and fixes the list; the second marks exactly those transactions. There is no bulk route, so with a backend the app sends `POST /v1/transactions/:id/review` for each one, four at a time (`markAllReviewed` in `features/transactions/actions.ts`). A failed save puts back only that transaction (if nothing changed it since) and the banner says how many were not saved. Tests: `features/transactions/__tests__/markAllReviewed.test.tsx`.

Optional for Codex, not needed: a `POST /v1/transactions/review` taking `{ ids, reviewed }` would turn a long queue into one request. The app works without it.

## 2026-12-14: Amazon orders, v1 by file import (backend and app)

Sankar asked for order sync to be built now without waiting for Codex, so this entry covers both sides. Instead of a Chrome extension, v1 reads Amazon's own order-history export (Account > Request your data > Your Orders; the zip holds `Retail.OrderHistory.1.csv`, one row per item). Target has no export file, so Target is not in v1.

- App: `features/orders/` reads the CSV on the device (`amazonCsv.ts`: loose header mapping in `mapAmazonHeaders`, grouping rows into orders, one shipment per ship day when items shipped apart, cancelled rows left out) and sends only order numbers, dates, item names and amounts in parts of 500. Route `/orders`, reached from the Import screen ("Amazon orders") and a chip on Transactions. Sections: Needs a look (pick one of the fitting charges), Matched (Split by item), Not found yet, Done; Dismiss on every row not yet split. A transaction's sheet lists the items of a loaded order matched to it.
- Shared: types in `packages/shared/src/api/orders.ts`; the matching rules in `packages/shared/src/orders/match.ts` (`orderCandidates`, `orderSplitLines`, `itemsForCharge`), used by both the Worker and the phone.
- Worker: migration `0022_orders.sql` (`orders`, unique on source and order number), `backend/src/services/orders.ts`, routes in `backend/src/api/orders.ts`. Orders are not in `/v1/dataset`.

### Routes (all under the app token)

- `POST /v1/orders/import` `{ source: 'amazon', orders: OrderImportItem[] }`, at most 2000 orders. A repeat updates and never duplicates; an `applied` or `dismissed` order is never changed. A change of date, total, currency or shipments makes the order wait for a new match. Matching then runs over every waiting order. Returns `{ new, updated, unchanged, matched, ambiguous, unmatched }` for the request's orders.
- `GET /v1/orders?status=&limit=&cursor=`: newest order first, 500 a page (at most 2000), `nextCursor`, and `counts` by status for all orders. Reading first puts back an order whose charge was deleted (to `unmatched`) or whose split was undone (to `matched`).
- `POST /v1/orders/:id/match` `{ transactionId }`: any outflow that is not a split line and no other order holds (409 `order_taken`).
- `POST /v1/orders/:id/dismiss`: frees the charge; later imports leave it alone.
- `POST /v1/orders/:id/apply`: splits the matched charge with the split service, one line per item (the items of that shipment when the charge is one shipment), the difference (tax, shipping, discounts) spread in proportion with the remainder on the largest item, each line named after its item. 409 `already_split` when the charge is already split. Undo is `DELETE /v1/transactions/:id/split`.

Matching rules: a charge (amount below zero, not a split line, same currency) whose name, bank text or merchant looks like Amazon (AMAZON, AMZN, Amazon.com, AMZ*), for exactly the order total or one shipment's charge, dated on the order day to 7 days after. Oldest order first; a charge one order takes is not offered to the next. One: matched; several: ambiguous; none: unmatched. Tests: `backend/test/orders.test.ts`, `features/orders/__tests__/`.

Left for later: a browser extension (needs a scoped import-only token and a new top-level folder), matching on every bank sync (today it runs on every import; the list puts back orders whose charge changed), orders in backup and restore.

## 2026-12-14: Gift cards and passes (built end to end)

Sankar asked for this to be built now rather than waiting for Codex, so this entry covers backend code too. It is a smaller v1 of the 2026-12-13 request above: the whole pass is saved in one PUT, spends and top-ups travel inside it, and there is no photo, camera scan or PIN.

### Backend (API contract)

- Migration `0021_passes.sql`: table `passes` (id chosen by the app, kind, name, merchant, currency, starting_balance in minor units, entries JSON, code, code_format, expires_on, notes, archived, created_at, updated_at). `passesTable` in `backend/src/db/tables.ts`.
- Routes in `backend/src/api/passes.ts`, all under the app token:
  - `GET /v1/passes` returns `{ passes: Pass[] }`, archived ones included, newest first.
  - `PUT /v1/passes/:id` with the whole pass (`PassBody`) makes it (201) or replaces it (200) and keeps `createdAt`; returns `{ pass, created }`. Strict zod checks: name 1-80, merchant 80, code 500 with no control characters (Code 128 codes printable ASCII only), notes 1000, at most 500 entries with unique ids, real `YYYY-MM-DD` dates, non-zero whole entry amounts. `currency` and `startingBalance` come together or not at all; entries need a starting balance; a barcode or QR format needs a code. A starting balance plus entries below 0 is 409 `pass_balance_negative`. Unknown fields (a PIN) are refused.
  - `DELETE /v1/passes/:id` returns `{ deleted }`, the same shape whether or not it was there.
- Passes are not in `/v1/dataset`. The D1 backup exports every table, so it includes them.
- Types in `packages/shared/src/api/passes.ts` (`Pass`, `PassEntry`, `PassKind`, `PassCodeFormat`, `PassBody`, `PassResponse`, `PassesResponse`, `PassDeleteResponse`, and `passBalance`).
- Tests: `backend/test/passes.test.ts`.

### App

- `features/passes/`: `passesStore.ts` (in memory, follows the backend scope; saves show at once and are put back if refused), `passesApi.ts` (a Worker without the route gets a "deploy the latest backend" message), `passEdit.ts` (form checks, spends, expiry), `code128.ts` and `qr.ts` (encoders), `PassesScreen`, `PassSheet`, `PassDetailScreen`. `design/components/CodeImage.tsx` draws the code black on white in every theme.
- Routes `/passes` and `/passes/[id]`. Reached from a ticket icon in the Accounts header, a button on the Connectors tab, and a Settings row (Wallet).
- The QR encoder (byte mode, level M, versions 1-40) was checked module for module against an independent encoder for versions 1 to 31; two of those symbols are fixed in `__tests__/qr.test.ts`.
- Left for later: camera scan (needs `expo-camera`), a front photo, other barcode formats (EAN-13, PDF417), screen brightness, expiry alerts, and gift card value in net worth.

## 2026-12-14: Cash-flow report with a flow chart

Monarch's Reports screen, as Sankar asked for the best features of Monarch and Rocket Money. App only; no backend change and nothing for Codex.

- `/reports` (`features/reports/CashFlowScreen.tsx`): periods this month, last month, last 3 months (including this month so far), this year, last 12 months, and a custom month range. Income, spending, net savings and savings rate; a flow chart from income categories through the total to spending groups and "Saved" (or "From savings" when spending was more than income); income against spending per month when the period spans months; a breakdown by group and category with each share.
- Totals come from `summarizeSpending`, and income by category walks `reportTreatment` the same way (`cashFlow.ts`), so transfers, card payments, split parents, excluded transactions and the money policies count as on Home and in Budgets. Amounts are in the report currency at each transaction's day rate; transactions with no rate are named as elsewhere.
- The chart's layout (`sankey.ts`) is a pure function: one scale for every box, boxes a label apart, bands as cubic Bézier shapes that never cross. Five boxes a side on a phone, seven on wide screens, the rest folded into "Other". Spending groups whose refunds outweigh their spending are left off the chart only.
- The Transactions screen has no filters through its address, so a category row opens `/reports/transactions` (`CategoryTransactionsScreen.tsx`): the transactions behind that amount, with the usual detail sheet.
- Ways in: a Cash flow row on Home (both layouts, with this month's in and out) and a chip on Budgets beside the recaps. At desktop width the sidebar marks Home.
- Tests: `features/reports/__tests__/` (periods, aggregation against `summarizeSpending`, flow boxes, Sankey geometry, screen and drill-down renders).

## 2026-12-14: Review by merchant

Like YNAB's batch filters (Nov 2026): when a name comes up more than once in the review queue, chips under the banner show the most frequent ones with their counts ("All 14", "Amazon 4"). A chip shows only that name's transactions, and the mark-all button becomes "Mark these N reviewed", which confirms with the name. `reviewGroups` in `features/transactions/reviewQueue.ts`; tests in `markAllReviewed.test.tsx`.

## 2026-12-14: Camera scan for passes (PR #84)

The gift card and pass sheet has a Scan code button. It uses `expo-camera` ~58.0.14 (installed with `npx expo install`) to read a QR code or barcode and fill in the code and its format. Other one-line barcodes are drawn as Code 128 and other square codes as QR, each with a note; anything else stays text only (`features/passes/scanCode.ts`). A refused camera shows a plain message with Open settings on phones. On the web the button shows where the browser offers camera access; browsers without built-in barcode detection fetch the decoder from jsDelivr on first use.

## 2026-12-14: First-run survey and paused or archived bills (PR #85)

A skippable first-run survey ("What do you want Billionaire to help with?") moves the matching cards to the top of Home in both layouts (`features/dashboard/cardOrder.ts`), with retake and reset under Settings, Home. The answers are device-only settings (`welcomeSurveyDone`, `dashboardGoals`), and the e2e fixtures save `welcomeSurveyDone` so browser tests skip it. Recurring items can be paused, resumed or archived through the existing `PATCH /v1/recurring/:id`; archived uses the `cancelled` status.

## 2026-12-14: Desktop keyboard shortcuts and breadcrumbs (PR #86)

The desktop transactions table takes j/k or arrows, Enter, x, r, c, /, Esc and ? (help), from a pure key map (`features/transactions/tableKeys.ts`) and a web-only listener (`useTableKeys.ts`). Screens opened from a tab show a breadcrumb trail at desktop width on the web (`navigation/breadcrumbs.ts`, drawn in `app/_layout.tsx`).

## 2026-12-14: Enable Banking, Trade Republic and property values (PR #87)

Sankar asked Claude to write this server code instead of waiting for Codex. New routes in `backend/src/api/link.ts`: `POST /v1/link/property` (RentCast or Realie), Enable Banking banks/start/public signed callback/status, and Trade Republic start and code. The Trade Republic PIN goes to Trade Republic once and is never stored; only its session cookie is saved through `saveCredentials`, and `backend/src/sync/socket.ts` gives its sync an outbound WebSocket. Both the Trade Republic login and the Enable Banking request shapes are untested against the live services.

The deploy workflow does not copy `ENABLEBANKING_APPLICATION_ID`, `ENABLEBANKING_PRIVATE_KEY`, `RENTCAST_API_KEY` or `REALIE_API_KEY`, so each is set once with `npx wrangler secret put NAME` in `backend/`. Enable Banking also needs `https://<worker>/v1/link/enable_banking/callback` as an allowed redirect. Until a key is set, the app greys the provider out and names the secret.

## 2026-12-14: Collapsible budgets, recurring grid view and a quick look switch (PR #88)

The last three UI items from the November plan. Budget groups fold shut with their total still showing, plus Expand all / Collapse all (`features/budgets/collapse.ts`, device-only `collapsedBudgetGroups`). Recurring groups active items by This month and Later with a List / Grid view (`features/recurring/recurringGroups.ts`, device-only `recurringView`), replacing the Next 30 days section. A long-press on the Home title cycles Midnight, Warm and Compact with a light haptic (`features/dashboard/lookCycle.ts`).

## 2026-12-24: One design for every page, and a smoother app

Sankar said the app looked like a mix of the five reference apps and wasn't smooth or intuitive. This rebuilds every page on one set of parts. It touches folders of all four owners, since no other session was open. `packages/shared` got two date helpers (`formatFullDate`, `monthWeeks`) and one fix; the backend and the connectors are unchanged.

### What changed

- `docs/design-system.md` describes the parts and which app each area takes after. Every page has a title, one large number where it is about one, then titled cards.
- Navigation: the bottom bar is Home, Transactions, Budgets, Recurring, Accounts, with no More menu. On wide screens the sidebar also lists Net worth, Cash flow, Investments, Planning and Settings, and stays on every screen.
- Home leads with what is left to spend. Transactions to review can be checked off there.
- Settings is a list that opens one page each.
- Pop-ups have their buttons pinned at the bottom, and a form closes when it has saved. There is no Cancel button: drag the pop-up down, tap beside it or go back. The category pop-up ran off the screen on a phone, so Archive, Merge and Delete could not be reached.
- No form asks for a typed date; `DateField` opens a calendar. Amounts have their currency switch in the field.
- A category's name, group, colour, icon and budget setting are saved with one Save. Tapping Tags or Notes on a transaction edits only that.
- Recurring groups are "Rest of <month>" and "After <month>" and there is a calendar of due days.

### Fixed on the way

- Investments counted the whole value of a position with an unknown cost as profit. Those positions are now left out and named (`packages/shared/src/investments/gains.ts`).
- In a browser a look changed only the colours. Text kept Midnight's sizes, so Compact was never compact there. The phone was right (`design/unistyles.ts`, `data/appearance.ts`, `e2e/looks.spec.ts`).
- In a browser the tabs you weren't on were only see-through. They cost time in every frame of a scroll, and the Tab key and screen readers still reached their buttons (`navigation/tabScreen.tsx`, `e2e/tabs.spec.ts`).
- In the dark schemes the chosen half of a switch was almost the colour of its track inside a pop-up. The contrast test covers it now.
- On a phone the plus for cash floated higher than it should on Home and Transactions, because both it and the bottom bar left room for the phone's own strip. It also covered check buttons while reviewing, so it is gone there.
- The browser audit took text that had scrolled out of sight for overlapping text. It now counts only what shows, then looks again in a window tall enough for the whole page (`e2e/harness/audit.ts`). All 48 pages and pop-ups are clean in the three looks, light and dark, on a phone and on a desktop.

- With the repo private, GitHub hides it from the app, and Settings, Status said "There is no finished Android build from main yet". It now says the repo is private and links to the builds (`features/status/updates.ts`).
- `npm run lint` now sets its own 4 GB memory limit. It crashed on GitHub, on untouched main too: the repo is private now, private repos get a smaller machine, and Node stops at 2 GB there. Lint needs up to 3 GB, nearly all of it for `backend/`. `NODE_OPTIONS` is no longer needed in a cloud session.

### Smoothness

Measured in Chromium with its CPU slowed four times, on the sample data (not on a phone), five runs each:

| What                                                | Before     | After      |
| --------------------------------------------------- | ---------- | ---------- |
| Dragging along Home's chart, slowest frame          | 117-233 ms | 33-50 ms   |
| First tap on Transactions, slowest frame            | 133-233 ms | 50-67 ms   |
| Opening a transaction, slowest frame                | 200-383 ms | 117-150 ms |
| Scrolling the transactions list, late frames of 460 | 6-16       | 8-12       |

The list was measured after every tab had been opened once. It scrolls as well as before, no better: most of its time goes to React and FlashList.

Checking off a transaction with every tab loaded took about 550 ms halfway through this work and takes about 100 ms now, because tabs out of sight wait with their redraw (`data/HoldWhileHidden.tsx`) and Home's cards are drawn again only when their numbers change.

### Defaults picked

- A wide web window shows the trail "Accounts / Add account" in place of the back arrow.
- The alerts row on Home shows only when there is an alert; the bell is always there.
- Bills offer only accounts that can pay them, and goals only accounts that suit their kind.
- The app says "backend" everywhere.
- In a browser, choosing another look draws the page again.
- A menu row's second line may wrap to two lines, so it is never cut off.

## 2026-12-25: Finding, splitting and sharing transactions

Sankar asked for whatever the first plan promised and the app didn't have yet, and lifted the split of folders between Claude and Codex. They also asked what happens to a bank charge that is partly their roommates'.

### Transactions

- Filters by period, account, category, tag, amount, kind and more, with the total of what is found, kept as named views (`features/transactions/filters.ts`, `Settings.savedViews`).
- Any purchase can be split by hand in amounts or percentages. A receipt is no longer needed for that.
- Many can be changed at once on the phone too: category, tags, reviewed, left out of reports.
- A view can be exported as CSV (`features/export/`).

### Shared costs

- Share on a purchase divides it with people, who are only a name in the app. `Always share` does the same to every later purchase at that shop, and a bill or a whole card can be set up the same way.
- The review queue asks about a purchase only at a shop where one of the last five was shared.
- A payment comes off what someone owes by itself when the name on it is theirs in full, or was confirmed before, and the amount fits. A first name alone, or only a matching amount, is a question in the review queue.
- `/shared` lists who owes what. A person's page has the history, a message that asks for the money, cash, and things they paid for.
- Reports, budgets, bills left to pay and the spending plan count only their part.
- The live backend (from before this) raised a false "charged twice" alert for two equal parts, which the app hid, and read a shared bill's price from their part, which the app allowed for. Both are fixed since the release of 2026-12-26.

### The assistant works the app itself

Sankar asked for an assistant that presses the buttons in front of them, stops to ask when something is missing, checks before it saves, and leaves the result open.

- The button at the top of the main pages opens "Ask or tell". A question goes to the Ask page. A command is carried out on the screen with a pointer that shows every press, and a bar with Stop. Touching the screen pauses it, and Continue has it look again.
- Adding cash ("Add $45.50 at Shell for gas yesterday at 3pm") and opening a page are understood on the device. Everything else goes to the AI chosen in Settings, one look at the page at a time, through `POST /v1/assistant/step`. That route waits for the next release of the backend.
- It never presses a delete, a disconnect, or anything that leaves the app: it opens the place and hands the last press over. Keys, sign-in pages and gift card codes are hidden from it.
- A save is pressed only straight after it has read the filled form back.
- How it reads a page, and what that asks of new components, is in `docs/design-system.md`. The browser tests answer in place of an AI (`e2e/harness/fakeAi.ts`), so no real model has been tried yet.
- Fixed on the way: opening a page right after launch built all the tabs a second time, out of sight; and FlashList asked about rows that were no longer there while a search was narrowing a list, which made React redraw the page or threw "index out of bounds". `design/components/List.tsx` now answers for those rows, and every list goes through it.

### The app is called Passbook

Sankar asked for a new name in place of Billionaire, visible nowhere except in GitHub's history. They picked the logo from four drawings of seven glass pages: three on each side of one that faces you, with a dollar sign on it.

- The logo is drawn once in 3D and cut into the icon files: `assets/images/` for the phone (the book, the backdrop and a one-colour shape apart, so Android can move and tint them), `public/` for the web version, and `logo.png` for the sidebar (`design/components/Logo.tsx`).
- Renamed: the app, the web version, the sign-in pages the backend shows, the name sent to banks' services, the guides, and the files GitHub builds (`passbook-<commit>.apk` in `passbook-android-apk`, `passbook-web`, `passbook-backup-encrypted`).
- The first start after the update moves what the app kept on the device to the new name (`data/backend/oldName.ts`), so the connection, unsaved changes and the saved copy stay.
- The package id, the Worker, the Pages project and the repository keep their names. The new app installs over the old one.
- The old name stays in four places, none of them on a screen: the code that moves the stored things; the app's second link name, which a Worker from before the rename sends the browser back to; the Worker accepting that link from an older app; and the label behind the token that lets a release pause the running Worker.
- The connector in their Claude and Perplexity apps has the name they typed there, so only they can rename it.

### Which AI answers

Sankar wants the best model as the brain, at the thinking level they pick, for Claude and for ChatGPT.

- Settings, AI has the key, the model and the thinking of each service. The list of models comes from the service itself, so new ones appear without a new version of the app, and an id can be typed by hand. Nothing picked means the usual model with medium thinking.
- What they ask (Ask, the assistant, Try it) gets the level they picked. Sorting purchases, receipts, statements and the night jobs always get low, because they are many and simple.
- A model that doesn't take the picked level gets the next lower one it does take, and the page shows that one.
- A key is tried on its service before it is kept. It is stored encrypted beside the banks' logins (`ai-key:<provider>` in `connection_credentials`), is used in place of the one set in GitHub, and no answer of the backend contains it.
- Try it gives the model a practice page with one right button, and shows how long it took and whether it pressed that one.
- The assistant sends the last five requests and how they ended, so "make that 350" works. They are in memory only, and belong to one backend.
- ChatGPT is asked through OpenAI's Responses API with `store: false`. Gemini and other services go through chat completions.
- The app waits longer for more thinking: a minute and a half at low and medium, ten minutes at max.
- No real model has been tried from here: tests and browser tests use stand-ins, and need a release of the backend plus their key for the real thing.

### Ask looks things up

- Ask answered from six months of totals only. Now the AI looks up single purchases, bills, holdings, trades, receipts, orders, shared costs, goals and gift cards when a question needs them, and the answer lists what it looked up. A look-up of transactions opens the list, to check the answer against.
- One request is one round, so a long answer never runs into the free plan's limits, and Stop works between rounds.
- The connector for their Claude and Perplexity apps got five more read tools on the same code: single items bought, trades and dividends, shared costs, goals, gift cards (`docs/mcp.md`).
- A small model that doesn't manage the asked-for format gets one try in plain words.
- Reading rows from D1 takes about a quarter of the time it did (`backend/src/db/table.ts`): 5,000 transactions went from 75 to about 17 ms of processor time.

### Reports by category, and a year in review

- The reports page can be split by category, group, shop or account, as a list or as blocks whose size is their share, and says how the period compares with the one before it.
- A category has its own page: this month against a usual one, twelve months of bars, the budget, the shops and the transactions. Budget, reports and recaps all open it.
- `/recaps/year` looks back at a whole year: the dearest and cheapest months, what was kept, the shops paid the most, the biggest purchases.
- Comparisons are with the same number of days right before, and only where the history reaches that far. A usual month is the average of up to 12 full months, at least two, never the month the history starts in.
- The month sums come from one pass over the history (`features/reports/months.ts`), which insights use too.

### Insights, and choosing Home's cards

- The Insights card and its page say what is worth knowing: an account running low, bills before payday that the balance doesn't cover, a gift card about to run out, a price that went up, a budget heading over, a category well above a usual month, what was kept last month, a goal reached, a round number of net worth, months of spending sitting in checking. They are worked out on the device from rules (`features/insights/insights.ts`), with no AI.
- One that was put away stays away until there is something new to say. Those that can't wait move the card up under the alerts.
- A low-balance reminder is off until an amount is set for that account.
- Home's cards can be moved, taken off and put back from the end of Home or from Settings, Display. An arrangement made by hand is never changed by the app.

### A page for every bill

- A bill, subscription or pay opens a page of its own (`/recurring/<id>`): when the next charge comes, what a year of it costs, every charge so far, the price rise, whether to keep it, and how to cancel it with whoever bills it. The steps for Apple, Google Play, Amazon and PayPal come from search results, because their own pages couldn't be opened from here. An address to cancel at is one Sankar adds.
- Everything on a bill can be changed. How often it comes and "the amount changes" hold for good; an amount or a date holds until the next charge, which says what it really was.
- "It repeats" on a transaction ties it to a bill, with every other charge of that name, with those of about that amount, or alone. A new bill can be made from it. "Change bill" moves it or takes it off, and the nightly run leaves it the way Sankar put it.
- The Recurring list has what is still due this month, what was paid and when, what comes later, and at the end those that weren't charged lately, with the question whether they were cancelled.
- "Before payday" adds up what is due until the next pay, and what the bank accounts hold after it. Bills on a credit card are named apart, because they leave the bank with the card's payment.
- A charge that came in today counts for its bill at once, before the nightly run ties it (`data/bills.ts`). Every screen reads bills from there.
- A bill counts as late, and stays in what is left to pay, for 15 days (6 for weekly ones, 10 for every two weeks, 30 for quarterly and longer).
- A trial's or a plan's last day can be noted, and Insights says so a week before.
- The backend has two new columns (`0023_recurring_edits.sql`) and routes for tying charges. Until its next release the app says that it can't keep these changes, and undoes them.

### The spending plan, planned costs and Flex mode's one number

- The spending plan takes the pay and the bills that fall in the month (three paydays count as three), then savings and planned costs, and what is left is what Sankar can spend. The app, Ask and the connector use the same sum (`packages/shared/src/planning/plan.ts`).
- A tap on the income sets an amount of your own for that month. It holds for later months too while no regular pay is known. "Count it" goes back to what comes in.
- Bills that come less often than monthly take a month's share each month, with a line of their own.
- Savings are 0 until they are set. The backend used to assume $2,500 a month that nobody had set.
- A planned cost (a trip, a present, a repair) is set aside until it is ticked as paid. An unpaid one of an earlier month comes along to this one. A purchase within ten days and a tenth of the amount shows as "Paid already?".
- In Flex mode Budgets and Home lead with one number: what is left of the flexible budgets, and about how much a day. Fixed and non-monthly budgets are apart. Spending without a budget counts as flexible, bills left out.
- A budget nobody gave a kind counts as fixed or non-monthly when bills take most of it (`likelyFlexType`).

### Investments day by day, and paying off cards and loans

- Investments says what the last trading day did, in money and percent, with the three biggest movers each way. The day is compared with the close before it. Market holidays are not known, so on one the change is 0. Coins go by the day in UTC.
- Prices are kept from every sync, and the nightly run asks for two weeks of daily closes and two years of month-end ones. Yahoo needs no key but can't be reached from here, so it is tested against recorded answers only; Twelve Data, Tiingo and EODHD are used when their key is set. A price in another currency, or more than twice or less than half the broker's, is ignored.
- A split no longer looks like a crash: closes are kept in today's units.
- A position opens a page of its own (`/networth/investments/<id>`) with its price over two weeks, a year or two, what it made, its lots and its trades. All trades and dividends are on `/networth/investments/activity`, month by month.
- An S&P 500 fund (SPY) is added to compare with once something is held.
- Net worth goes back a month, three, six, a year or all of it, and what is owned and owed show how they moved over the same time.
- Cards and loans have a due day, a smallest payment and an interest rate. Plaid sends them; for the other banks they are typed in, and what is typed wins. The account's page shows them, with whether this month's payment came in.
- A due date is in Coming up, on Recurring and in its calendar, and Insights brings it up five days before, unless it is paid automatically. A missed one is told for a week, and only where payments were seen before. None of the totals count it, because the purchases do already. A loan that has a bill is left to that bill.
- `/networth/debts` works out when it is all paid off with some money on top, and what that saves next to paying only the minimums. The extra goes to the highest interest or to the smallest debt first, and what a finished debt took goes to the next. It assumes that nothing new is charged. Cards paid in full are left out.
- Ask and the connector can answer "when is my card due?" (`cards_and_loans`).
- The backend has four new columns on accounts (`0024_debts.sql`), a nightly step for prices, and the setting `debtPlan`. Until its next release the app keeps what is typed on the device.

### Everything in a file

- Settings has "Export your data": all transactions as a CSV file, or everything as one ZIP with a CSV for each kind of data, one `everything.json` for other programs and a page that says what is what.
- It fetches the latest first, and says so when the backend couldn't be reached or gift cards and orders are missing.
- A debt is negative in it, so the balances add up to net worth. A kind there is nothing of has no file.
- Codes of gift cards are in it, which the page says. Bank logins, keys, photos of receipts and the imported files are not.
- Android has "Save to this phone" (the phone's own Save as) next to Share. It is tested against a stand-in, not on a phone.

### Real barcodes, a bright screen, and gift cards in net worth

- A scanned card keeps its own kind of barcode: EAN-13, EAN-8, UPC-A, UPC-E, Code 39, Code 93, Codabar, ITF, PDF417, Aztec and Data Matrix, besides Code 128 and QR. They used to be redrawn as one of those two, which some tills don't read. The form has them under "Other kinds", and says when a number can't be right for its kind.
- The library that draws them (bwip-js) is loaded when the first one is opened. A test draws every kind and reads it back with another library.
- While a code is on the screen the phone is at full brightness and doesn't switch itself off. Both are put back on leaving, also when the app goes to the background. No permission is needed.
- Every bar gets the same whole number of pixels, and touching parts are one shape, so no thin lines show in a code.
- The backend has a new column (`0025_pass_code_kind.sql`). Until its next release the kind stays on the phone, and is handed over after it.
- Net worth can count gift cards, from the page with the cards. It is off at first. A card counts from the day it was added until it runs out or is put away, in the history too. The app, recaps, Ask and the connector use the same sum.
- A card about to run out says how many days are left, and Insights brings it up 30 days before.

### What was in the box: Amazon and Target orders

- A Chrome extension of our own (`extensions/orders`) reads Sankar's Amazon and Target orders on a computer and sends them to the backend. The app has a page for it (Transactions, Orders, Chrome extension) with the download, the steps and a code. The code can add orders and nothing else, is shown once, and only its hash is kept.
- It sends order numbers, days, item names and amounts. Addresses, card numbers and passwords aren't read. It opens a tab that stays in the background, waits between pages as a person would, and comes to the front only for a sign-in or the shop's own check.
- Every card charge gets its own entry, so an order charged in parts finds each of its charges. When the shop doesn't say which items a charge paid for, each item takes its share.
- A charge from one of these shops shows what was bought on its own page, with a button that splits it by item. "Split all" does every matched order and can be stopped. The AI sorts the new lines by what the item is.
- Taking a split back opens the order again at once. The browser test found that this needed a reload before.
- Amazon's own order file still works, now next to the extension.
- When a shop changes its pages, the extension can copy the page's layout with every letter and digit hidden, which is enough to repair it.
- The readers are written from the field notes of two open-source projects and tested against made-up shops, in a real Chromium too. They have not run against real accounts.
- The backend's table of orders now takes Target too, and there is one for the key (`0026_shop_orders.sql`). Until its next release the page says that the backend is older.

### Venmo's statement

- Accounts, Import a statement has Venmo's own row with the steps. Its CSV is recognised by its header.
- A payment the bank lists already gives the bank's line the person and the note, and adds no row. A name typed by hand stays.
- What was paid from the Venmo balance goes into an account called Venmo. Money between Venmo and the bank is linked as a transfer. Fees are rows of their own, and payments that didn't go through are left out.
- Leaving the Venmo account out still names the bank's lines. Undoing the import takes names, notes and the balance back, unless they were changed since.
- A payment to a person teaches the AI nothing about that person: the note decides the category.
- The closing balance of a statement (Venmo, OFX, PDF) now becomes the balance of an account kept by hand, when the rows add up to it.
- Tested with invented statements. Venmo's help page confirms where the file is, but no real one was tried.

### Testing all of it

- Five more browser tests press through what had only been tested in parts: sharing a purchase and always sharing a shop, changing a bill and putting a charge on it, the spending plan and a payoff plan, the export, and edits of many transactions at once with a split by hand (`apps/mobile/e2e/README.md`).
- The new app was opened against the code of the backend that is live now (`940c195`): every page, phone and desktop, and the main actions. Nothing broke. What needs a newer backend says so and is undone, and settings an older backend refuses stay on the device.
- That check found a real mistake: told "Add 12 dollars for lunch", the assistant took rupees, because "dollars" has "rs" in it. How it reads amounts is now a file of its own (`features/assistant/amount.ts`). It knows 14 currencies by sign, code and name, "12 dollars and 50 cents", "1.5 lakh", "2 thousand 500" and numbers in words. It asks when two numbers could be the price, or when a price is for one of several, and a sentence with two purchases goes to the AI.
- Dates in the import, stored statements, account and rules pages were written like 2026-12-18. They now read "Dec 18", with the year when it isn't this one.
- A filtered list opened from a report had no way back on the page in a wide window. It has a trail now, and a test checks that every page has one.
- With 5,055 transactions, opening a page from a tab took about 4 seconds in a browser. The router hides the tabs with `display: none`, where every row of the Transactions list measures nothing, so the list went on to draw all of them. `public/index.html` now keeps a page under another one at its size, out of sight, and the same press takes under 0.1 second. Android was never affected.
- The site is one file now instead of one for each page (`asyncRoutes: false` in `app.json`). Loaded one by one, every page's first opening waited about 0.3 seconds, and it takes about 0.05 now. The first visit loads about 155 KB more, and Home shows sooner on a fast connection (0.56 seconds, 0.93 before) and at about the same time on a slow phone.
- On GitHub's slower computers the assistant stopped in a wide window: it read the page before it was drawn, with only the sidebar beside it, and took that for the page. It waits for the page itself now. `E2E_SLOW=3` slows the browser tests' processor, which shows faults like that one here too. Slowed five times, the cash form once opened after the assistant had stopped waiting for it, and it said that the form was closed. A form now gets ten seconds, and if none opens it says so.
- When a browser test fails, the local Worker of that width starts over with a fresh database. Before, the second try GitHub allows found what the first one had saved, and failed over that.
- Eighty sentences the way they come out of dictation went through the assistant's reader. New in it: days such as "on the twenty-third" and "2 days back", hours without am or pm, "had lunch at Chipotle today, it was 15 dollars", and "Can you add $20 for lunch?", which was taken for a question. For "last week" it asks which day it was. "Add 1 lakh rupees to my NRE account" is no cash entry and goes to the AI.

### What waits

- The backend was released on 2026-12-26 (see that day's entry). Before it these didn't work: the assistant's AI part, the choice of model, look-ups in Ask, edits of bills, daily prices, card due dates from the bank, new barcode kinds, the extension's code with Target orders, and Venmo statements. It added migrations 0023 to 0026.
- A release can't run while the repository is private: `deploy-worker.yml` asks for Sankar's approval through a GitHub environment with a required reviewer, and GitHub's Free, Pro and Team plans offer that only to public repositories. Sankar made it public again on 2026-12-26.
- Never tried for real: a real AI service, real Amazon and Target accounts, a real Venmo file, prices from Yahoo, and "Save to this phone" on a phone.

## 2026-12-26: Your ChatGPT and Claude plans

Sankar pays for ChatGPT and for Claude, and doesn't want to pay for an API on top. The request was both ways for both: a key, or linking the apps.

### ChatGPT answers on the plan

- Settings, AI, ChatGPT has a choice between "Your plan" and "API key". The plan is linked through OpenAI's Sign in with ChatGPT, which OpenAI opened to open-source and personal apps. What Passbook asks counts toward the plan's limits.
- The backend holds the sign-in, encrypted, and renews it. The app never has it. How it works is in `docs/backend-plan.md`, and Sankar's own steps are in `docs/setup.md`, step 9.
- OpenAI sends the browser back only to an address on the device it runs on. The Android app has a small module of its own that listens there during the sign-in (`apps/mobile/modules/sign-in-return`). In a browser the address is pasted by hand.
- When the plan's limit is reached, the app says so and when it opens again. A link that ended says that too, and signing in again keeps the same entry in ChatGPT's settings, with the limit set there.
- OpenAI may train on what is sent on a personal plan while "Improve the model for everyone" is on, so the sheet asks to turn that off first.

### Claude answers in Claude

- Anthropic doesn't let other apps use a Claude plan, so there is nothing to link. "Ask Claude" hands the question to Claude itself, which looks things up through the Passbook connector and answers on the Claude plan. It is on the Ask page and in the assistant's sheet, and hidden while the AI is off.
- The connector had four tools that change something. It has 18 now: share and split a purchase, paybacks, what somebody else paid, budgets, bills, goals, categories, rules, and edits of a transaction (`docs/mcp.md`). They take names as well as ids and delete nothing. "Let them make changes" in Settings, AI turns them on.
- The app loads its data again when you come back to it, so what Claude saved is there.

### Fixed on the way

- In a browser, links to other sites opened in Passbook's own tab. They get a tab of their own now (`navigation/outside.ts`).
- When something was changed while the data was loading, the answer could take the change off the screen until the next load. Such an answer is dropped now, and the load starts again once the change is saved.
- The settings are one stored value, so of two changes at the same moment one was lost. The second is now made on top of the first.
- A screen reader in a browser wasn't told whether a switch, tab or option is on. It is now (`Press.tsx`).

### Defaults picked

- With both a key and a plan there, the one chosen in Settings answers. They have their own model and thinking level.
- Ask Claude adds "Use my Passbook connector for this." to the question. On the phone it copies the text too, because Anthropic describes no link that fills in a chat in its phone app.
- Coming back loads the data after ten seconds away and at most once a minute, and says nothing when it fails.
- The connector can change the amount of cash entered by hand, and of nothing a bank sent.
- A rule made from Claude changes past transactions only when Sankar agrees; its answer says how many it fits.

### What waits

- Nothing for the backend: it was released on 2026-12-26 at 04:31 UTC from `8465c0f`, with migrations 0023 to 0026, the ChatGPT link and the new tools. Saving was switched back on by the same run.
- Sankar's first real link of a ChatGPT plan. Everything here ran against a stand-in, because there is no ChatGPT account to sign in with from the build computer.

## 2026-12-26: Speaking in place of typing

Sankar would rather speak to the AI than type, and asked for the phone's own speech recognition, without the internet, because a service on the internet takes too long.

### What there is

- A microphone button in "Ask or tell", on the Ask page and where the assistant asks something (`features/speech/SpokenField.tsx`). The words appear while they are said, after what was typed already, and can be changed. Nothing is sent until "Do it" or "Ask" is pressed. Listening ends with a tap or after three seconds without a new word.
- On the phone it is Android's recognition with the offline pack (`features/speech/recognizer.ts`, with the `expo-speech-recognition` package). No sound and no words leave the phone for it. It needs Android 13. When the pack for the language isn't there, the button offers to have the phone download it.
- In a browser it is there where the browser can do it on the computer itself: Chrome and Edge from version 139, Firefox from 160. Other browsers would send the voice to a server, so they get no button.
- The assistant understands prices the way they are said. "Twelve." answers "How much was it?", "two fifty rupees" are 250, and for "twelve fifty" it asks whether that was 12.50 or 1250.

### Defaults picked

- Phones differ in which way of listening works. The app first records and passes the sound on, which has no beep and goes on through a pause. When that fails or gives no words, it lets the phone's recognizer do all of it. The way that gave words is remembered on the phone.
- When the phone names no offline recognizer of its own, Google's are asked, and only one that says it has the pack is used.
- The names of your accounts, people and usual shops are given to the phone's own recognizer to expect. They go nowhere else.
- English is used when there is no pack for the phone's language.

### What waits

- The first try on Sankar's phone. The tests play the part of the recognizer, so nothing here has heard a real voice. When it fails on the phone, the message under the box has Android's code for the reason.
- Recognition over the internet when there is no offline pack. Sankar will say after trying the offline one whether that is wanted.

## 2026-12-26: ChatGPT's answers were thrown away

Sankar's ChatGPT limit had reset, and Try still said "ChatGPT could not answer. Try again later."

- On a plan ChatGPT sends its answer in pieces. The backend looked in the answer's headers for a line that says so. Other projects report that OpenAI has left that line out since September, and with it missing Passbook took the answer for a broken one. The backend now goes by the answer itself (`backend/src/ai/pieces.ts`). A test with such an answer gave Sankar's exact message before the change and passes now.
- When ChatGPT, Claude or another service gives no answer, the message says why: used up, no answer in time, broken off halfway, or the service's own short name for the problem and the HTTP status. A picture of the screen is then enough to find the cause.
- ChatGPT sometimes ignores the form Passbook asks for its answer in. It is asked once more in plain words then.

### What waits

- The backend release, and Sankar's own ChatGPT link to try it with. The header left out is the likely cause; only the real service can confirm it.

## 2026-12-26: A lock, new colours, stronger vibrations and smoother scrolling

Sankar tried the app and found the vibrations weak and cheap, everything tinted blue, and scrolling not as smooth as the phone's own Settings. They also want a fingerprint and a PIN on it before they use it for real. The rest of the same feedback is in [next-steps.md](next-steps.md).

### What there is

- The Android app can lock itself (Settings, Lock): Android's own fingerprint window when it opens and when you come back, with a PIN of 4 to 6 digits as the backup. `features/lock/`, with `modules/lock` for what only Android can tell. The PIN is kept as a PBKDF2 hash in the phone's secure storage. While it is on, the list of recent apps shows an empty page.
- Midnight comes in six palettes, and starts with the one Sankar picked: plain greys, with blue on what can be tapped. The navy it had before is one of the six (`design/palettes.ts`).
- Vibrations are our own patterns, played by `modules/vibration`, one for each tap. Settings, Appearance has three versions in three strengths to try. "Vibrations" in docs/design-system.md has the rules.
- The app asks Android for the screen's fastest rate, and builds nothing while something scrolls (`modules/smoothness`, `design/scrolling.ts`). Settings, Status counts the frames on the phone itself.
- `e2e/android/` starts the app on an emulator, tries the lock and measures frames against another build. The "Android frames" workflow runs it.

### What the emulated phone showed

Android 16 with a 120 Hz screen, on GitHub's machines (run 51927065565). "Before" is main at `0f668e4`. Each number comes from three rounds in which the builds took turns.

| While something scrolls                           | Before | Now    | Android's own Settings |
| ------------------------------------------------- | ------ | ------ | ---------------------- |
| Pictures a second Android gives the app           | 60     | 120    | 60                     |
| Drawn on Home                                     | 60     | 118    |                        |
| Drawn on Settings                                 | 58     | 115    | 60                     |
| Drawn on Transactions                             | 59     | 117    |                        |
| Drawn on Home in the first seconds after a start  | 56     | 106    |                        |
| Main thread for a picture, 1 in 100, Settings     | 3.0 ms | 1.9 ms | 1.0 ms                 |
| The same, Home in the first seconds after a start | 14 ms  | 7 ms   |                        |

- The processor plays the graphics chip there, so the last word is the phone's: Settings, Status counts the frames on it.
- The first time Settings opens, drawing it takes 0.7 to 1 second there, before as well as now (Transactions: 0.1). Opening it again takes 0.02 at most. While it scrolls, the longest stop was 0.34 seconds (before: 0.40), and the script doesn't say yet what that one waits for. Whether a real graphics chip shows any of this isn't known.
- The lock: a wrong PIN and another finger stay out, the PIN and the right finger open it, after an absence as well as at the start. All three runs that got that far passed, the last one on the newest code.

### Defaults picked

- The lock is off until it is switched on. Then it asks each time you come back, and a photo, a file or a sign-in that Passbook itself opens gives you 5 minutes.
- Four wrong PINs are free. After that each one costs a wait: 30 seconds, 1, 5 and 15 minutes, then an hour. A restart of the phone doesn't shorten it.
- The assistant neither reads nor presses anything on the lock screen, and it stops when the lock comes up.
- The lock is for the Android app only for now. In a browser, whoever can open the computer can open Passbook.
- Warm and Compact keep their own colours.
- On a phone where the motor can't play the strongest version, the app starts with the best one it can.

## 2026-12-26: Every session reads this log, and no folder is Codex's alone

Sankar asked for both corrections. Only `CLAUDE.md`, `AGENTS.md` and this log changed.

- `CLAUDE.md` tells every session, right at the top, to read the newest entries in this log before it changes anything. Until now it named only `next-steps.md`.
- `AGENTS.md` said in two places that Codex owns `backend/` and `connectors/`. It now says that Claude works on both, as well as on `apps/mobile/`. Sankar had lifted that split on 2026-12-25.
- The sentence about adding types from Codex's contract stays, for routes that Codex writes.
- Left as they were in `AGENTS.md`, because Sankar didn't name them: "Screens are built only on merged routes", the requests under "For Codex", and the explicit authorization for `packages/shared/`, root configuration and workflows. The first two were written for the old split.

## 2026-12-26: The assistant tells the truth, and parts 1 to 6 of what was left

The first half of [next-steps.md](next-steps.md), on the branch `claude/assistant-honest-and-usd-first`. Sankar wants the parts in rounds of about three, looks at each round, and then says whether to go on or to open a pull request. Merging and the backend release are Sankar's.

### What there is

- The assistant's word is checked. When the AI says it is done, the app looks whether anything was kept since the request began (`data/kept.ts`: every call that saves counts itself in `api()`, and what stays on the phone calls `noteKept()`). With nothing kept, the AI is told so and looks once more, and after that the bar says "Nothing was saved. The AI said: ...". A question, "show me", a button left to you and a "no" from you end without a tick (`features/assistant/ended.ts`).
- A missing cash account is made on the way. Without one in that currency the assistant asks how much cash there was, makes "Wallet" (or "Wallet USD") and goes on with the same request.
- "At $12 for lunch" is "add $12 for lunch", and so are ad, and, edit, had, a and an straight before an amount, unless another amount follows. The AI gets the corrected sentence too. The phone's recognizer is told to expect words of money.
- The closing message goes by itself after 5 seconds, or 0.3 seconds a word when that is longer. A touch keeps it.
- Every form starts in the main currency, USD, whatever the app is shown in: cash, cash account, account by hand, goal, bill and gift card.
- Without a backend the AI page and the exchange rates page say so at the top, with a button to where it is set. The AI services can't be ticked until then.
- A used-up ChatGPT limit has a "Manage usage" button to ChatGPT's usage page, in Try, Ask, the assistant and the AI jobs. OpenAI's guidelines want that name and that page.
- Try asks a plain question and gives the practice page at the same time, with the second look the app gives a model as well. It says whether the model answers, whether it can press buttons, and what it did in place of pressing Save.

### Defaults picked

- A request in words the app doesn't know as a change ("Groceries for May") ends with the AI's answer and "Nothing was saved."
- A closing message with a button on it stays until it is closed.
- The practice question has one right figure. A model that gives another one is said to get it wrong.
- An account from a file without a currency starts in USD now as well, where it had to be picked before.

### What waits

- The backend release, for Try's new answers, for the "Manage usage" button (the backend that is out doesn't say yet that a plan is used up) and for one more line in the assistant's instructions. The rest works with the backend that is out now. Until the release Try words its result as before.
- Why Llama 3.3 fails the practice page. Try says what it did once the backend is released, and that decides which models part 7 should offer.
- A real voice saying "add $12". The tests play the part of the recognizer.

## 2026-12-26: Parts 7 to 10 of what was left

The next round on the same branch, `claude/assistant-honest-and-usd-first`. Sankar asked for parts 7 to 10 and decides about 11 and 12 after looking at these.

### What there is

- Settings, AI, Cloudflare has a list of models (`backend/src/ai/cloudflare.ts`): gpt-oss-120b, Qwen 3.8 27B, Gemma 4 26B, GLM 4.7 Flash, gpt-oss-20b, Llama 3.3 70B (the usual one) and Llama 4 Scout. The list is made by hand, and a model that Cloudflare's own list no longer has is left out. Three of them have levels of thinking. Another model can be typed in by its id.
- The answers are read in all three forms Cloudflare's models have. A model that turns down the form for JSON is asked in words.
- Cloudflare's own reasons are sentences now: the model is for the paid plan, it has ended, today's free amount is used up, there is no such model, too much to do right now.
- Ask Claude looks first whether the backend let Claude in (`assistants/connected.ts`). If not, a sheet has the steps and the server address, looks again when you come back from Claude, and has a way to open Claude anyway. Under the button stands on which day Claude was allowed in.
- A swipe turns from tab to tab in the phone's app (`navigation/TabSwipe.tsx`). The page follows the finger with the next one beside it and can be slid back. It stops at both ends, vibrates once when the page has turned, and the marker in the bar moves along. Charts, sideways lists and the rows to review keep their own swipe. It is off on Settings and Net worth, while rows are picked, while the keyboard is up and while the assistant works.
- A tap on the currency button goes USD, INR, USD + INR. "Each account's own currency" is in Settings, Display, where the four are rows now with a line each on what they do.

### What was looked up

- The earlier note on which Cloudflare models need the paid plan was partly wrong. Cloudflare's changelog of July 28 names Kimi K2.6, Kimi K2.7 Code and GLM 5.2 as paid, and GLM 4.7 Flash, Gemma 4 26B and Nemotron 3 120B as staying free. Its price list adds GLM 5.3, DeepSeek V4 and Inkling 2 to the paid ones. Nemotron ended on November 20. None of this was tried on Sankar's account.
- Clef judges and Clairic fills in fields. Neither can hold a conversation, so they aren't in the list.
- Free accounts have reported error 4006 for a used-up day where Cloudflare's own list says 3036. Both give the same sentence.
- Claude's connectors are under Customize, Connectors now. The guides and the app say so.
- On Android a pan's way is counted from where it was accepted, so `translationX` is 0 in `onActivate`, and a quick finger can be up before the first `onUpdate`. A swipe takes its side from the first move after that, or from where the finger lifted. The emulated phone found this. The tests in Jest had not.
- A sideways list that starts sooner than the page doesn't always win: a quick finger passes both marks between two reports of where it is, and then the page took it. The filters and the row of coming bills are Gesture Handler's now while they are on a tab (`design/components/Sideways.tsx`), and what is further in goes first. The phone flicks the filters and the chart at four speeds to check.

### Defaults picked

- Photos of receipts keep going to Llama 4 Scout, whichever model is picked, because it is the one that reads them today.
- The usual model stays Llama 3.3 until a try on the real service shows that another one is better.
- When it isn't known whether Claude is connected (no answer within 3 seconds), Claude opens as before.
- When accounts are shown in their own currency, the button says "Per account", and a tap goes to USD.
- A page turns past the middle or with a flick. A page that isn't built yet is built when the swipe begins.

## 2026-12-26: Part 11, what a purchase really cost

On the same branch. Sankar wants one release and one install with all twelve parts, so parts 11 and 12 were built one after the other, each in commits of its own. A total that looks wrong can then be traced to one of them.

### What there is

- Money that came in is tied to the purchase it is for (`MoneyBack`, migration 0027): a card offer, a refund or cash back. The purchase then counts for what it cost, under its own category in its own month, and the money is no income. The list shows $50.00 with "$60.00, $10.00 back" under it. The account's own list keeps both amounts, so it still adds up to the balance.
- The Worker looks for pairs after each sync and import. One clear match is linked by itself. With several, the review list and Home ask "Which purchase is this $10.00 for?" with the likely ones, "It's cash back" and "None of these". Any entry that came in can be tied by hand too, with a search.
- "Money back" on a purchase notes an offer that will come. It counts once it is there. After 30 days without it there is an alert, "Money still to come".
- A credit card's page has its cash back: a rate by category with a yearly limit, and one for the rest. A purchase shows "About $1.80 cash back", and the card shows about how much has gathered and what was taken out.
- "Take cash back off spending" under Settings, "How money counts", is off.
- Claude can do the same through the connector: `link_money_back` and `expect_money_back`.

### How the totals are kept right

`countsUnder` in `packages/shared/src/policy/treatment.ts` says which day, category and amount an entry counts under. Reports, budgets, recaps, the plan for the month, day totals, list totals, the category page, the assistant's lookups and the connector all use it. `moneyBackTotals.test.ts` in the app and `money-back.test.ts` on the Worker compare all of those places for two sets of data: $10.00 back on a $60.00 purchase of the month before, and a purchase that simply cost $50.00. They have to be the same, also for a split purchase and with the zero floor on.

### Defaults picked

- A match is clear when the shop's name is in the credit's text, when you said the money would come, or when a refund is exactly the price of one purchase. Everything else is a question, and only for entries of the last 60 days that weren't reviewed.
- Money back on a split purchase comes off your biggest line. A refund that is split itself comes off the lines of the same category.
- A refund of a purchase you shared is divided like the purchase when it is at most 30 days old. Offers and cash back stay with the owner of the card.
- Cash back is worked out from the day the rates were typed in, so the past doesn't change. A refund lowers it, an offer doesn't. The yearly limit counts from January 1.
- "None of these" lets an entry count as it does today. A purchase left out of reports takes its money back along.
- By hand, money can be tied to a purchase on another account in the same currency.
- After a sync the matching runs only while the free plan's query budget allows it. The next sync catches up.

### What isn't known

- How each card company words an offer's credit. When the shop's name isn't in it, the question catches it.

## 2026-12-26: Part 12, asking only about what is unclear

On the same branch, in commits of its own after part 11. All twelve parts of [next-steps.md](next-steps.md) are built now.

### What there is

- One function says whether an entry needs a look, and why (`packages/shared/src/policy/review.ts`). The list to review, the count on Home, the dot on a row, two filters, the assistant (a new look-up, `review`) and Claude (`search_transactions` with `toReview`) all use it. Nothing is written for an entry that is filed.
- Each entry in the list says in one line why it is there: "Charged twice? $5.75 went here the same day too.", "Far above the usual $20.00 here.", "The AI is only 62% sure of the category." The transaction's page says the same.
- Money on a card that fits no purchase has "It's cash back" and "For no purchase" under it. A tap on the row opens it to pick the purchase.
- Settings, "What to ask me about": what's unclear (the start), everything new, or nothing. The same page opens what the app filed by itself.
- An alert about a second charge or an unusual amount and the question in the list are one: letting one go settles the other.

### Defaults picked

- You keep a category once for a shop, and the next time a guess of 60% or more is enough for the same category there. Without that, a shop the AI is 80% sure of would be asked about every week.
- A category from the bank or from a file isn't doubted, because it comes without a number to go by.
- An amount is odd when it is more than three times the usual at that shop (the middle one of at least three others in 400 days) and at least $20 or ₹1,000 above it. The nightly alerts keep their own limit of 20 units in every currency.
- Two equal charges within two days are asked about once for a shop. After you let such a pair pass, equal pairs there are taken as usual, like two bus tickets a day.
- Odd amounts, second charges and money that fits no purchase are asked about for 60 days. A missing category has no such limit.
- A pending entry waits until the bank has settled it. An entry left out of reports isn't asked about.
- The filter "Not reviewed" is "To review" now and finds what is asked. Saved views with it follow.

### What isn't known

- How sure the AI really is of Sankar's entries. The sample's numbers are invented. If too much is still asked after a week, `FAIR` and `SURE` in that file are the two numbers to change.

## 2026-12-26: Nine bugs from a review of the pull request

Sankar asked for a check of [pull request 97](https://github.com/ReddyAI/manaclaude/pull/97) before merging it, and then to fix the nine bugs it found. All are on the same branch, `claude/assistant-honest-and-usd-first`, each with a test.

### What was wrong and is fixed

- A refund of another amount used up an offer you were waiting for. Expected money is now matched by its exact amount, by the app itself and by hand.
- Undoing a wrong match lost the note that money would come. It is expected again, counted from its first day.
- A purchase showed a lower cost than the totals counted when its credit was left out of reports or became a transfer. The shown cost now counts the way the totals do, and a transfer ends the link.
- After a "no" the assistant could still say "Added $12" with nothing saved. "Nothing was saved." now follows the AI's sentence.
- "Edit $12 coffee to travel" was heard as "Add". "Edit" stays when the sentence says where the entry should go.
- Merging a category lost the cash back rate a card had for it.
- A refund that was unlinked stayed divided with the other person.
- Two late amounts on one purchase gave one alert for only one of them.
- Folding a budget group, the bills' grid or another display currency counted as "saved" for the assistant.

### Defaults picked

- An amount that differs from the expected one never settles it. If the card pays $9.50 for an offer noted as $10.00, press "Not coming" on the old one.
- After you press a button the assistant left to you, such as "Delete", it also says "Nothing was saved." when no change reached the app.
- When both merged categories have a rate, the one you keep stays.
- A refund is made whole again only when it was divided exactly like the purchase. A category or tag you gave your own part stays.
- A late alert you put away comes back only when another amount on that purchase becomes late.

### For the release

- Migration 0027 has one more column, `expected_amount`. It was changed in place because no backend has run it yet.

## 2026-12-27: The release after pull request 97 stopped at its backup

"Deploy to Cloudflare" on `33f0380` failed in "Pause, drain and make a verified encrypted backup". It changed nothing in the database or the Worker, and left saving paused, as every failed release does.

- The cause: part 11 added `money_back` to the relationships that a backup checks (`backend/recovery/data.ts`). A release makes its backup before it applies its own migrations, so production didn't have that table yet: "no such table: money_back". The run's log hides the text of such errors on purpose.
- The fix: a relationship is checked only when its table belongs to the migrations that are applied. A table that should be there and isn't still stops the backup, one check earlier.
- The tests only knew a database with every migration. A new one inspects the database after each migration from the twelfth to the one before the newest, and backs up and restores the last of those. A new table that is named in the recovery code too early now fails there.

To release after the fix is merged: Maintenance with mode off if saving is still paused, then "Deploy to Cloudflare" on main as usual.

The browser test "shows what was saved elsewhere when you come back" failed on the same pull request, on main's code as well. It took the newest entry of the sample, and on the 27th that can be half of a card payment, which the list shows under a joint name. It takes the newest ordinary entry now.

## 2026-12-27: The next update is planned, not built

Sankar tried the update of December 26 and sent twelve points. [plan-2026-12-27.md](plan-2026-12-27.md) has what the code does today, what the reference apps do and what to build, in three chunks: everyday screens and scrolling, backups with a record of changes and crash reports, then PINs, the lock and two-step sign-in. Sankar looks at each chunk before the next one begins. Only docs changed.

### What was found on the way

- The frame counter in Status doesn't count pictures that were never drawn, so "none came late" doesn't mean that scrolling was smooth.
- The comparison on the emulated phone compiled the app first. An APK installed by hand isn't compiled that way.
- The backup and the restore workflows have never been run on their own. The only backups are those that releases make, kept for 7 days, and nothing can put one back into production.
- `scanFromURLAsync` in expo-camera 58 looks for QR codes only, unless it is given the kinds.

## 2026-12-27: Chunk 1, everyday screens and smooth scrolling

Chunk 1 of [plan-2026-12-27.md](plan-2026-12-27.md), on the branch `claude/update-chunk-1`, with a commit for each step. No database change. Step 1.4 needs a backend release, the rest only a new APK. Sankar first wanted to open the pull request and merge it, and then asked for both to be done here once every check was green.

### What there is

- 1.1, Codes from a screenshot. "Use a screenshot" beside "Scan code" reads a gift card's or a pass's code from one picture, on the device (`features/passes/codePicture.ts`). Several codes show as a list to pick from. The copy in the cache is deleted.
- 1.2, Two corners. On a phone Settings is at the top right of every page and the AI at the bottom right, smaller and quieter than the cash "+" (`design/corner.ts`, `design/pageTrail.ts`). A wide screen is as it was.
- 1.3, Search in Settings. One index names every single setting (`features/settings/find/settingsIndex.ts`), and the pages and the assistant take their names from it. A test fails when a control on a settings page isn't in it, or when an entry isn't on any page.
- 1.4, Exchange rates. One row in Settings, Display, with Refresh. Status says so when a past rate is missing for money there really is. New rates are fetched for INR and for the currency of every account and entry (`backend/src/fx/service.ts`).
- 1.5, Retirement. Settings no longer has it, "Budgets and planning" is "Budgets", and Net worth lost its row. The way there is Accounts on a phone, the sidebar on a wide screen, and the search in Settings. Planning has the goals first.
- 1.6, Connections. The part under Accounts has the ways to add an account and your logins. A login says how many free ones are left, and that a Plaid login is used up for good. "Link a bank, card or broker" shows what works now, with "Needs a key first" and "Other countries" folded away.
- 1.7, Scrolling. The counter in Status is honest now: it counts the screen's refreshes that brought no new picture while something moved, and says on which page (`design/frames.ts`, also used by `e2e/android/frames.mjs`). Android gets a list of what to compile ahead (`modules/smoothness/android/src/main/baseline-prof.txt`), and Status says whether it has. What was measured is below.

The addendum asked for every connector on the Accounts screen, with those that can't be used greyed out. Sankar changed that on December 27. The registry keeps its entries, and an old login to a service that ended still shows with its name and why.

### Where the code differed from the plan

- The barcode reader for browsers (`barcode-detector`) loads its WebAssembly file from another site by itself. It ships with the app now, and a test compares it with the package's own.
- The cash "+" doesn't hide while the keyboard is up, and never did. The AI button does.
- Back in Settings always went to Home. Now that the gear is everywhere, it returns to the page it was pressed on.
- "Refresh" for rates looked only at the currencies of accounts, not at those of entries. It looks at both now.
- Plaid is switched off by a setting on the backend, not by a missing key. It is under "Needs a key first" all the same, since it needs something from you before it works.
- In a browser the long lists had no room below their last row: FlashList doesn't understand a style from Unistyles there. `List` has a `room` for that now.

### Defaults picked

- The scheduled fetch takes INR and one other currency in turn, as before. With three currencies or more, the newest rate of one can be a few runs old.
- "Other" in a form's currency choice offers every currency the app knows.
- A service with no free login left doesn't show under "Link a bank, card or broker".

### What the emulated phone showed

Android 16 at 120 Hz on GitHub's machines, three rounds with the builds taking turns. "Skipped" is the share of refreshes without a new picture. The two runs were on machines of different speed, so compare only within one.

First the same build, compiled in three ways (run 52126208600). Settings includes the first look over it here.

| Skipped while something scrolls | Not compiled | With a profile | Fully compiled |
| ------------------------------- | ------------ | -------------- | -------------- |
| Home, in the first seconds      | 14.3%        | 17.3%          | 10.7%          |
| Home                            | 1.4%         | 1.5%           | 1.4%           |
| Settings                        | 9.1%         | 7.9%           | 7.9%           |
| Transactions                    | 2.6%         | 2.1%           | 2.1%           |
| Turning tabs                    | 18.3%        | 17.0%          | 18.1%          |

Then with the first look over Settings counted by itself (run 52132119601). The first column is the code as it is now, before Android has compiled anything. The other two also had cards that don't clip their rows, which was tried and taken out again.

| Skipped while something scrolls | As it is, not compiled | Without the clip, not compiled | Without the clip, with our own profile |
| ------------------------------- | ---------------------- | ------------------------------ | -------------------------------------- |
| Home, in the first seconds      | 8.8%                   | 9.2%                           | 4.9%                                   |
| Settings, the first look        | 9.4%                   | 11.3%                          | 10.5%                                  |
| Settings                        | 0.8%                   | 0.3%                           | 0.6%                                   |
| Transactions                    | 1.6%                   | 0.6%                           | 0.3%                                   |
| Turning tabs                    | 10.6%                  | 10.5%                          | 10.3%                                  |

- On the second machine the goal of fewer than 2 in 100 is met on Settings and Transactions in the state a new install is in, except for the first look over Settings. On the slower first machine Transactions had 2.6.
- That the app isn't compiled, the likely cause in the plan, is not the reason. Our own profile halved what is skipped in the first seconds after a start and did nothing that can be told from chance elsewhere, so it stayed for that.
- What stands in the way on that first look is one stop of about 0.3 seconds. `e2e/android/trace.mjs` shows what it waits for: the graphics driver translates about ten drawing programs it hasn't met before (1.4 of 1.9 seconds with tracing on). The app's own part of a picture takes 0.3 ms. Android keeps the programs once they are translated.
- Nearly every late picture waits for the graphics, not for the app (0 to 1 against 30 to 60 on Settings). The processor plays the graphics chip there, so a real phone may show none of it, or a shorter stop.
- The cards without a clip were meant to save some of those programs. The first look got no better, so the change is out again.
- React Native's change 61220 ("Redraw scroll views in the same frame as their clipped children") could not be opened from here, only its title. By that it concerns lists that take rows out of the page once they are off the screen (`removeClippedSubviews`). Nothing in the app does that, and FlashList switches it off, so it most likely changes nothing here.
- Another glide behind a switch wasn't built. The plan wants it only when every picture is in time and it still feels different, and only Sankar's phone can say that.

### What isn't known

- Nobody has looked at the pictures of the new screens. The browser tests take them at 412 and 1280 px and check them for text that is cut off, covered or too faint, but the session that built this couldn't open them. They are in `passbook-pictures` on the page of the last "Browser tests" run.
- Why turning tabs leaves out about one picture in ten there. The late ones wait for the graphics too, but it wasn't looked into further, since the plan names Settings and Transactions.
- How long the first stop on Settings is on the phone. Status says it now: "The longest gap was ... ms, on Settings".
- Whether a real gift card's picture reads as well as the invented codes in the tests.

### For the release

- The backend's part is 1.4 only. It has no migration.

## 2026-12-27: Chunk 3, PINs, the lock and two-step sign-in

Chunk 3 of [plan-2026-12-27.md](plan-2026-12-27.md), on the branch `claude/update-chunk-3`. Sankar asked for it before chunk 2, and for its pull request to be opened and merged once every check was green. The backend is released once, by Sankar, when all chunks are built and tested. Until then the app has to work with the older backend, and does: what needs the newer one says so.

### What there is

- 3.1, A gift card's PIN (`features/passes/pin/`). Typed on a phone with the lock on, sealed there with AES-256-GCM, shown for 30 seconds after the finger or the app's PIN. The Worker keeps `passes.sealed_pin` and can't read it (migration 0028). The key comes from a recovery code of 28 letters that is shown once. A browser says "Open this on your phone".
- 3.2, The lock. After a finger is added to the phone, fingers wait until the PIN was typed once (`modules/lock/.../Fingers.kt`). A PIN is hashed 600,000 times, an older one anew the next time it is typed right. "Android APK" signs with Sankar's own key once the secrets `ANDROID_SIGNING_KEY` and `ANDROID_SIGNING_PASSWORD` exist, and does what it did until then (`apps/mobile/sign-apk.sh`, setup.md section 11).
- 3.3, Two-step sign-in (`backend/src/services/two-step.ts`, `features/two-step/`, Settings, "Two-step sign-in", migration 0029). Once it is on, `APP_API_TOKEN` opens one thing: `POST /v1/two-step/connect` with a code. Every device gets a token of its own, kept as a hash. Ten backup codes, a list of devices with "Sign out", and a code on the owner password page for Claude and Perplexity. Five wrong codes stop every further one for 15 minutes, counted in the database.
- The way out is the workflow "Turn off two-step sign-in" (`two-step-off.yml`, `operations.ts two-step-off`), with the approval a release needs. It was written and tested against a local database and has never been run. setup.md section 12 has the steps.

### Where the code differed from the plan

- The plan calls the ten codes of two-step sign-in recovery codes. In the app they are "backup codes", because the recovery code is already the one that opens the gift card PINs, and mixing the two up would cost somebody their PINs.
- "Two-step sign-in" is a page of its own under "Security" in Settings, beside "Lock". A browser has it too, where the lock isn't.
- `backend/recovery/cli.ts` reads files with `APP_API_TOKEN` only when it is started by hand. The release and the backup use a token of their own and go on as before. Started by hand while two-step sign-in is on, it now says to use the workflow.
- `POST /v1/mcp/clients` from a terminal (mcp.md) doesn't work with two-step sign-in on. The app's own "Connect an assistant" does.
- The page for the owner password asked for the password even when you pressed Cancel. It doesn't any more.

### What was tried outside the tests

- The lock on an emulated phone (`e2e/android/lock.mjs`). Hashing a PIN 600,000 times takes about one second there, so the lock says "Checking" meanwhile. Nobody has measured it on Sankar's phone.
- The PowerShell lines of setup.md section 11 on a Windows machine of GitHub, with a throwaway key: they put the key on the clipboard and leave none in Windows, and `sign-apk.sh` signs an APK with what they made.

### Defaults picked

- This phone is in the list of devices without "Sign out". "Forget token" on the Backend page takes it off the list.
- A device that was signed out drops its copy of the data the next time it opens with a connection. The address and the API token stay on it, so a code is all it takes to connect it again.
- When two-step sign-in is turned off, on any device or by the workflow, every device goes back to the API token by itself. That includes a signed-out one that still has the token.
- Assistants that are connected when it is turned on stay connected. mcp.md says how to cut them all off.
- A right code from the step before or after the present one counts, and each step's code counts once. A code that was used already gets its own sentence.
- Turning it on asks for the finger or the PIN when the lock is on. Turning it off and making new backup codes ask for a code.
- "Last used" is right to about ten minutes, so that not every request writes.
- Each request costs one more database query, which tells whether two-step sign-in is on. A sync leaves six of its fifty free, so nothing comes near the limit.

### What chunk 2 has to connect to

- Migrations go on at 0030.
- The record of changes: note each sign-in, each refused code and each removed device. The places are `connectDevice`, `turnOn`, `turnOff`, `replaceBackupCodes`, `signOutDevice` and `checkCode` in `backend/src/services/two-step.ts`. The way out empties the tables with SQL from outside the Worker, so it would have to write its own row.
- "Who" in that record can name the device: `c.get('device')` has its id, and `devices` its name.
- Never in the record or in a crash report: `sealedPin`, a recovery or backup code, the key of the authenticator app, a device's token (`pbd_`), what is typed into `two-step-code`, `pass-pin` and `recovery-typed`. In the database's own row the sealed PIN is called `sealed_pin`, so leaving out one of the two names isn't enough.
- Turning Android's own backup off (`allowBackup`) matters more now: the keys are in the Keystore and don't travel, but the copy of the data does.
- A backup holds the tables `two_step`, `two_step_codes` and `devices`. Putting an older one back signs out devices that connected after it, and brings back backup codes that were used since.

### What isn't known

- Whether a real authenticator app on Sankar's phone opens from "Open my authenticator app". The emulated phone has none.
- With the lock turned off the PINs don't show, but their key stays on the phone. While a phone still has its key, a new recovery code can only be made through "I lost it", which leaves the old PINs unreadable.
- A copied PIN or code is taken off the clipboard after a minute, also when something else was copied meanwhile with Passbook out of sight.
- After the update a finger opens Passbook again only once the PIN was typed.

### For the release

- Migrations 0028 and 0029. Nothing else has to be set.

## 2026-12-28: Chunk 2, backups, a record of every change, and crash reports

Chunk 2 of [plan-2026-12-27.md](plan-2026-12-27.md), on the branch `claude/update-chunk-2`. It is the last of the three. Sankar asked for its pull request to be opened, and merges it. Sankar then releases the backend once for all three chunks. Until then the app has to work with the older backend, and does: what needs the newer one says so.

### What there is

- Step 0, the test of chunk 3 on an emulated phone (`e2e/android/secrets.mjs`). It passes to its end on December 28, on an emulated Android 16 phone: a card's PIN is sealed there and opened again on a new phone with the recovery code, two-step sign-in is turned on, and a phone that was signed out comes back with a code. What stopped it before was the test: the card wasn't on the backend when the app connected, and it pressed Save or the keyboard where Android named a field under them. The app had no fault there.
- 2.1, Backups. "Back up production (encrypted)" runs every Sunday, on the commit the Worker says it runs, and keeps the file for 90 days. Saving is paused meanwhile and comes back by itself, also when the run is killed: the hold has an end (`maintenance.ts`). "Restore production from a backup" (`restore-production.yml`, `backend/recovery/production.ts`) puts one back, after typed words and the approval a release needs, and backs up what is there first. Status says when the last one was made, and after ten days without one an alert comes (migration 0030). Android no longer copies the app's files to the Google account (`allowBackup`). setup.md section 13 has the steps.
- 2.2, The record of changes (`backend/src/changes/`, migration 0031). Settings, Your data, "Activity" lists the last 180 days with filters and a search, and a transaction's page has "History" (`features/activity/`).
- 2.3, Crash and error reports (`packages/shared/src/api/problems.ts`, `backend/src/problems/`, `features/problems/`, `modules/exit-reasons`, migration 0032). A page that can't be drawn says "Something went wrong here" with "Try again" and "Go home", and everything around it goes on. Status, "Problems" lists what went wrong in the last 90 days, and "Copy for Claude" copies one as text. Workers Logs are on.

### Where the code differs from the plan

- The record is written by triggers in the database, not by each save. So every way a row can change is covered, the row for it is in the same batch by itself, and it costs no query of its own. One statement in front of each batch says who is at it (`changes/record.ts`). The plan wanted the rows as one JSON value like `db/bulk.ts`; there is nothing to send that way now.
- After adding a column to a recorded table, name it in `changes/recorded.ts` and make its triggers again in a new migration. `backend/test/changes.test.ts` fails until then and prints the SQL.
- What an error says is kept only when it is one of the sentences the engines, React or D1 use, which can quote nothing but names from the code (`safeMessage`). Any other is left out, since it could hold a name or an amount. The Worker checks a report again and refuses one that holds anything else.
- In a step, a button's test id is cut where it begins to say which one it is, and the keys of the lock and of an amount aren't noted at all. `features/problems/__tests__/steps.test.ts` looks for new test ids that end in a name.
- The module that asks Android why the app ended also writes down the class and the stack of a crash while the app goes down, because Android itself only says that there was one.
- An error in a press, a timer or work nobody waited for used to close the app. Now it is reported and the app goes on. Before the first page is there it still closes, since there is nothing to go on with.

### Defaults picked

- Not in the record: the order of categories, the moment an account's balance was read, holdings, receipts and shop orders themselves, and wrong codes while two-step sign-in is locked. A pass's notes are hidden like its code and PIN, because people write PINs there. Undoing an import is one row.
- "Copy for Claude" and "Problems" are in Status, also for reports that still wait on the phone.
- The same trouble in the Worker counts once a day, with how often. A bank or a source of exchange rates that is down is no problem of ours: it is a line in the log.
- At most ten reports wait on the phone and 500 are kept on the backend.
- An assistant that was connected before this release is "A connected app" until it renews its sign-in, within the hour.

### What was found on the way

- D1 takes no `LIKE` pattern over 50 bytes, so the search uses `instr`.
- On the emulated phone the title "Change pass" of a sheet showed as "Change". The title now has the whole width of the sheet.
- A save that is killed half-way leaves its entry in the maintenance ledger, and nothing takes it out. That is how it was built, so that a release never starts beside a save. A weekly backup can't be stopped by it for good, but a release would wait. "Maintenance", mode status, shows it as an active writer.

### What was tried outside the tests

- Crashes on an emulated Android 16 phone (`e2e/android/problems.mjs`, now part of "Android frames"). A page that breaks leaves the app going. An app that was made to crash, to crash in native code or to hang reported each of them after its next start, with the steps before it. Only the first of the three says where in the code, since Android gives no place for the other two there.
- Errors in a press, in a timer and in work nobody waited for, on the same phone, with a page made for it on a scratch branch. The app went on after each, and all three were reported.
- All 178 browser tests, and the pictures of every new screen at 412 and 1280 px.

### What isn't known

- The branch `claude/pictures-chunk-3` is only for running tests by hand. It has a page with errors made on purpose, so it must not be merged. It can be deleted.
- Nobody has run the weekly backup or the restore on Cloudflare. Both were tried against a local database and local files with invented data.
- A place in a report's stack reads "index.android.bundle:1:1234567". To find the line, build that commit with `npx expo export --platform android --source-maps` and look it up in the map.
- How the record grows with Sankar's own use. A row is a few hundred bytes, and a database on the free plan holds 500 MB. 1,000 changes a day for 180 days would be about 60 MB.

### For the release

- Migrations 0028 to 0032, all in the one release. Nothing else has to be set: no secret, no variable.
- The first Sunday before the release the weekly backup finds a Worker that can't end a pause by itself. It then skips itself with a notice and pauses nothing.

## 2026-12-28: Eight bugs fixed, found in a review of the three chunks

Sankar asked for a second look at chunks 1 to 3 before the one backend release, and then for all eight bugs it found to be fixed in one pull request, which Sankar merges. They are on the branch `claude/fix-review-bugs`, one commit for each. Every fix began with a test that failed.

### What is fixed

- A save that Cloudflare cut off half-way counted as running for good. A release pauses saving and waits for such a save, so it would have stopped with saving off, and "Maintenance" with mode off refused as well. Now a save that still runs says so every 5 minutes (`tracked` in `backend/src/maintenance.ts`), and one not heard of for 21 minutes is forgotten. The Worker that runs today can't do that, so "Deploy to Cloudflare" first waits for a moment without a save. When there is none within 22 minutes, it stops with nothing paused.
- What the assistant was told is kept in the record of changes, and so in the backups. A card's number or PIN could be in it. `saidToKeep` in `packages/shared/src/api/changes.ts` says what is kept now: nothing of a sentence with a PIN, code, password, gift card or card number in it, and "•••" for any long number. The Worker keeps no sentence at all with a card that is added, changed or deleted.
- "Amount: none, before none" for a changed budget, goal, bill, gift card or money back. The triggers of the record write the currency beside a changed amount now.
- Activity finds "512.50" and "$512.50", not only 51250.
- The search in Settings finds Activity, and leads to Status for problems, crashes, versions and backups.
- A house kept by hand is named on its price service's connection when it is linked, not after the first sync.
- New exchange rates come for every currency that something has an amount in: holdings, gift cards, goals, budgets and bills too.
- Activity says "Monday" or "Sunday" for the first day of the week, and "24.99%" for interest.

### What to know about it

- Migration 0031 was changed in place, because it has never run in production: the last release, on December 26, was before it. After the next release a change to a trigger needs a new migration, as `changes.test.ts` says.
- The test "never expires a crashed writer" promised that a crashed save blocks a release for ever. That promise is gone on purpose. The reason for it stays: a release never starts beside a save that still runs, and a new test lets one run for two hours. 21 minutes is longer than the 15 a scheduled run may take and the 20 that Cloudflare gives a Worker's old version. A request has no such limit while the app is connected, which is why a running save has to say so.
- D1's `meta.changes` counts what triggers write too. To know how many rows a write itself changed, let it return them (RETURNING). `reorder` in `services/categories.ts` still compares the count, and may: the order of categories isn't recorded.
- D1 takes no more than five SELECTs joined by UNION.
- Crash reports never held what was told or typed, and the assistant's own memory of the last five requests is gone when the app closes. Neither was changed. The AI you chose does get the whole sentence, since it has to act on it.
- Tried beside the tests, on a local copy with invented data: a release from the backend that runs today to this one, a weekly backup, and an older app. The changed screens were looked at at 412 and 1280 px. Nothing of it was tried on Cloudflare or on a phone.
- One slow test of the nightly jobs has 30 seconds now, like others in that file. It had timed out once on GitHub.

### Left for after the release

- One reader for a JSON body: the same few lines are in seven files (`api/{ai,app,edits,link,orders,passes,two-step}.ts`).
- What nothing uses: `currencyNoRateText`, `fetchOpenExchangeRates`, `fetchFrankfurterLatest`, `runDailyJobs`, `DonutChart`, `Spacer`, `listGroups`, `isActiveLink`, a few money helpers and `GET /v1/fx/backfill/progress`.
- `ago()` and `timeAgo()` do the same, and `newId()` is there three times.

### For the release

- Migrations 0028 to 0032, as before.
