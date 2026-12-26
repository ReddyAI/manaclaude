# What is left of the December 26 update

Sankar asked on December 26 to finish what was started, stop, and go on in the morning. This is the list to go on from. Everything here is agreed; nothing on it has code yet. The order is the one planned. "The plan stays as usual": build, run every check, open the pull request, merge once every test passes, wait for the Android build, then ask before the backend release and send the install steps.

## Built on the branch, not merged yet

The lock, the vibrations, the colours (Sankar picked graphite and blue) and the scrolling work. The log has an entry for them.

## 1. The assistant says "Added" only when something was saved

The AI answered "added" and the app believed it.

- Count what was really kept where it happens, in a new `data/kept.ts`: a change the backend took (`api()` in `data/backend/client.ts`, everything but GET, the assistant's own steps, Ask, Try, previews, the rate refresh and the settings that follow by themselves), `updateSettings`, and the choices kept on the phone. It also knows which changes are still on their way.
- `workWithAi` in `features/assistant/aiRun.ts` waits for those when the AI says it is done. When nothing was kept and the request or the answer speaks of a change, that goes into the log ("You said it was done, but nothing was saved...", one shared constant, since Try's practice page uses it too) and the AI looks once more. The second time it ends as stuck: `Nothing was saved. The AI said: "..."`.
- An answer to a question, or "Nothing was added", gets a new way to end, `told`, without the tick. After a button that is Sankar's to press, or a "no" to a question, the AI's word counts.
- No cash account in that currency (`cashRun.ts`): ask how much cash was in it before this, with "Start at $0" and "Don't add it" to tap, make it with `createCashAccount`, and go on with the same request.
- The backend's prompt says once more that a form's values are kept only after its (saves) button.

## 2. "Add $12" heard as "at 12"

- `asMeant()` in `cashCommand.ts`: at, ad, had, and, edit, a or an at the start, straight before an amount, means "add", unless another amount follows ("At 12 I had lunch for $15" is a time). "Had" only when for, on, at or from comes after the amount. "Add a $12 lunch" is cash too. The AI gets the corrected sentence as well.
- `speech/recognizer.ts`: give the phone's recognizer the words of money to expect ("add $12", dollars, rupees, spent), before the names.

## 3. The closing message goes by itself

- After 5 seconds, and longer when there is more to read (300 ms a word), it fades out and slides away. Touching it keeps it. Close fades it too. It stays while it asks something, is paused, or waits for a press.

## 4. USD first

- The starting currency of every form is the main currency, USD, whatever the app is shown in: `accounts/CashAccountSheet.tsx`, `planning/GoalSheet.tsx`, `recurring/AddRecurringSheet.tsx`, `passes/PassSheet.tsx`, `quickAddCurrency` in `transactions/cash.ts`, a new budget, `ManualAccountSheet`, `import/NewAccountForm`.

## 5. The AI page when the phone isn't connected

- A message at the top with a button that opens Settings, Backend. The services can't be ticked until then (`settings/sections/AiSection.tsx`). The same check on the other pages that need the backend.

## 6. Clear reasons when an AI fails, and a Try that says more

- `BackendError` gets the `trouble` the backend already sends. For a used-up ChatGPT limit there is a button to ChatGPT's usage page.
- Try asks a plain question and gives the practice page at once, the way real requests go (a second look included), and says both: it answers questions, and it can or can't press buttons, with what it did instead.

## 7. A model list for Cloudflare

- The models that are still free, checked against the live list of the account (`env.AI.models()`), and the picked one is used. Sentences for "paid plan only" (5035), "ended" (5028) and "today's free amount is used up" (3036).

## 8. Ask Claude checks the connection first

- `GET /v1/mcp/clients` says whether a Claude connector is signed in. When none is, show the steps, with a way to open Claude anyway.

## 9. Swiping between the five tabs

- Almost anywhere, the transaction list included. The page follows the finger and can be slid back. Charts, filter chips and the row of coming bills keep their own swipe, scrolling never turns the page, and the edges of the screen stay Android's Back. Off in forms, on pages opened from a tab, and while the assistant works. Stops at both ends.

## 10. "Native" off the currency button

- A tap goes USD, INR, USD + INR. The mode stays in Settings, Display as "Each account's own currency".

## 11. Everything together

- All nine parts of the check, the browser tests at both widths, pictures of the new screens, the docs, no build on a push in `android-emulator.yml` any more, a last look for anything private, the pull request, the merge and the Android build. Then ask Sankar for the backend release, and send the install steps with turning on the lock and trying the vibrations in them.

## Before going on

- The hourly check-in that picks the work up after a usage limit is switched off. Switch it on again first, and delete it once this update is merged, built and reported.

## Waiting for Sankar

- The backend release, which also brings the ChatGPT fix that is merged already.
- Which vibrations they like best.
- Whether speech may go over the internet when the phone has no offline pack.
