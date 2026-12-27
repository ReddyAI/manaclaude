# What comes next

Three chunks are planned in [plan-2026-12-27.md](plan-2026-12-27.md). Chunk 1 is on main. Chunk 3 is built and was merged the same way, because Sankar asked for it before chunk 2 (December 27). Chunk 2 comes next and isn't started. Read this page and the newest entries of [claude-log.md](claude-log.md) before you go on.

## How it goes

1. Sankar says when chunk 2 begins. Build it on its own branch from the newest main. What it has to connect to in chunk 3 is in the log entry of chunk 3, under "What chunk 2 has to connect to". Its migrations start at 0030.
2. Sankar releases the backend once, when all chunks are built and tested ("Deploy to Cloudflare" on main, step 6 in [setup.md](../setup.md)). That brings the migrations 0028 and 0029, those of chunk 2, and the exchange rate part of chunk 1. Don't ask for a release before that. Nothing should be merged into main while it runs.
3. Until then every new app has to work with the backend that runs now. What needs the newer one says "Your backend needs an update first".
4. For anything new: write tests with it, and look at each new screen at 412 and 1280 px (`picture()` in the browser tests keeps pictures, see apps/mobile/e2e/README.md). Keep the docs and the log up to date.
5. Before each report, run `npm run check` and the browser tests, and look once more for anything private. "Browser tests", "Android APK" and "Android frames" can be started by hand on GitHub for a branch without a pull request.
6. Never push to main or release the backend. Open or merge a pull request only when Sankar asks for it. For chunks 1 and 3 Sankar asked for both, once every check was green. Ask once for chunk 2.

## What Sankar has decided

- Passbook is the only name to be seen anywhere.
- USD is what everything starts with, and INR is the other choice.
- Speech is recognized on the phone, offline. Nothing goes over the internet for it unless Sankar asks for that after trying. Reading answers aloud was offered and not asked for.
- Nothing may cost extra. Cloudflare's free amount, the ChatGPT plan and Claude in its own app do the AI work, and keys stay a choice.
- Not every entry needs a look. The app asks only about what is unclear.
- The Accounts screen shows only Sankar's own logins and ways to add one, no list of what can't be used (December 27, instead of the addendum's greyed-out list).
- Money that comes back lowers what the purchase cost. Estimated cash back stays out of the totals until it is switched on.

## After installing chunk 3, before the backend release

- Open Passbook with your PIN once. The finger works again after that.
- Add a finger in the phone's settings, then open Passbook: it wants the PIN once.
- Say whether typing the PIN feels slower than before.
- A gift card, "Change details", and Settings, "Two-step sign-in", both say that the backend needs an update first. That is right for now.

## After the backend release

- With the lock on, save a gift card's PIN, write down the recovery code, and press "Show".
- Settings, "Two-step sign-in": switch it on with your authenticator app, and keep the ten backup codes in your password manager.
- Then open the web app on the computer: it asks for a code once. Sign it out from the phone and look what it says.
- Sign the app with your own key (step 11 in setup.md), before you save PINs, or with the recovery code at hand: it takes one uninstall.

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
