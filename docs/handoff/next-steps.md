# What is left of the December 26 update

Read this first when you go on with the work. Sankar agreed to all twelve parts. Parts 1 to 11 are built on the branch `claude/assistant-honest-and-usd-first`. Part 12 comes right after, without a stop.

## How it goes

Sankar changed this on 2026-12-26. It replaces what an earlier version of this page said about merging and releasing.

1. Sankar releases the backend and installs the app once, with all twelve parts. So parts 11 and 12 follow each other, with one report after 12: what changed and how to try it. Then wait. Sankar says when to open the pull request.
2. Write tests with each part, and look at each new screen at 412 and 1280 px (`picture()` in the browser tests keeps pictures, see apps/mobile/e2e/README.md). Keep the docs and [claude-log.md](claude-log.md) up to date.
3. Before each report, run `npm run check` and the browser tests, and look once more for anything private. "Browser tests" and "Android APK" can be started by hand on GitHub for a branch without a pull request.
4. Never push to main, merge, or release the backend. Sankar does those. The release is "Deploy to Cloudflare" on main, step 6 in [setup.md](../setup.md); nothing should be merged into main while it runs.
5. After the release, send the install steps, with the points under "After installing".

Until then the phone has the version from before the lock, and the backend is the one released on December 26 at 04:31 UTC.

## Built already

The lock, the vibrations, the colours (Sankar picked graphite and blue) and the scrolling. The log has an entry for them, with what the emulated phone showed. The fix for ChatGPT's thrown-away answers is merged too and works from the next release on.

Parts 1 to 6 of this list: the assistant says "Added" only when something was saved and makes a missing cash account, it hears "at $12" as "add $12", its closing message goes by itself, every form starts in USD, the AI page says when there is no backend, and a used-up ChatGPT limit has a button to its usage page. Try asks a question as well and says what the model did. The log has an entry for them.

Parts 7 to 10: a list of Cloudflare's free models to pick from, Ask Claude looks first whether Claude was let in, a swipe turns from tab to tab in the phone's app, and each account's own currency is left to Settings, Display. The log has an entry for them too.

Part 11: money that came back is tied to its purchase, which then counts for what it really cost, and each credit card has its cash back rates. How it works is in [data-model.md](../data-model.md), "What a purchase really cost", and the log has the defaults. Perhaps later: our Chrome extension reads the clipped offers when the card's offers page is open. Read the card company's terms first.

## What Sankar has decided

- Passbook is the only name to be seen anywhere.
- USD is what everything starts with, and INR is the other choice.
- Speech is recognized on the phone, offline. Nothing goes over the internet for it unless Sankar asks for that after trying. Reading answers aloud was offered and not asked for.
- Nothing may cost extra. Cloudflare's free amount, the ChatGPT plan and Claude in its own app do the AI work, and keys stay a choice.
- Not every entry needs a look. The app asks only about what is unclear.
- Money that comes back lowers what the purchase cost. Estimated cash back stays out of the totals until it is switched on.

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
- Open a purchase that a card offer or a refund came back for, and see whether the two found each other. If the app asks which purchase it is, say how the bank words that credit: the wording isn't known yet, and with it the app can link the next one by itself.
- On a credit card's page, "What it pays": the rates for cash back. Every purchase from that day on shows about what it earns.
