# Browser tests

Playwright tests for the exported web build, run against a local Worker. They live here, not in `npm run check`; GitHub runs them as the separate "Browser tests" check on pull requests (`.github/workflows/e2e.yml`).

## Run them

```bash
export PATH=/opt/node24/bin:$PATH        # in the cloud container
npm run e2e -w @manaclaude/mobile
```

Playwright needs Chromium once: `npx playwright install chromium` (the cloud container already has it). One run takes a few minutes, most of it the web export.

Options, all environment variables:

- `E2E_WEB_DIR=<folder>`: use a web export you already made (`npx expo export --platform web --output-dir <folder>`) instead of exporting again.
- `E2E_PORT_BASE=8790`: the static server uses this port, the 412 px Worker the next one and the 1280 px Worker the one after. The two after those are the stand-in AI and the made-up shops.
- `E2E_OUT_DIR=<folder>`: where failure screenshots (and on CI the HTML report) go. Defaults to a folder in the system's temporary directory, never the repo.
- `E2E_PICTURES_DIR=<folder>`: some tests put a picture of the window there (`picture()` in `fixtures.ts`), to look at a new screen at both widths. With or without it they check that nothing on it is cut off, covered, too faint or without a name.
  On GitHub a run started by hand keeps them as the artifact `passbook-pictures`.
- `E2E_SLOW=3`: slows Chromium's processor this many times. GitHub's computers are slower than most, and what goes wrong only there shows up this way.
- `E2E_KEEP_RUN_DIR=1`: keep the run folder (Worker logs, databases) instead of deleting it.

## What one run does

`harness/globalSetup.ts`:

1. Makes a temporary folder outside the repo.
2. Exports the web build into it, with the Chrome extension to download (unless `E2E_WEB_DIR` is set), and serves it.
3. Writes a throwaway `.dev.vars` there with invented values and `ALLOW_SAMPLE_SEED=true`. The only provider set up is a stand-in for an AI service on this computer (port base plus 3), which answers only while a test runs it (`harness/fakeAi.ts`).
4. For each screen width: applies every migration to a fresh database, starts `wrangler dev --local`, calls `POST /v1/dev/seed`, then plants what the tests look for (`harness/plant.ts` through the Worker's routes, `fixtures/plant.sql` for rows no route can make).
5. After a failure Playwright goes on in a new process, for the second try GitHub allows and for the tests after it. The Worker of that width then starts over with a fresh database, so nothing finds what an earlier try saved. The same goes for `--repeat-each`.
6. Stops the Workers and deletes the folder when the run ends. (`wrangler dev` itself leaves bundling temp files in `backend/.wrangler/tmp`, which git ignores.)

Each test opens the app with the Worker's address and token in the browser's `localStorage` (`passbook.backendUrl`, `passbook.apiToken`), waits for `GET /v1/dataset`, and fails on any page error or console error. Results are read back from the Worker's own API.

## What is planted

The local Worker's sample rates cover USD, INR and EUR only, so CHF has no rate:

- a CHF cash wallet "Zurich wallet" with a CHF expense "Migros" today, and a CHF budget on "Fees" this month;
- VTI held, bought and priced in CHF, and the "Xfinity internet" bill in CHF;
- two unlinked halves of a transfer between Everyday Checking and High-Yield Savings;
- an INR cash expense "E2E old chai stall" from 220 days ago, older than the oldest sample INR rate (150 days);
- for History sources: a Monefy entry in Everyday Checking the day before the cutoff the history spec uses, and two bank transactions held for review one and two days after it (no provider can be called, so they are written as a sync under a policy would leave them, with the Worker's own signature).

## Files

- `screens.spec.ts`: every main screen loads.
- `missing-rates.spec.ts`: the lines from blocks L, M, O and R that name what a total leaves out.
- `actions.spec.ts`: adding an account by hand, Look for transfers now, Run AI jobs now, the File layouts tab.
- `history.spec.ts`: History sources and bank reviews on the real Worker: keep both and skip, a cutoff that would split saved history refused and a fitting one saved with a month for the bank, then a Monefy file read under it, with the rows the bank owns left out. Everything read back from the Worker.
- `rates.spec.ts`: the exchange rate and its Refresh are in Settings, Display, also at the old address of the page for rates, and Status says how far back INR rates go and that CHF has none (block V).
- `handmade.spec.ts`: a subscription added by hand and deleted, and a tag made from a transaction and saved on it.
- `transactions.spec.ts`: the transactions of a search get a category together and go out as a spreadsheet, and a purchase is split by hand and put back.
- `sharing.spec.ts`: a purchase shared with someone new, the next one at that shop divided by the app itself, what the person owes, then all of it taken back.
- `money-back.spec.ts`: a refund tied to its purchase and taken off again, a card's cash back rates, and the review list with why each entry is in it, before and after "What to ask me about" is changed.
- `bills.spec.ts`: a bill's name and amount changed by hand, and an older charge put on a bill and taken off again.
- `spending-plan.spec.ts`: an income and a planned cost change what is left to spend, and a card with its day, smallest payment and rate gets a payoff plan.
- `export.spec.ts`: everything in one ZIP and the transactions as a spreadsheet, opened and added up again, with no key in either.
- `planning.spec.ts`: Planning's range of outcomes gives the same answer after a reload, says it is an estimate, and updates within 2 seconds with Chromium's CPU slowed four times (block W).
- `layout.spec.ts`: in all three looks, light and dark, five screens have no text below WCAG AA contrast, nothing cut off or overlapping, no sideways scrolling and no control without a name (block U).
- `corner.spec.ts`: on a phone, 360 px wide as well, Settings is at the top right and the AI at the bottom right of every page, the last row scrolls clear of the buttons, and Back in Settings returns to where you were.
- `looks.spec.ts`: a look's own text sizes are used when it was chosen on another device, and as soon as it is chosen in Settings, without leaving the page.
- `settings-search.spec.ts`: the search in Settings finds a setting by another word and misspelt, opens its page, scrolls to it and tints it, and it finds Activity, and Status by what it shows.
- `tabs.spec.ts`: a page opened from a tab is there with no empty screen in between, and the long list in a tab under it doesn't grow. A tab you are not on is out of reach (no drawing, no Tab key, no screen reader), and is as you left it when you return.
- `assistant.spec.ts`: the assistant adds cash and leaves the entry open, asks for a missing amount, makes a cash account that is missing, sets a budget through the stand-in AI with a second look before it saves, doesn't believe one that says "added" with nothing saved, leaves a delete to the person, takes its closing message away by itself, answers a question after looking things up, and uses the key, model and thinking picked in Settings. Everything it saved is read back from the Worker.
- `set-up.spec.ts`: without a backend the AI page says so and leads to where it is set, and the cash form starts in dollars while the app is shown in rupees.
- `speaking.spec.ts`: what is said is written down in the assistant's sheet, in its questions and on Ask, and done only after a press. A stand-in takes the place of the browser's speech recognition. Without an offline one there is no microphone.
- `chatgpt-plan.spec.ts`: a ChatGPT plan is linked in Settings through a stand-in for its sign-in page (`harness/fakeChatGpt.ts`), answers a question and a practice page, says when its limit is used up with a button to ChatGPT's usage page, and is unlinked.
- `ask-claude.spec.ts`: Ask Claude opens a new tab with the question filled in (a blank page of our own stands in for claude.ai), and what something else saved meanwhile is there when you come back to the app.
- `passes.spec.ts`: a barcode reader reads ten kinds of code off pictures of the screen, a gift card is added through the form, a code is read off a screenshot with nothing loaded from another site, a gift card's PIN stays hidden in a browser and on the card, and gift cards count in net worth once switched on.
- `two-step.spec.ts`: two-step sign-in is turned on by scanning the code on the screen (`harness/authenticator.ts` is the authenticator app), a second browser and an AI assistant are let in with a code, the second browser is signed out and loses its copy of the data, and it is turned off again.
- `orders.spec.ts`: the Chrome extension for Amazon and Target orders in a real Chromium, with made-up shops behind the shops' own addresses (`harness/fakeShops.ts`): a code made in the app connects it, orders of both shops come in and find their charges, a charge is split by item, undone and split again, the rest in one go, and a disconnected extension is told so. At 1280 px only.
- `venmo.spec.ts`: a Venmo statement names the bank's Venmo payment, keeps the rest in a Venmo account with the statement's balance, and an undo takes all of it back.
- `activity.spec.ts`: a change made in the app is in Activity with what it was before, is found by kind and by a word, and is in the History on its transaction's page. An amount is said in its currency and found the way it is shown.
- `problems.spec.ts`: a page that can't be drawn says so while the rest of the app goes on, the Worker gets the report, and Status lists it and copies it as text.
- `audit.spec.ts`: the full screen-by-screen check of block U, every screen and sheet in every look and scheme. It only runs with `E2E_AUDIT=1` (`E2E_AUDIT=1 npm run e2e -w @manaclaude/mobile -- audit`), takes about 25 minutes, never fails on a finding, and writes screenshots and `audit.json` per look under `E2E_OUT_DIR/audit/`. `harness/audit.ts` holds the checks both use.
