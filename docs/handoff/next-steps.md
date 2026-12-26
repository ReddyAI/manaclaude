# What is left of the December 26 update

Sankar asked on December 26 to finish what was started, stop, and go on in the morning. This is the list to go on from. Parts 1 to 10 are agreed. Parts 11 and 12 answer a question Sankar asked that night and wait for their yes. Nothing on the list has code yet. The order is the one planned. "The plan stays as usual": build, run every check, open the pull request, merge once every test passes, wait for the Android build, then ask before the backend release and send the install steps.

## Built on the branch, not merged yet

The lock, the vibrations, the colours (Sankar picked graphite and blue) and the scrolling. The log has an entry for them, with what the emulated phone showed.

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

## 11. What a purchase really cost

Asked for the same night, to build after the ten above. A $60.00 purchase with a clipped card offer ($10 back from $50) and 3% cash back costs $48.20, and the app should know.

How the money moves:

- The card is charged in full. The offer's credit comes later as an entry of its own (American Express: within 30 days as a rule, up to 90 days after the offer ends). Cash back becomes an entry only when it is redeemed.
- The bank links send an amount, a date and a description for each entry, and nothing about offers. So the app can't see a clipped offer, but it does see the credit.
- Today that credit counts as income, unless it has an expense category. Then it lowers that category in the month it arrives. Nothing ties it to the purchase.

To build:

- A link between a purchase and the money that came back for it, made like `TransferLink`: an offer, a refund or cash back, found by the app (`auto`), waiting for an answer (`suggested`), confirmed or rejected. A purchase can have several, a credit belongs to one purchase.
- The backend looks for it after each sync: same card, the shop's name in the credit's description, not more than the purchase, up to 120 days after it. One clear match is linked. With several or none there is one question in the review list, "Which purchase is this $10.00 for?", with the likely ones to tap and "None of these".
- `reportTreatment` counts linked money back against the purchase's category in the purchase's month, never as income. The balance and the account's own list keep both entries the way the bank has them.
- The list shows what it cost, $50.00, with "$60.00, $10.00 back" under it. The purchase's page shows the credit.
- "Money back expected" on a purchase, by hand or through the assistant ("I have a $10 offer on this"). It is shown as expected and counts once it has arrived. When it isn't there after 30 days, an alert says so.
- Cash back: each card's page gets its rates (by category, one for the rest, a yearly limit). A purchase shows "about $1.80 cash back" and the card shows what has gathered. Redeeming it counts against that, not as income. A switch under "How money counts" takes cash back off spending. It starts switched off, because the rate is a guess: American Express leaves services and entertainment out of its 3% for online shopping.
- On a purchase shared with friends a refund is shared too, while offers and cash back stay with the owner of the card, as `sharing/auto.ts` has it for cash back already.
- Perhaps later: our Chrome extension reads the clipped offers when the card's offers page is open. Read the card company's terms first.

## 12. Asking only about what is unclear

Every new entry from a bank lands in "To review" today. It counts at once and the review changes no total, so most of those looks are for nothing.

- An entry is filed by itself when the app is sure: a rule or Sankar's own earlier choice for that shop gave the category, or the AI is at least 90% sure, and nothing else about it is odd.
- It asks about: no category or a doubtful one, an amount far above the usual at that shop, the same amount at the same shop twice within two days, a credit that fits no purchase, and a purchase like one that was shared before. Each question says in one line why it is asked.
- Settings gets "What to ask me about": what's unclear (the start), everything new, or nothing.
- A filter in Transactions shows what the app filed by itself, to look it through any time.

## 13. Everything together

- All nine parts of the check, the browser tests at both widths, pictures of the new screens, the docs, no build on a push in `android-emulator.yml` any more, a last look for anything private, the pull request, the merge and the Android build. Then ask Sankar for the backend release, and send the install steps with turning on the lock and trying the vibrations in them.

## Before going on

- The hourly check-in that picks the work up after a usage limit is switched off. Switch it on again first, and delete it once this update is merged, built and reported.

## Waiting for Sankar

- The backend release, which also brings the ChatGPT fix that is merged already.
- A yes to parts 11 and 12, or what to change about them.
- Which vibrations they like best.
- After installing: what Settings, Status, Scrolling says on their phone after "Count the frames" and a scroll through Settings, above all the slowest frame. On the emulated phone the first look at Settings stops for a moment, and only the phone can tell whether that is real. If it is, have `e2e/android/frames.mjs` print what the longest stops wait for, then look for what is costly to draw on that page.
- Whether speech may go over the internet when the phone has no offline pack.
