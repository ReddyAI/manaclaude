# What comes next

Three chunks are planned in [plan-2026-12-27.md](plan-2026-12-27.md). Chunk 1 is built. On December 27 Sankar asked for its pull request to be opened, and merged once every check was green. Chunks 2 and 3 aren't started. Read this page and the newest entries of [claude-log.md](claude-log.md) before you go on.

## How it goes

1. Once chunk 1 is on main, Sankar releases the backend ("Deploy to Cloudflare" on main, step 6 in [setup.md](../setup.md)) and installs the new APK. Chunk 1 has no migration of its own (0027 belongs to the update before it). The release changes which exchange rates are fetched, and the app works with the older backend too. Nothing should be merged into main while a release runs.
2. Sankar tries it with the points below and says when chunk 2 may begin. Build one chunk only, on its own branch from the newest main.
3. For anything new: write tests with it, and look at each new screen at 412 and 1280 px (`picture()` in the browser tests keeps pictures, see apps/mobile/e2e/README.md). Keep the docs and the log up to date.
4. Before each report, run `npm run check` and the browser tests, and look once more for anything private. "Browser tests", "Android APK" and "Android frames" can be started by hand on GitHub for a branch without a pull request.
5. Never push to main or release the backend. Open or merge a pull request only when Sankar asks for it. The ask of December 27 was about chunk 1, so ask once for the next chunk.

## What Sankar has decided

- Passbook is the only name to be seen anywhere.
- USD is what everything starts with, and INR is the other choice.
- Speech is recognized on the phone, offline. Nothing goes over the internet for it unless Sankar asks for that after trying. Reading answers aloud was offered and not asked for.
- Nothing may cost extra. Cloudflare's free amount, the ChatGPT plan and Claude in its own app do the AI work, and keys stay a choice.
- Not every entry needs a look. The app asks only about what is unclear.
- The Accounts screen shows only Sankar's own logins and ways to add one, no list of what can't be used (December 27, instead of the addendum's greyed-out list).
- Money that comes back lowers what the purchase cost. Estimated cash back stays out of the totals until it is switched on.

## After installing chunk 1

- Gift cards and passes, add one, "Use a screenshot": a real picture of a gift card, and one with two codes on it.
- The gear at the top right and the AI above the "+": say whether they are in the way, and whether the two round buttons can be mixed up.
- Settings, search: words you would use yourself. Say which ones find nothing.
- Settings, Display: the rate and Refresh. Settings, Status says so if a past rate is missing.
- Accounts, Connections: whether each login says what you need, and nothing more.
- Settings, Status, "Count the frames": switch it on, scroll through Settings, Transactions and Home, and send what it says. It should be under 2%, and the longest gap tells whether the first stop on Settings is real on the phone. Do it once right after installing and once a day later, when Status says that Android has prepared this version. If every picture is in time and it still feels unlike the phone's own lists, the next step is another glide behind a switch.

## Still to try from the December 26 update

- Turn on the lock under Settings, Lock.
- Try the three vibrations under Settings, Appearance, "How it vibrates", and say which one is best.
- Settings, AI, Cloudflare, Try. It says now what Llama 3.3 did in place of pressing Save. Then pick another model there and press Try again. The list was made from what Cloudflare writes, and only a try shows which ones can press buttons.
- Swipe between the tabs, also over the transaction list, a chart and the filters, and say whether the page keeps up with the finger.
- Settings, AI, ChatGPT, Try. A header that OpenAI leaves out is the likely cause of "could not answer", and only the real service can confirm it.
- The microphone, offline. If the phone has no offline pack, Sankar decides whether speech may go over the internet.
- Open a purchase that a card offer or a refund came back for, and see whether the two found each other. If the app asks which purchase it is, say how the bank words that credit: the wording isn't known yet, and with it the app can link the next one by itself.
- On a credit card's page, "What it pays": the rates for cash back. Every purchase from that day on shows about what it earns.
- "To review" on Home is much shorter than before. Each entry says why it is asked. Look through "Filed by the app" once (Settings, "What to ask me about", "What the app filed by itself") and say whether anything in there should have been asked.
