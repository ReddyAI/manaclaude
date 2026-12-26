# What is left of the December 26 update

Read this first when you go on with the work. Sankar agreed to all twelve parts, and none of them has code yet. The order is the one planned.

## How it goes

1. Make an hourly check-in for the chat that does this, because Sankar wants the work to go on by itself after a usage limit. Delete it when everything is done.
2. Build the parts on a branch, with tests, and look at each new screen at 412 and 1280 px. Keep the docs and [claude-log.md](claude-log.md) up to date.
3. Run `npm run check` and the browser tests (`npm run e2e -w @manaclaude/mobile`), look once more for anything private, and open the pull request. Sankar wants it merged once every check has passed.
4. When all of it is merged and the Android build on main is done, start the backend release: "Deploy to Cloudflare" on main, step 6 in [setup.md](../setup.md). It waits for Sankar's approval on GitHub about 3 minutes after the start. Merge nothing into main while it runs.
5. Send the install steps, with the points under "After installing".

Sankar installs nothing before that. Until then the phone has the version from before the lock, and the backend is the one released on December 26 at 04:31 UTC.

## Built already

The lock, the vibrations, the colours (Sankar picked graphite and blue) and the scrolling. The log has an entry for them, with what the emulated phone showed. The fix for ChatGPT's thrown-away answers is merged too and works from the next release on.

## What Sankar has decided

- Passbook is the only name to be seen anywhere.
- USD is what everything starts with, and INR is the other choice.
- Speech is recognized on the phone, offline. Nothing goes over the internet for it unless Sankar asks for that after trying. Reading answers aloud was offered and not asked for.
- Nothing may cost extra. Cloudflare's free amount, the ChatGPT plan and Claude in its own app do the AI work, and keys stay a choice.
- Not every entry needs a look. The app asks only about what is unclear.
- Money that comes back lowers what the purchase cost. Estimated cash back stays out of the totals until it is switched on.

## 1. The assistant says "Added" only when something was saved

Sankar asked for $12 for lunch. The AI answered "added" with nothing saved, and the app believed it.

- A new `data/kept.ts` counts what was really kept: `noteKept()`, `countKept(promise)` for changes still on their way, `keptSoFar()` and `keptInTheEnd()`. `api()` in `data/backend/client.ts` counts every successful call but GET and the ones that keep nothing: `/^\/v1\/(assistant\/step|ai\/(ask|try|plan\/start)|fx\/refresh|settings$)|\/preview$/`. `updateSettings` and the choices kept on the phone (`pickVibration`, the lock) call `noteKept()` themselves.
- `workWithAi` in `features/assistant/aiRun.ts` waits for the changes on their way when the AI says it is done. When something was kept, it ends as it does today. When nothing was:
  - A question, or a request to show, find or compare something (also after "can you please"), ends with the answer and no tick.
  - When the request or the answer speaks of a change, a line goes into the log ("You said it was done, but nothing was saved...", one shared constant, since Try's practice page uses it too), `seen` starts over and the AI looks once more. The second time it ends as stuck: `Nothing was saved. The AI said: "..."`.
  - Anything else ends with the answer and "Nothing was saved."
  - After a button that is Sankar's to press, or a "no" to a question, the AI's word counts.
- Ending without a tick is a new phase, `told` (`state.ts`, `talk.ts`, `AssistantLayer.tsx`): the `bot` icon, the accent colour and the `selection` vibration. "Nothing was added." and "The form was closed..." in `cashRun.ts` use it. `aiRun.test.tsx`, `cashRun.test.tsx` and "leaves a delete to you" in `e2e/assistant.spec.ts` change with it.
- No cash account in that currency (`addCash` in `cashRun.ts`): ask "You don't have a USD cash account yet. I can make one and put this in it. How much cash did you have before this?", with "Start at $0" and "Don't add it" to tap. Make it with `createCashAccount` (called Wallet, or Wallet USD when there is one already), go on with the same request, and say at the end that it was made.
- The prompt in `backend/src/ai/assistant.ts` says once more that a form's values are kept only after its (saves) button.

## 2. "Add $12" heard as "at 12"

- `asMeant()` in `cashCommand.ts`, used by `startAssistant` so that the AI gets the corrected sentence as well: at, ad, had, and, edit, a or an at the start, straight before an amount, means "add", unless another amount follows ("At 12 I had lunch for $15" is a time). "Had" only when for, on, at or from comes after the amount. "Add a $12 lunch" is cash too (`AMOUNT_FIRST` in `amount.ts`).
- `speech/recognizer.ts` gives the phone's recognizer the words of money to expect ("add $12", dollars, rupees, spent) before the names, so the dollar sign has a better chance to stay.

## 3. The closing message goes by itself

- After 5 seconds, and longer when there is more to read (300 ms a word), it fades and slides away in about 400 ms. A timer started in `end()` of `assistant.ts` sets `leaving`, the `place` view in `AssistantLayer.tsx` fades, then `stopAssistant()` takes it away.
- Touching it keeps it. Close fades it too. It stays while it asks something, is paused, or waits for a press. `setPaceForTests` doesn't change the time.

## 4. USD first

- The starting currency of every form is the main currency in Settings, USD, whatever the app is shown in. `accounts/CashAccountSheet.tsx` has INR written into `EMPTY`. `planning/GoalSheet.tsx`, `recurring/AddRecurringSheet.tsx`, `passes/PassSheet.tsx` and `quickAddCurrency` in `transactions/cash.ts` follow what the app is shown in. `import/NewAccountForm.tsx`, which is also the form for an account added by hand, starts with none. Budgets and planned costs do it right already.

## 5. The AI page when the phone isn't connected

- Sankar had cleared the app, so the backend's address was gone and ticking a service did nothing. `settings/sections/AiSection.tsx` gets a message at the top with a button that opens Settings, Backend. The services can't be ticked until then.
- Most other pages that need the backend say so already (`features/backend/NeedsBackend.tsx`). Look for the ones that don't.

## 6. Clear reasons when an AI fails, and a Try that says more

- For a used-up ChatGPT limit the backend sends `trouble: "plan_limit"` already. `BackendError` in the app gets it, and there is a button to ChatGPT's usage page (`USAGE` in `settings/ai/PlanSheet.tsx`). OpenAI's guidelines for Sign in with ChatGPT want "Manage usage" as the main action there: https://developers.openai.com/siwc/ui-ux-guidelines
- Try told Sankar the same each time: Llama 3.3 "answered a practice page in under a second, but didn't press the right button". Why isn't known, because Try doesn't say what the model did.
- Try (`practise` in `backend/src/ai/assistant.ts`, `tryText` in `settings/ai/choice.ts`) asks a plain question and gives the practice page at once, the way real requests go, a second look included. `AiTryResponse` gets `answers` and `did`. The text says both: it answers questions, and it can or can't press buttons, with what it did in place of pressing Save.

## 7. A model list for Cloudflare

- For `workers_ai` there is no list today (`listModels` in `backend/src/ai/provider.ts`), the usual model always answers, and `ServiceSettings.tsx` hides the choice. Offer the models that are still free, a hand-picked list checked against the live one of the account (`env.AI.models()`), and use the one picked.
- Answers come as `{ response }`, `{ choices }` or `{ output }`, depending on the model.
- Sentences for Cloudflare's own reasons: 5035 (paid plan only), 5028 (the model has ended), 3036 (today's free amount is used up). A free account gets 10,000 neurons a day, and the app stops at 300 calls a day (`AI_DAILY_CALL_LIMIT`).
- On December 26 these were for the paid plan only: Kimi K2.6 and K2.7 Code, GLM 5.2, 5.3 and 4.7 Flash, Gemma 4 26B, Nemotron 3 120B, DeepSeek V4. Still to find out: `@cf/openai/gpt-oss-120b`, `@cf/qwen/qwen3.8-27b` and the Clef models.

## 8. Ask Claude checks the connection first

- `GET /v1/mcp/clients` says which assistants were allowed in (`listAssistants` in `assistants/ConnectedAssistants.tsx`). When Claude isn't one of them, `AskClaude.tsx` shows the steps to connect it, with a way to open Claude anyway.
- The backend can't see a connector that was removed inside Claude, so the text claims no more than that Claude was allowed in on that day.
- Sankar's Claude has the connector under the app's old name and was told to remove it and add it again as Passbook.

## 9. Swiping between the five tabs

- Almost anywhere, the transaction list included. The page follows the finger and can be slid back. Charts, filter chips and the row of coming bills keep their own swipe, scrolling never turns the page, and the edges of the screen stay Android's Back. Off in forms, on pages opened from a tab, while the assistant works and while several rows are picked. Stops at both ends. One light vibration when the page has turned, and the marker in the bar moves along. The phone app first, and nothing on wide screens, which have the sidebar.
- The tabs are `Tabs` from `expo-router/js-tabs` (`src/app/(tabs)/_layout.tsx`) with our own `navigation/TabBar.tsx`. A hidden tab is taken off the window and holds its updates (`navigation/tabScreen.tsx`, `data/HoldWhileHidden.tsx`), so the neighbour has to be back and drawn before the finger moves it.
- Two ways to build it: `expo-router/js-top-tabs`, which needs the native `react-native-pager-view`, or a pan of our own with Gesture Handler, which keeps the bar, the sidebar and the hidden tabs as they are.
- Areas with a swipe of their own: `charts/Charts.tsx` (its pan starts after 4 sideways and gives up after 12 up or down), `TileStrip`, `ChipRow`, `SpendingPulse` and `NetWorthHero`.
- The "Android frames" workflow can be started by hand for any branch. It opens the app on an emulated phone, tries the lock and measures scrolling (`apps/mobile/e2e/android/`). Have it measure the swipe too.

## 10. "Native" off the currency button

- A tap on `currency/CurrencyChip.tsx` goes USD, INR, USD + INR. The mode stays in the model and in Settings, Display (`settings/sections/DisplaySection.tsx`) as "Each account's own currency".

## 11. What a purchase really cost

Sankar asked how the app can know what was really paid when an offer or cash back comes later. A $60.00 purchase with a clipped card offer ($10 back from $50) and 3% cash back costs about $48.20.

How the money moves:

- The card is charged in full. The offer's credit comes later as an entry of its own (American Express: within 30 days as a rule, up to 90 days after the offer ends). Cash back becomes an entry only when it is redeemed.
- The bank links send an amount, a date and a description for each entry, and nothing about offers. So the app can't see a clipped offer, but it does see the credit.
- Today that credit counts as income, unless it has an expense category. Then it lowers that category in the month it arrives. Nothing ties it to the purchase.

To build:

- A link between a purchase and the money that came back for it, made like `TransferLink`: an offer, a refund or cash back, with the same statuses (`auto`, `suggested`, `confirmed`, `rejected`). Rejected ones are kept, so the app never proposes them again. A purchase can have several, a credit belongs to one purchase. It needs a table of its own (migration 0027).
- The backend looks for it after each sync and import, next to `runTransferMatcher`: same card, the shop's name in the credit's description, all credits together not more than the purchase, up to 120 days after it. One clear match is linked. With several or none there is one question in the review list, "Which purchase is this $10.00 for?", with the likely ones to tap and "None of these". A sync may make only so many database queries on the Free plan (`backend/src/sync/apply.ts` counts them).
- How a card company words such a credit isn't known yet. When the shop's name isn't in it, the question catches it.
- Linked money back lowers the purchase's category in the purchase's month and never counts as income. Reports go by an entry's own date and category today. So there has to be one helper next to `reportTreatment` that says which month and category an entry counts under, and everything that adds up by month or category uses it: `policy/summary.ts`, budgets, reports, recaps and the Claude connector.
- Money back that is tied to nothing counts as it does today (check 5.2 in [backend-plan.md](../backend-plan.md), and the setting under "How money counts").
- The list shows what it cost, $50.00, with "$60.00, $10.00 back" under it. The purchase's page shows the credit. The balance and the account's own list keep both entries the way the bank has them.
- "Money back expected" on a purchase, by hand or through the assistant ("I have a $10 offer on this"). It is shown as expected and counts once it has arrived. When it isn't there after 30 days, an alert says so.
- Cash back: each card's page gets its rates (by category, one for the rest, a yearly limit). A purchase shows "about $1.80 cash back" and the card shows what has gathered. Redeeming it counts against that and is no income. A switch under "How money counts" takes cash back off spending. It starts switched off, because the rate is a guess: American Express leaves services and entertainment out of its 3% for online shopping.
- On a purchase shared with friends a refund is shared too, while offers and cash back stay with the owner of the card, as `sharing/auto.ts` has it for cash back already.
- Perhaps later: our Chrome extension reads the clipped offers when the card's offers page is open. Read the card company's terms first.

## 12. Asking only about what is unclear

Every new entry from a bank lands in "To review" today (`transactions/reviewQueue.ts`). It counts at once and the review changes no total, so most of those looks are for nothing.

- An entry is filed by itself when the app is sure: a rule or Sankar's own earlier choice for that shop gave the category, or the AI is at least 90% sure (`aiCategoryConfidence`), and nothing else about it is odd.
- It asks about: no category or a doubtful one, an amount far above the usual at that shop, the same amount at the same shop twice within two days, a credit that fits no purchase, and a purchase like one that was shared before. Each question says in one line why it is asked.
- The nightly job finds unusual amounts and double charges already (`findAlerts` in `backend/src/ai/jobs/alerts.ts`), so an open alert on an entry can be the question. It leaves out two charges that have separate ids at the bank. The review asks about those too, because a shop can charge twice by mistake.
- Categories come from the nightly job as well. An entry without one isn't asked about until that job had its turn, the way `CATEGORY_WAIT_DAYS` in `sharing/auto.ts` waits.
- Nothing is written for an entry that is filed. One function in `packages/shared` works out from the entry and the setting whether it needs a look, and why, and the list, the count on Home, the assistant and the Claude connector all use it. Changing the setting then brings entries back.
- Settings gets "What to ask me about": what's unclear (the start), everything new, or nothing.
- A filter in Transactions shows what the app filed by itself, to look it through any time.

## After installing

- Turn on the lock under Settings, Lock.
- Try the three vibrations under Settings, Appearance, "How it vibrates", and say which one is best.
- Settings, Status, "Count the frames", then scroll through Settings. The slowest frame counts most: on the emulated phone the first look at Settings stops for a moment, and only the real phone can tell whether that is real. If it is, have `frames.mjs` print what the longest stops wait for, then look for what is costly to draw on that page.
- Settings, AI, ChatGPT, Try. A header that OpenAI leaves out is the likely cause of "could not answer", and only the real service can confirm it.
- The microphone, offline. If the phone has no offline pack, Sankar decides whether speech may go over the internet.
