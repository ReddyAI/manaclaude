# Setup

This is everything you do by hand, once. After it, a push to main builds the Android APK by itself, but nothing reaches Cloudflare until you start a release in GitHub Actions and approve it (step 6). You never type a secret on a command line: all of them go into GitHub, and the deploy workflow copies them into Cloudflare.

Provider dashboards (Plaid, SnapTrade, Sophtron, SimpleFIN, Zerodha, Open Exchange Rates) change their menus from time to time. The build environment could not open them, so the paths below come from memory of how they were laid out. If a label differs, look for the same word nearby.

## What you need

- A free Cloudflare account.
- Admin rights on the GitHub repository ReddyAI/manaclaude (to add secrets).
- A password manager, to keep the random values you invent below.

## 1. Turn on R2 once

R2 holds receipts and statement files. Cloudflare asks you to switch it on yourself, and the workflow cannot do that for you.

1. Sign in at dash.cloudflare.com.
2. In the left menu open R2 Object Storage.
3. Press the button to get started or enable R2. Cloudflare may ask for a payment card. The first 10 GB stays free, and Passbook will use far less.

If you skip this, the deploy stops at the "Create or reuse Cloudflare resources" step with a message that says R2 is not turned on. Do this step, then run the workflow again.

## 2. Make the Cloudflare API token

1. In Cloudflare open My Profile, then API Tokens, then Create Token.
2. Choose "Create Custom Token" (or start from the "Edit Cloudflare Workers" template and check the rows against the list below).
3. Add these permission rows. Each row has three dropdowns: the first says Account, the second is the permission group, the third is the level.

| First dropdown | Permission group   | Level |
| -------------- | ------------------ | ----- |
| Account        | Workers Scripts    | Edit  |
| Account        | D1                 | Edit  |
| Account        | Workers R2 Storage | Edit  |
| Account        | Workers KV Storage | Edit  |
| Account        | Cloudflare Pages   | Edit  |
| Account        | Account Settings   | Read  |

4. Under Account Resources choose Include, then your account. Leave Zone Resources empty; Passbook uses no custom domain.
5. Create the token and copy it right away. Cloudflare shows it once.

These are the rows Cloudflare's own Workers token template and third-party guides list for this kind of deploy. (An earlier version of this guide had a seventh row, SSL and Certificates. It is no longer needed, and you can remove it from the token.)

Find your Account ID on the Cloudflare dashboard home page: open your account's menu (the three dots next to the account name) and choose Copy account ID.

## 3. Add the GitHub secrets

In GitHub open the repository, then Settings, then Secrets and variables, then Actions, then New repository secret. Add one secret per row. Only the first three are needed to deploy. The rest can be added whenever you have them; after you add one, run the deploy again (step 6).

| Secret name            | What goes in it                                                                                                                                                                                                                                                                                                                 | Needed for                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| CLOUDFLARE_API_TOKEN   | The token from step 2                                                                                                                                                                                                                                                                                                           | Everything                    |
| CLOUDFLARE_ACCOUNT_ID  | The account ID from step 2                                                                                                                                                                                                                                                                                                      | Everything                    |
| BACKUP_PASSPHRASE      | A password from your password manager's generator, 40 or more random characters, kept in your password manager. Every backup is locked with it, and everybody who is signed in to GitHub can download the locked file, because the repository is public. So it has to be too long to guess. Without it you can't read a backup. | Every release and backup      |
| APP_API_TOKEN          | A long random string you invent (40 or more characters, from your password manager's generator). The app sends it with every request.                                                                                                                                                                                           | The app talking to the Worker |
| MCP_OWNER_PASSWORD     | A password you invent. You type it on the sign-in page when you connect Claude or Perplexity.                                                                                                                                                                                                                                   | MCP                           |
| CREDENTIALS_SECRET     | A second long random string (40 or more characters). It encrypts the saved bank logins in the database. Save a copy in your password manager. Do not change it later: every saved login would become unreadable and you would have to link the accounts again.                                                                  | Linking accounts and syncing  |
| OXR_APP_ID             | The Open Exchange Rates app ID (see below)                                                                                                                                                                                                                                                                                      | Hourly exchange rates         |
| PLAID_CLIENT_ID        | Your Plaid client ID                                                                                                                                                                                                                                                                                                            | Plaid                         |
| PLAID_SECRET           | The Plaid secret for the same environment                                                                                                                                                                                                                                                                                       | Plaid                         |
| PLAID_ENV              | The word sandbox or production                                                                                                                                                                                                                                                                                                  | Plaid                         |
| SNAPTRADE_CLIENT_ID    | Your SnapTrade client ID                                                                                                                                                                                                                                                                                                        | SnapTrade                     |
| SNAPTRADE_CONSUMER_KEY | Your SnapTrade consumer key                                                                                                                                                                                                                                                                                                     | SnapTrade                     |
| SOPHTRON_USER_ID       | Your Sophtron user ID                                                                                                                                                                                                                                                                                                           | Sophtron                      |
| SOPHTRON_ACCESS_KEY    | Your Sophtron access key                                                                                                                                                                                                                                                                                                        | Sophtron                      |
| KITE_API_KEY           | The API key of your Kite Connect app                                                                                                                                                                                                                                                                                            | Zerodha direct                |
| KITE_API_SECRET        | The API secret of the same app                                                                                                                                                                                                                                                                                                  | Zerodha direct                |
| TWELVEDATA_API_KEY     | Optional. A Twelve Data API key, for closing prices when Yahoo Finance doesn't answer                                                                                                                                                                                                                                           | Prices                        |
| TIINGO_API_TOKEN       | Optional. A Tiingo API token, for the same (US listings and crypto)                                                                                                                                                                                                                                                             | Prices                        |
| EODHD_API_KEY          | Optional. An EODHD API key, for the same                                                                                                                                                                                                                                                                                        | Prices                        |
| ANTHROPIC_API_KEY      | An Anthropic API key. Optional, and easier to paste in the app (Settings, AI), where the keys for ChatGPT, Gemini and other services go too. Passbook's AI uses Cloudflare Workers AI until you pick another one. It bills per use.                                                                                             | Claude as the AI provider     |

A secret that is not set is skipped. A Worker secret that already exists in Cloudflare is left alone when the GitHub secret is missing, so removing a GitHub secret does not remove it from the Worker. To remove one for good, delete it in the Cloudflare dashboard under Workers & Pages, manaclaude-api, Settings, Variables and Secrets.

## 4. Where each provider's keys come from

All of these have a free personal route. Sign-ups and key pages:

- Plaid (dashboard.plaid.com). Sign up, then open Developers and Keys. The client ID is the same everywhere; the secret differs per environment. Use sandbox while testing with fake banks. The free Trial plan gives 10 lifetime logins and uses the production environment, so set PLAID_ENV to production once you are approved for it. Keep those 10 logins for banks Sophtron and SimpleFIN cannot read. Passbook does not call Plaid at all until you ask for it to be turned on (see step 7).
- SnapTrade (snaptrade.com). Sign up for the Personal (free) plan in their dashboard. It shows a client ID and a consumer key. It covers Robinhood, E*TRADE and Zerodha with up to 20 connections.
- Sophtron (sophtron.com). Create a personal developer account and open the API or developer page. It shows a user ID and an access key. Free for personal use, 10,000 requests a month.
- Zerodha Kite Connect (developers.kite.trade). Sign in with your Zerodha login, open My apps, and create an app of the free Personal type. Kite shows the API key and API secret on the app's page. The same page has a Redirect URL field (see step 5).
- Open Exchange Rates (openexchangerates.org). Sign up for the free plan, then open the App IDs page and copy the default app ID. The free plan allows hourly updates and a USD base, which is what Passbook uses.

## 5. Register the Zerodha redirect URL

Kite sends your browser back to the Worker after you log in to Zerodha. The Worker only accepts the address you register.

1. Find your workers.dev name. The first deploy prints the full address in the run summary (step 6). It looks like manaclaude-api.<my-subdomain>.workers.dev. <my-subdomain> is your Cloudflare workers.dev subdomain.
2. In the Kite developer console open your app and set the Redirect URL to:

https://manaclaude-api.<my-subdomain>.workers.dev/v1/link/zerodha_kite/callback

with your own subdomain in place of <my-subdomain>. The run summary also prints this exact line.

3. Save the app. In Passbook, Accounts, then the + button, then Zerodha Kite, opens the Kite login and comes back to the app by itself.

Zerodha ends your Kite login every morning (around 6 am India time). That is Zerodha's rule. The Accounts screen then shows a "Log in to Zerodha" button: one tap opens the Kite login, and after you sign in the app syncs. No new connection is used.

## 6. Release to Cloudflare (by hand, with your approval)

The workflow is called "Deploy to Cloudflare" (file .github/workflows/deploy-worker.yml). Since November 16, 2026 it never runs on its own: merging a pull request into main changes nothing on Cloudflare. You start each release, it makes a backup first, and it waits for your approval before it touches the database.

### Once: the approval and the first release

1. Add the secret BACKUP_PASSPHRASE (step 3) if you haven't yet.
2. In GitHub open Settings, then Environments, then New environment. Name it exactly production-migrations and press Configure environment. Tick Required reviewers, add yourself (ReddyAI), leave "Prevent self-review" unticked, and press Save protection rules. A release refuses to run without this rule. GitHub's Free, Pro and Team plans offer Required reviewers only while the repository is public; in a private one the box is missing and a release can't run.
3. Open the Actions tab, choose "Deploy to Cloudflare" in the left list, press Run workflow, keep the branch on main, tick install_maintenance and press the green Run workflow button.
4. Open the run. When it shows "Review deployments" (or "Waiting for review"), press it, tick production-migrations and press Approve and deploy.
5. It installs the switch that pauses writes, with writes paused, and applies no database change. If main has database changes your Worker doesn't have yet (migrations merged since your last release), it installs the switch on the newest version of main that matches your database and lists the changes that wait; otherwise it deploys main. It ends green with maintenance on: the app can read but can't save anything until the next step finishes.
6. Right away, run "Deploy to Cloudflare" again on main, this time with install_maintenance left unticked. Merge nothing into main between step 3 and this run, and don't run "Back up production (encrypted)" in between. On this first run the first job waits about 21 minutes before it starts (time for anything the old Worker was still doing to finish). It then backs up, checks the backup by restoring it into a throwaway copy and waits for you: press Review deployments, tick production-migrations, Approve and deploy. It applies the waiting database changes, deploys the Worker from main, turns writes back on and deploys the web app.
7. On that run's Summary page, under Artifacts, download passbook-backup-encrypted within 90 days. It is a ZIP holding one file, backup.enc; keep it somewhere you control. Only your BACKUP_PASSPHRASE can open it.
8. Optional but worth doing once: run "Restore encrypted backup locally" with the backup run's number (the digits at the end of its address, after /actions/runs/) in backup_run_id. It ends with "Restore drill passed; disposable copy deleted." It never touches Cloudflare.

docs/handoff/production-backup-rollout.md has the same steps with more detail on each message.

### Every release after that

1. Actions, "Deploy to Cloudflare", Run workflow, branch main, leave install_maintenance unticked, press the green button.
2. The first job waits for a moment when nothing is being saved, pauses writes, makes an encrypted backup, checks it and keeps it for 90 days (download it from the run's Summary if you want a copy).
3. The run then waits for you: press Review deployments, tick production-migrations, Approve and deploy.
4. It applies any new database migrations, deploys the Worker from main, copies the secrets, checks the Worker answers from the new code, turns writes back on and deploys the web app to Cloudflare Pages. The run summary lists the addresses.

While a release or a backup runs, the app shows your data but can't save: a change is refused with "Maintenance is on. Reads remain available; try writes later." (the Fetch a month screen says "Your Worker is paused for a backup or an update"), and the scheduled syncs skip their work. Claude and Perplexity can still read through MCP.

Run a release whenever you add or change a GitHub secret, because that is when the values are copied into the Worker, and whenever you want the web app or the Worker to pick up merged changes. The phone APK doesn't need a release: every push to main builds it (Actions, "Android APK", the run for the merge, Artifacts, passbook-android-apk; kept 30 days). It installs over the previous one.

"Back up production (encrypted)" runs by itself every Sunday, also when main is ahead of the Worker on Cloudflare. Step 13 has more about it.

### If a release stops

A backup that stops turns saving on again by itself, because it changed nothing. A release that stops after the pause leaves writes paused on purpose. Open Actions, "Maintenance", Run workflow, mode status: "maintenance: 1, activeWriters: 0, drained: 1" means paused and quiet. Read the error in the failed run first. Only when you know why it stopped and nothing needs repair, run Maintenance with mode off; it prints "maintenance: 0".

If it says "The release did not begin", nothing was paused and saving works as before. It found a save that Cloudflare cut off half-way, which only a Worker released before December 28, 2026 never forgets. Don't turn maintenance on by hand then; ask Claude for the way on.

Check 3d prints how many History sources settings, bank reviews and archived holdings your Worker has. Once you use History sources it says "3d reported" instead of "3d passed"; that is normal and doesn't stop the run. (Until December 6, 2026 any of those stopped every backup and release with "3d failed". If a run built from an older main stops that way, the encrypted backup was still uploaded: download it, turn maintenance off as above, and run the release again from the current main.)

What the workflow sets up the first time it runs: creates or reuses the D1 database manaclaude, the R2 bucket manaclaude-files and the KV namespace for sign-ins; finds or registers your workers.dev address; and prints the addresses.

If CLOUDFLARE_API_TOKEN is missing, the workflow skips itself and shows a notice. If only CLOUDFLARE_ACCOUNT_ID is missing, it stops with an error that says so. Without BACKUP_PASSPHRASE it stops with "Set BACKUP_PASSPHRASE first."

The run summary (open the finished run and scroll to the Summary page) lists three addresses:

- Worker (API): https://manaclaude-api.<my-subdomain>.workers.dev
- Web app: https://manaclaude.pages.dev (Cloudflare adds a suffix if that name is taken)
- MCP server: the Worker address followed by /mcp

A brand-new workers.dev address can take a minute to answer. The workflow checks for that and prints a warning if it still does not.

If your Cloudflare account has never had a workers.dev address, the workflow registers one named manaclaude- followed by eight letters or digits taken from your account ID. You can rename it in the Cloudflare dashboard later, but then run the deploy again and register the Zerodha redirect URL again.

### Is the app or the Worker out of date? (Settings, Status and updates)

The app's Settings has a Status row. It shows the commit your Worker runs and the commit this app was built from. Opening it asks GitHub (no sign-in, nothing of yours is sent) two things: whether a newer Android APK has been built from main, and whether main has commits your Worker doesn't run yet. For a newer APK it gives a button to the build: sign in to GitHub, download the APK under Artifacts and install it over the old one. For Worker changes it links to the list of changes; release them with Deploy as above. While the repository is private GitHub won't tell the app either of these, so the screen says that and links to the builds and the changes; sign in to GitHub to see them. The same screen says how far the night jobs got, how new the exchange rates are, and how many logins work or need repair. The screen arrives with the first APK built after December 7, 2026.

## 7. Link your accounts

Do these on the phone after installing the new APK (or in the web app). First open Settings, Backend: the Worker URL is filled in when the build knows it; paste your APP_API_TOKEN from your password manager and press Save and connect. The app checks the token with the Worker before it keeps it, then stores it in the phone's secure storage (in the browser's own storage on the web). Until both are set, the app shows made-up sample data.

The Accounts screen's + button (Add account) lists every way to link, in the order to try them. Each new login fetches up to two years of history. A long history comes in parts: you can leave the screen, and the Worker finishes it within a few minutes on its own.

### Sophtron (US banks and cards, try first)

1. Sign up for a personal developer account at sophtron.com and open its API or developer page. It shows a user ID and an access key. Free for personal use, 10,000 requests a month.
2. Add them as the GitHub secrets SOPHTRON_USER_ID and SOPHTRON_ACCESS_KEY (step 3) and run the deploy again (step 6). Skip this if they are already set.
3. In the app: +, Sophtron, search for your bank, sign in with the bank's own user name and password, and answer any security question or code the bank asks for. The password goes to Sophtron once and is not stored.

If a card or loan shows purchases as income, tell me: Sophtron banks differ in how they sign cards and loans, and the app decides per account from the rows it sees.

### SimpleFIN (US banks Sophtron can't read, $15 a year)

1. Sign up at SimpleFIN Bridge (beta-bridge.simplefin.org) and pay the $15 a year. It covers up to 25 institutions and refreshes once a day.
2. On SimpleFIN Bridge, connect your banks there first (SimpleFIN signs in to them, not Passbook).
3. Still on SimpleFIN Bridge, open the page for apps (named New connection or Connect an app), create a setup token and copy it. It is one long line of letters and digits.
4. In the app: +, SimpleFIN, paste the token, Connect. A token works once. If the app says it was already used, make a new one.

### SnapTrade (brokerages, try first)

The SnapTrade keys are already GitHub secrets. In the app: +, SnapTrade, Open SnapTrade, choose the brokerage (Robinhood, E*TRADE, Zerodha...) and sign in on SnapTrade's page. On the phone the page closes by itself; on the web, come back to the Passbook tab and press Done. Each brokerage login uses one of the 20 free connections.

If SnapTrade complains about the redirect address, add https://manaclaude-api.<my-subdomain>.workers.dev/v1/link/snaptrade/callback as an allowed redirect in the SnapTrade dashboard.

### Zerodha Kite (Zerodha direct)

Register the redirect URL first (step 5). Then in the app: +, Zerodha Kite, Log in to Zerodha. From then on, a "Log in to Zerodha" button appears on the Accounts screen each morning.

### Crypto exchanges: Coinbase, WazirX, Kraken, Binance

Make read-only keys. Never allow trading, transfers or withdrawals on a key you give an app.

- Coinbase: on coinbase.com open Settings, then API (Coinbase Developer Platform), create an API key and tick only View. Copy the key name and the private key.
- WazirX: open Settings, then API Key Management, create a key and leave trading and withdrawals off. Copy the API key and the secret key.
- Kraken: on kraken.com open Settings, then API, create a key and tick only Query Funds, Query Closed Orders & Trades and Query Ledger Entries. Copy the API key and the private key.
- Binance: open API Management in your Binance account, create a key and leave only Enable Reading on. Copy the API key and the secret key. In the US this is a Binance.US key; Binance.com is closed to US residents. The app asks which one it is.

In the app: +, the exchange, paste both parts, Check and save. The Worker checks the key with the exchange before saving it, and saves nothing if the exchange refuses it.

### CoinStats (exchanges and wallets you already track there)

Make an API key in the CoinStats API dashboard (openapi.coinstats.app) and copy the ID of the CoinStats portfolio to read. In the app: +, CoinStats, paste the key and the portfolio ID, Check and save. Check the free plan's limits when you sign up.

### Wise

On wise.com open Settings, then API tokens, add a token and choose Read only. If you do not see API tokens, your Wise account does not offer them. In the app: +, Wise, paste the token, Check and save. Each currency balance becomes its own account; a conversion between two of your balances counts as a transfer.

### Interactive Brokers (Flex)

1. In IBKR Client Portal open Performance & Reports, then Flex Queries.
2. Make an Activity Flex Query in XML with these sections: Account Information, Open Positions (with lot details), Trades, Cash Transactions, Cash Report and Change in Position Value. Save it and note its query ID (a number).
3. On the same page, turn on the Flex Web Service and copy its token. The token lasts up to a year; when it runs out, the account shows Repair and you paste a new one.
4. In the app: +, Interactive Brokers Flex, paste the token and the query ID, Check and save.

### Lunch Flow (paid, for banks the free links cannot reach)

Lunch Flow (lunchflow.app) charges per connection and reaches banks through MX, Finicity, Stripe and GoCardless. Use it only for a bank that Sophtron, SimpleFIN and Plaid cannot read. Connect the bank in Lunch Flow first, then copy your API key from its dashboard. In the app: +, Lunch Flow, paste the key, Check and save. It needs no GitHub secret.

### Banks, brokerages and exchanges in other countries

These are under Other countries on the Add account screen. Each takes a key or token from your own account there, and none needs a GitHub secret.

- Akahu (New Zealand banks): sign in at my.akahu.nz, open Developers and make a personal app, connect your banks to it, and paste its user access token and its app ID token.
- Up (Australia): get a personal access token at api.up.com.au with the Up app.
- Redbark (Australian banks): connect your banks in Redbark, then make an API key in its settings.
- CoinSpot (Australia): make a Read Only API key and paste the key and its secret.
- Monobank (Ukraine): open api.monobank.ua and scan the QR code with the Monobank app to get your token.
- Fio banka (Czech Republic): in internet banking open Settings, then API, and add a read-only token.
- Trading 212 (UK and EU): in the app open Settings, then API, and make a key that can only read; paste the key and its secret.
- Questrade (Canada): in the API centre register a personal app and generate a manual token. Questrade replaces the token each time it is used, so paste it into Passbook before using it anywhere else.
- Indexa Capital (Spain): make an API token in your user settings.

Passbook checks each key with the provider before saving it, except Questrade, Monobank and Fio: a check would spend Questrade's one-use token, and Monobank and Fio answer only once every minute or 30 seconds. Their first sync is the check, and a refused token shows Repair.

### Enable Banking (UK and EU banks)

Enable Banking needs two Worker secrets that the deploy does not copy from GitHub yet, so set them once on the Worker itself:

1. Sign up at enablebanking.com, open the Control Panel, and register an application for restricted production (your own accounts, free). Upload or generate its key pair and keep the private key file (PEM).
2. In the application's settings, add this allowed redirect URL: https://manaclaude-api.<my-subdomain>.workers.dev/v1/link/enable_banking/callback
3. In backend/, run `npx wrangler secret put ENABLEBANKING_APPLICATION_ID` and paste the application ID, then `npx wrangler secret put ENABLEBANKING_PRIVATE_KEY` and paste the whole PEM, including its BEGIN and END lines. (Both commands also take `--name manaclaude-api`.)
4. In the app: +, Enable Banking (under Other countries), pick the country and the bank, and approve read access on the bank's page. Most banks give 90 days; then Repair asks the bank again.

### Trade Republic (experimental)

No key. In the app: +, Trade Republic (under Other countries), enter the phone number with its country code and your 4-digit PIN, then the code Trade Republic sends to its app. The PIN is sent to Trade Republic once and never saved. Trade Republic has no public API, so this follows its web app and may need fixing when it changes; it also ends the session every few weeks, which shows Repair.

### Property values (RentCast, Realie)

Each needs one Worker secret, set on the Worker the same way: in backend/, `npx wrangler secret put RENTCAST_API_KEY` (free key at app.rentcast.io, 50 calls a month) or `npx wrangler secret put REALIE_API_KEY` (key at realie.ai). Then in the app: +, Property values, RentCast or Realie, and type the address. If you already keep the home as a property account by hand, pick it there and it takes the provider's value instead of a second account appearing. The value refreshes at most once a month.

### On-chain wallets (Bitcoin, Ethereum, Solana, Polkadot, Cosmos)

No sign-up and no key. In the app: +, On-chain wallets, pick the chain, paste the wallet's public address (the one you would give someone to send you coins), and add it. Never paste a private key or seed phrase. The Worker reads the balance and transfers from each chain's public service (mempool.space, Blockscout for Ethereum, public Solana, Polkadot and Cosmos services) and prices from CoinGecko. The first balance counts as one opening purchase with no known cost. Each address is its own wallet; the same address twice is refused.

### Monefy history and India NRE and NRO statements

These have no connector, so they come in as files: a Monefy CSV export, or a statement downloaded from the bank's website as CSV, OFX, QIF or PDF. In the app: Accounts, Import a statement (or +, Import a statement).

1. Pick the file and press Show the preview.
2. Choose the dates to import (both days are included). Start with one month.
3. Choose where each account in the file goes: one of your accounts, a new account, or left out. A bank statement that names no account needs one picked or made. A new account asks whether you know today's balance; if you don't, it shows as unknown and stays out of net worth.
4. If the app says the dates can be read two ways, choose day first or month first. For a bank CSV you can also set the columns and skip lines above the header.
5. Read the preview. Compare the totals per account and currency with the source. Answer each possible duplicate (keep both, or skip the file's row) and decide whether to leave out any lines that could not be read.
6. Press Import. Nothing is saved before that.

Importing the same file again adds nothing. A row that looks like one already in the account from another source is shown for you to decide; it is never dropped or doubled without your answer. Every import is listed under History and can be undone there; undo removes its transactions and keeps the file. PDF statements are read by Workers AI on your Worker.

### Venmo

Venmo has no public link for personal accounts, so its statement comes in as a file, a month at a time.

1. On a computer, sign in at venmo.com, open Statements, pick the year and month, and press Download CSV. (Venmo's app has no download.)
2. In the app: Accounts, Import a statement, Venmo statement. It has the same steps and opens the file. Then go on as above.

What happens with the rows:

- A payment that your bank paid or received directly is on the bank's list already. That line gets the person's name and the note ("Priya Nair", "Pizza night"), and no second row is added. A name you typed yourself stays.
- A payment from your Venmo balance goes into an account called Venmo, which the first statement makes for you. Money moved between Venmo and the bank is linked as a transfer, so it isn't counted twice.
- Fees are their own rows. Payments that didn't go through are left out.
- The Venmo account's balance is taken from the statement when the rows add up to it.

If you leave the Venmo account out, the bank's lines still get their names. Undo under History takes the names, notes and the balance back too.

### Amazon and Target orders

A card charge says "AMZN Mktp US". The order says what it was for. There are two ways to bring orders in, both under Transactions, Orders.

- The Chrome extension reads Amazon and Target on your computer. Open Orders, then Chrome extension, in Chrome there: the page has the download, the steps and the code. It takes about five minutes once. The code can add orders and nothing else.
- Amazon's own file has every order you ever placed. Ask Amazon for it (the sheet in the app has the steps), then choose the file.

Each order is matched to its charge by shop, amount and date. When two charges fit, the app asks. The charge's page then lists what was bought, and Split by item makes one line per item with its share of tax and shipping and a category of its own. Split all does that for every matched order.

The extension needs a release of the backend that has its routes; until then its page says so. How it works and how to update it: [extensions/orders/README.md](../extensions/orders/README.md).

### Fill a gap month from the bank (Sophtron or SimpleFIN)

Months where Monefy has few or no entries can come from the bank instead, if the bank connection still reaches that far back.

1. Settings, History, History sources. Set the cutoff if you haven't (the first day the bank owns).
2. Under your bank account, tick the months the bank should replace, press Check these settings, then Save.
3. Under the same account, "Fetch saved months from the bank" now shows those months. Tap one.
4. Press Ask the bank. The Worker asks Sophtron or SimpleFIN for that month and lists what it would add, what it holds back and why (already saved, looks like a transaction you already have, already in Bank reviews, another currency). Nothing is saved yet.
5. Compare the totals with the bank's statement. Press Add to save the new ones. Pressing Ask the bank again afterwards shows them as already saved.

The app can't tell whether the bank sent the whole month. If a month comes back empty or short, or the account is on Plaid, import the bank's statement for that month instead (Accounts, Import a statement). A statement imported into a connected bank or card account keeps only its rows on dates the bank owns; rows on Monefy's dates are left out, so nothing counts twice, and the preview lists them with "a date Monefy owns".

### Plaid (later, only when you say so)

Plaid stays switched off: the Worker refuses every Plaid request and nothing is sent to Plaid, not even its Sandbox. The Plaid row in Add account still shows its question ("This uses 1 of your 10 lifetime Plaid connections (N left). Continue?") so you can see how it will work. When you want to spend a Plaid login:

1. In dashboard.plaid.com open Developers, then API. Under Allowed Android package names add com.reddyai.manaclaude. (The phone's Plaid Link checks this.)
2. Make sure PLAID_CLIENT_ID, PLAID_SECRET and PLAID_ENV (production for the free Trial plan) are GitHub secrets, and run the deploy.
3. Tell me to turn Plaid on. That is one line (PLAID_LINK_ENABLED in backend/wrangler.toml) and a deploy.
4. Use Plaid from the phone. Banks that sign in through their own website (OAuth) also need an allowed redirect URI in Plaid's dashboard for the web app; the web app does not handle that yet.

### Repairs

A login that stops working shows on the Accounts screen with a Repair button. Repair keeps the same connection, accounts and history and never uses a new slot. Each connection also has Sync now on the Connections tab, and pulling down on Home, Transactions or Accounts reloads your data.

## 8. Connect Claude and Perplexity

The server address is the MCP line from the run summary. The full click-by-click steps are in docs/mcp.md. In short:

1. Claude (Pro): open Customize, then Connectors, press Add custom connector, name it Passbook, paste the MCP address, press Add, then Connect. A Passbook page opens. Type MCP_OWNER_PASSWORD and press Allow.
2. Perplexity (Pro): on the website open Settings, then Connectors, press Add custom connector, choose Remote, paste the MCP address, pick OAuth, save, and sign in with the same password. If Perplexity asks for a client ID and secret, docs/mcp.md shows how to create them.

They can only read until you turn on "Let them make changes" in the app (Settings, AI). Then they can also share and split costs, set categories, add cash, and set budgets, bills, goals and rules. They can't delete a transaction, bill, goal, category or rule.

The app's "Ask Claude" button opens Claude with your question. Claude answers there, on your Claude plan.

## 9. Let ChatGPT answer on your plan

Passbook's AI runs on Cloudflare's free allowance until you pick another service in Settings, AI. ChatGPT can answer with an API key, which OpenAI bills per use, or on the ChatGPT Plus or Pro plan you already pay for. To use the plan:

1. In ChatGPT open Settings, Data controls, and turn off "Improve the model for everyone". It is on by default for personal plans, and OpenAI doesn't say outright whether questions from other apps are left out.
2. In Passbook open Settings, AI, pick ChatGPT and "Your plan", tap the row under it and press Sign in with ChatGPT. Sign in on OpenAI's page and allow it.
3. On the phone you come back to the app and it is linked. In a browser the last page can't load, which is fine: copy its whole address, paste it in Passbook and press Link.
4. Press Try. The model you picked answers a question and works a practice page. Passbook shows whether it can do both, what it did instead if not, and how long it took.

What Passbook asks counts toward your plan's limits. Nothing is billed on top, unless you turned on extra credits in ChatGPT. ChatGPT's settings show under Usage how much Passbook used, and you can set a weekly limit for it there.

The backend keeps the sign-in, encrypted like your bank logins, and renews it by itself. It ends when you press Unlink in Passbook, when you disconnect Passbook in ChatGPT (Settings, Security and login, Login connections), or after a month in which it couldn't be renewed.

Anthropic doesn't let other apps use a Claude plan, so for Claude there is the key, or "Ask Claude".

## 10. Lock Passbook on the phone

The Android app can ask for your fingerprint or a PIN when it opens.

1. On Home press the gear, then Lock, and switch on "Lock Passbook".
2. Choose a PIN of 4 to 6 digits and type it twice. If the phone has a fingerprint set up, Passbook uses it from then on, and the PIN is there for when the finger doesn't read.
3. Under "Ask again" pick how long you can be out of Passbook before it asks: at once, 1 minute or 5 minutes.

After four wrong PINs it makes you wait: 30 seconds, then longer each time, up to an hour. The finger still opens it meanwhile. If you forget the PIN, open Passbook with your finger and choose a new one under Settings, Lock. Without a finger, clear Passbook's data in the phone's settings and connect your backend again; what is on the backend stays.

The lock belongs to that phone. The PIN isn't sent anywhere.

Every finger set up on the phone opens Passbook, because Android doesn't tell an app which finger it was. After a finger is added to the phone, Passbook wants the PIN once before fingers work again.

### The PINs of gift cards

With the lock on, a gift card can keep its PIN (Gift cards and passes, a card, Change). The phone encrypts it, and your backend can't read it.

Before the first PIN is saved, Passbook shows a recovery code of 28 letters, once. Write it down or put it in your password manager. If you lose the phone, clear the app's data or uninstall the app, you type that code once to read the PINs again. Without the phone and without the code they are gone.

## 11. Sign the app with your own key

Today the APK is signed with a key that comes with Expo and that everybody has. Somebody who got you to install their APK could put it over Passbook and read what the phone keeps for it. With a key of your own, Android refuses every APK that isn't yours. Nothing changes until you do this, and builds go on as before.

The change takes one uninstall, and that deletes what the app keeps on the phone. Do it before you save gift card PINs or turn on two-step sign-in, or have the recovery code and the authenticator app at hand.

1. On a Windows computer open PowerShell from the Start menu, paste these lines and press Enter. It asks for a password: take one from your password manager's generator and save it there.

   ```powershell
   $password = Read-Host "A password for the key"
   $key = New-SelfSignedCertificate -Type Custom -Subject "CN=Passbook" -KeyAlgorithm RSA -KeyLength 4096 -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(50) -CertStoreLocation Cert:\CurrentUser\My
   $bytes = $key.Export("Pfx", $password)
   [IO.File]::WriteAllBytes("$HOME\passbook-key.pfx", $bytes)
   [Convert]::ToBase64String($bytes) | Set-Clipboard
   Remove-Item $key.PSPath
   ```

2. The key is on the clipboard now, as one long text. In GitHub open the repository, Settings, Secrets and variables, Actions, and add it as the secret `ANDROID_SIGNING_KEY`. Add the password as `ANDROID_SIGNING_PASSWORD`.
3. Put the file `passbook-key.pfx` from your user folder into your password manager, then delete it from the folder and empty the recycle bin. If the key is lost, the next APK needs an uninstall again. Never put it into the repository.
4. In GitHub open Actions, "Android APK", and press Run workflow on main. The step "Sign the APK with our own key" says "Signed with your own key".
5. On the phone, have your backend's address and APP_API_TOKEN at hand. Uninstall Passbook, then install the new APK and connect the backend again (step 7). Turn on the lock again, and type the recovery code when you first open a gift card's PIN.

From then on every APK installs over the one before, as today.

## 12. Two-step sign-in

Without it, whoever has your backend's address and APP_API_TOKEN can read everything. With it on, those two only connect a device, and only together with a code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy or another one). Opening Passbook asks for no code.

1. In Passbook open Settings, Two-step sign-in, and switch it on.
2. On the phone press "Open my authenticator app". In a browser scan the square. Typing the key works too.
3. Type the six digits the authenticator app shows and press "Turn it on". The phone stays connected and never needs a code again.
4. Passbook shows ten backup codes, once. Put them in your password manager. Each one gets you in once when the authenticator app isn't there.

Then:

- A new phone or browser: open Settings, Backend, fill in the address and APP_API_TOKEN, press Save and connect, and type a code. Devices that were connected before you turned it on ask for one as well, once.
- Claude and Perplexity: the page that asks for the owner password asks for a code too. Assistants that are connected already stay connected.
- The Chrome extension goes on as before. Its key only sends orders.
- Lost a phone? Settings, Two-step sign-in, Devices, "Sign out" next to it. It opens nothing more, and the copy of your data on it goes the next time Passbook opens there with a connection.
- After five wrong codes nobody can try another for 15 minutes. Devices that are connected don't notice.

### If you are locked out

When the authenticator app and the backup codes are both gone, and no device is connected any more:

1. In GitHub open Actions, "Turn off two-step sign-in", and press Run workflow on main.
2. Approve it, the way you approve a release (Review deployments, production-migrations, Approve and deploy).
3. When it is green, open Settings, Backend in Passbook, type the address and APP_API_TOKEN, and press Save and connect.

It signs every device out and forgets the authenticator key and the backup codes. Turn two-step sign-in on again afterwards; delete the old Passbook entry in the authenticator app first.

## 13. Backups

Every Sunday morning (4:23 or 5:23 in New York) GitHub makes a backup of the database and of every file, checks it by restoring it into a throwaway copy, locks it with your BACKUP_PASSPHRASE and keeps it for 90 days. Every release makes one too. Saving is paused for a few minutes meanwhile, and you can read as usual.

- You set nothing up for it. It uses the secrets a release uses, and begins with the first release that has it.
- In Passbook, Settings, "Status and updates", Backups says when the last one was made. After ten days without one an alert comes.
- By hand: in GitHub open Actions, "Back up production (encrypted)", Run workflow.
- The repository is public, so anyone who is signed in to GitHub can download the locked file. Only the passphrase protects it. If yours isn't long and random, make a new one with your password manager's generator (40 characters or more) and replace the secret. Keep the old one for the backups it locked.
- GitHub stops scheduled runs of a public repository after 60 days without any change in it, and says so in a mail. Open Actions, the backup, and press "Enable workflow". The alert in Passbook covers this as well.
- Want a copy of your own? Open the run, download passbook-backup-encrypted under Artifacts, unzip it and keep backup.enc.

### Put a backup back

This replaces everything in Passbook with what the backup has. What you saved after it is gone from the app, but not lost: the run first makes a backup of what is there now.

1. Find the backup's run in GitHub under Actions. Copy the digits at the end of its address, after /actions/runs/.
2. Open Actions, "Restore production from a backup", Run workflow. Paste the digits, type `replace my data` in the last field and press the green button. For a file you kept yourself, leave the digits out: draft a release on GitHub, attach backup.enc, press Save draft (not Publish), and type the draft's tag in the second field.
3. The first part opens the backup and tries it out on GitHub's computer. Nothing of yours is touched yet.
4. Then it waits for you: press Review deployments, tick production-migrations, Approve and deploy.
5. It pauses saving, backs up what is there now, puts the files and the rows back, reads all of it again and compares it with the backup. Then saving is on again. Reload Passbook on each device.

To take a restore back, run the same workflow again with the number of the restore's own run.

These stay as they are now, whatever the backup has: two-step sign-in with its devices and codes, the list of backups, the record of changes, and the newer key of a bank login that is in both. A bank login that you added after the backup has to be linked again. Files that came after the backup stay in storage, and nothing points at them.

If it stops before it replaced anything, saving comes back by itself. If it stops while it replaces the rows, saving stays paused, and the run says which number to start it again with.

This was built and tried on a computer only, with invented data. Nobody has run it on Cloudflare yet.

### Turn only the database back, by up to 7 days

Cloudflare keeps every minute of the database for 7 days, also on the free plan (Time Travel). It is quicker than a backup, and it is the way when a restore can't read the database any more. It leaves out files, and it turns back everything in the database, two-step sign-in too. Don't go back past your last release: the Worker needs the tables that release made.

1. On a computer install Node.js from nodejs.org, then open PowerShell (Windows) or Terminal (Mac).
2. Paste `npx wrangler@4 login` and press Enter. A browser page asks you to sign in to Cloudflare and to allow it.
3. Paste this line with your own day and time. The end, `-05:00`, is New York's time in winter; it is `-04:00` in summer.

   ```
   npx wrangler@4 d1 time-travel restore manaclaude --timestamp=2027-01-05T08:00:00-05:00
   ```

4. It asks whether you are sure and then prints a bookmark. Keep it: `npx wrangler@4 d1 time-travel restore manaclaude --bookmark=` followed by it takes the step back.
5. Reload Passbook.

## 14. What changed, and what went wrong

Two lists that fill themselves, for you and for whoever helps you.

- Settings, Your data, "Activity": every change of the last 180 days, with who made it: you, the app's assistant, Claude or another app you connected, a bank's sync, the night jobs or an import. The filters and the search narrow it down. A transaction's own page has the same under "History".
- Settings, "Status and updates", Problems: when a page breaks, the app closes by itself or your backend has an error, it is listed there for 90 days. "Copy for Claude" copies one as text, to paste into a chat with Claude or an issue on GitHub. It holds the place in the code and your last steps (pages, buttons, requests), and never an amount, a name or anything you typed. It goes to your own backend and to nobody else.

Cloudflare also keeps what the Worker logs for seven days, in its dashboard under Workers, manaclaude-api, Logs. It holds the names and places of errors only.

## What can go wrong

- "R2 is not turned on": do step 1.
- A 403 or "Authentication error" from Cloudflare: the token is missing a permission row from step 2, or it is limited to a different account. Fix the token, then run the workflow again.
- The app says the API token is wrong: APP_API_TOKEN in GitHub and the value typed into the app differ. Copy it again from your password manager. After changing it in GitHub, run the deploy again.
- Linked bank logins stopped working after you changed CREDENTIALS_SECRET: put the old value back, or link the accounts again. With two-step sign-in on, connected devices go on, and a new one needs a backup code; turn it off with one and on again.
- The app says "Maintenance is on" or that your Worker is paused for a backup or an update: a release or a backup is running, or a release stopped and left writes paused on purpose. See "If a release stops" in step 6.
- The app shows "The backend can't be reached": check the phone's connection and the Worker URL in Settings, Backend. Your last loaded data stays on screen meanwhile.
- A link screen says a connector "is not set up yet": the GitHub secrets it names are missing. Add them and run the deploy again.
