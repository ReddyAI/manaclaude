# What is left of the December 26 update

Read this first when you go on with the work. Sankar agreed to all twelve parts. Parts 1 to 10 are built on the branch `claude/assistant-honest-and-usd-first`. Parts 11 and 12 have no code yet. They are the biggest, and Sankar decides after looking at part 10 when they come.

## How it goes

Sankar changed this on 2026-12-26. It replaces what an earlier version of this page said about merging and releasing.

1. Build in rounds, on the branch above. After each round, say what changed and how to try it, with pictures, and wait. Sankar says whether to go on or to open a pull request.
2. Write tests with each part, and look at each new screen at 412 and 1280 px (`picture()` in the browser tests keeps pictures, see apps/mobile/e2e/README.md). Keep the docs and [claude-log.md](claude-log.md) up to date.
3. Before each report, run `npm run check` and the browser tests, and look once more for anything private. "Browser tests" and "Android APK" can be started by hand on GitHub for a branch without a pull request.
4. Never push to main, merge, or release the backend. Sankar does those. The release is "Deploy to Cloudflare" on main, step 6 in [setup.md](../setup.md); nothing should be merged into main while it runs.
5. After the release, send the install steps, with the points under "After installing".

Until then the phone has the version from before the lock, and the backend is the one released on December 26 at 04:31 UTC.

## Built already

The lock, the vibrations, the colours (Sankar picked graphite and blue) and the scrolling. The log has an entry for them, with what the emulated phone showed. The fix for ChatGPT's thrown-away answers is merged too and works from the next release on.

Parts 1 to 6 of this list: the assistant says "Added" only when something was saved and makes a missing cash account, it hears "at $12" as "add $12", its closing message goes by itself, every form starts in USD, the AI page says when there is no backend, and a used-up ChatGPT limit has a button to its usage page. Try asks a question as well and says what the model did. The log has an entry for them.

Parts 7 to 10: a list of Cloudflare's free models to pick from, Ask Claude looks first whether Claude was let in, a swipe turns from tab to tab in the phone's app, and each account's own currency is left to Settings, Display. The log has an entry for them too.

## What Sankar has decided

- Passbook is the only name to be seen anywhere.
- USD is what everything starts with, and INR is the other choice.
- Speech is recognized on the phone, offline. Nothing goes over the internet for it unless Sankar asks for that after trying. Reading answers aloud was offered and not asked for.
- Nothing may cost extra. Cloudflare's free amount, the ChatGPT plan and Claude in its own app do the AI work, and keys stay a choice.
- Not every entry needs a look. The app asks only about what is unclear.
- Money that comes back lowers what the purchase cost. Estimated cash back stays out of the totals until it is switched on.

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
- Settings, AI, Cloudflare, Try. It says now what Llama 3.3 did in place of pressing Save. Then pick another model there and press Try again. The list was made from what Cloudflare writes, and only a try shows which ones can press buttons.
- Swipe between the tabs, also over the transaction list, a chart and the filters, and say whether the page keeps up with the finger.
- Settings, AI, ChatGPT, Try. A header that OpenAI leaves out is the likely cause of "could not answer", and only the real service can confirm it.
- The microphone, offline. If the phone has no offline pack, Sankar decides whether speech may go over the internet.
