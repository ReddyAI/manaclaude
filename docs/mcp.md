# MCP server: connect Claude and Perplexity

The Worker runs a remote MCP server at `/mcp` so your own Claude and Perplexity accounts can read your finance data and, when you allow it, make changes in it. It speaks Streamable HTTP and signs in with OAuth 2.1 (dynamic client registration, PKCE), using Cloudflare's `workers-oauth-provider`. There is one user, you, so the sign-in page asks for one thing: the owner password you set as the `MCP_OWNER_PASSWORD` Worker secret.

The server URL is `https://manaclaude-api.<your-subdomain>.workers.dev/mcp` (the `PUBLIC_URL` variable plus `/mcp`).

## Tools

Read tools are always on:

| Tool                  | What it returns                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `list_accounts`       | Accounts with type, currency, balance and when the balance was read                                                         |
| `list_categories`     | The categories by group, the tags, and the people costs are shared with                                                     |
| `search_transactions` | Transactions by text, dates, account or category, newest first; with `toReview` only what the app still asks about, and why |
| `spending_summary`    | Spending and income for a date range by category, in one currency, using your policies                                      |
| `budget_status`       | Each category budget for a month: budgeted, spent, left                                                                     |
| `holdings_with_lots`  | Positions with value, cost basis, unrealized gain and every open lot                                                        |
| `net_worth_history`   | Net worth by date, converted with each date's rate                                                                          |
| `list_recurring`      | Bills, subscriptions and income with next due date and price history                                                        |
| `recurring_forecast`  | What is due and what comes in over the next days, and what is due before payday                                             |
| `spending_plan`       | What is left to spend this month after bills and savings                                                                    |
| `search_receipts`     | Receipts by merchant or line item, with totals and the matched transaction                                                  |
| `search_items`        | Single items on receipts and in online orders                                                                               |
| `investment_activity` | Trades, dividends and fees, with the gains from sales                                                                       |
| `shared_costs`        | Who owes what for costs shared with others, and every purchase and payment with them                                        |
| `savings_goals`       | How far each goal is and what it needs each month                                                                           |
| `gift_cards`          | What is left on gift cards and when cards and passes run out, never their codes                                             |
| `cards_and_loans`     | What is owed on cards and loans, the interest, when each is due and whether it is paid                                      |

Write tools are a separate group and are off by default:

| Tool                     | What it does                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `categorize_transaction` | Sets a category (counts as your edit and teaches the categorizer)                                                                             |
| `edit_transaction`       | Changes a name, category, note, date or kind, checks it off, or leaves it out of reports; the amount only of cash you entered                 |
| `add_cash_transaction`   | Adds cash spending to the default cash account for that currency                                                                              |
| `tag_transaction`        | Puts a tag on, or takes it off                                                                                                                |
| `link_transfer`          | Links two transactions as a transfer between your accounts                                                                                    |
| `link_money_back`        | Says which purchase an offer, refund or credit is for, or that it is cash back or for none; also undoes that                                  |
| `expect_money_back`      | Notes on a purchase that money will come back for it, such as a card offer                                                                    |
| `split_transaction`      | Divides a purchase into 2 to 20 parts with a category each; one part can take what is left                                                    |
| `undo_split`             | Puts a split or shared purchase back together                                                                                                 |
| `add_person`             | Adds someone to share costs with                                                                                                              |
| `share_purchase`         | Divides something you paid for with others: evenly, by percent or by amount, once or always for that shop                                     |
| `record_payback`         | Puts a payment from or to someone on their account, from a bank transaction or as cash                                                        |
| `add_their_purchase`     | Adds your part of something somebody else paid for                                                                                            |
| `set_budget`             | Sets a category's budget for a month, for later months too if you say so                                                                      |
| `add_bill`, `edit_bill`  | Adds or changes a bill, subscription or income: name, amount, dates, account, category, paused or cancelled                                   |
| `add_goal`, `edit_goal`  | Adds or changes a savings goal or a debt to pay off                                                                                           |
| `add_category`           | Adds a category to a group                                                                                                                    |
| `add_rule`               | Does something by itself with new transactions whose name has a text in it. The answer says how many past ones fit; those change if you agree |

An assistant only sees the write tools when both of these are true: "Let them make changes" is on in the app (Settings, AI), and the connection was approved with the `write` scope (the default when the assistant doesn't ask for a narrower scope). Write tools are marked as not read-only, so Claude asks you before each call.

What to expect of them:

- Where a tool takes an account, category, person, tag, bill or goal, its name works as well as its id. When a name fits two of them, the tool names both and changes nothing.
- None of them deletes a transaction, bill, goal, category, person or rule. That happens in the app.
- They follow the same rules as the app's own screens, so a purchase shared from Claude counts the way one shared in the app does. What they change counts as your own edit: no bank sync undoes it.
- The tools that add cash or somebody else's purchase take a key. A request that is sent twice with the same key adds one entry.
- A purchase that money came back for shows its `cost` and what `cameBack`, and an entry that came in says what it is `moneyBackFor`. The totals count the purchase at what it cost, in its own month, the same as the app.
- Every amount comes back as minor units, a currency and a formatted string (`{"minor": 20000, "currency": "USD", "formatted": "$200.00"}`), so an assistant can't misread cents.
- The last six read tools answer in short lines, the same ones the app's own Ask page gives its AI.

## Ask Claude, from the app

Anthropic doesn't let other apps use a Claude plan ([its terms](https://code.claude.com/docs/en/legal-and-compliance)), so an answer inside Passbook needs an API key. Claude itself, with Passbook connected, answers on the plan you pay for. That is what the "Ask Claude" button is for. It is on the Ask page, and in the assistant's sheet once you have typed something.

It opens Claude with your words and the line "Use my Passbook connector for this." In a browser the chat has them filled in. Anthropic describes no link that fills in a chat in the phone's app, so on the phone the text is copied too: paste it when Claude opens empty.

It looks first whether your backend ever let Claude in. If not, it shows the steps below with the server address to copy, and goes on once you pressed Allow. The backend can't see whether the connector is still there inside Claude, so all the app says is on which day you allowed it in.

When you come back, the app loads your data again, so what Claude saved is there. It does that after ten seconds away, at most once a minute.

## Before you connect

1. Deploy the Worker with the steps in [setup.md](setup.md). Add the `MCP_OWNER_PASSWORD` GitHub secret first; without it the sign-in page refuses.
2. Copy the MCP address from the deploy run summary. The deploy sets `PUBLIC_URL` itself, and OAuth tokens are bound to `PUBLIC_URL/mcp`.
3. Check it from a terminal. This walks the same OAuth flow the assistants use and lists the tools:

```bash
cd backend && npm run smoke:mcp -- https://manaclaude-api.<your-subdomain>.workers.dev <your-owner-password>
```

With two-step sign-in on, put a code from the authenticator app after the password.

## Claude (Pro)

These steps follow Anthropic's help article on [custom connectors with remote MCP](https://support.claude.com/en/articles/11503834-building-custom-connectors-via-remote-mcp-servers). The feature is marked beta, so labels may move.

1. On claude.ai or Claude Desktop, open Customize > Connectors.
2. Click "Add custom connector".
3. Name it "Passbook" and paste the server URL ending in `/mcp`. Leave "Advanced settings" empty; Claude registers itself.
4. Click "Add", then "Connect". A Passbook page opens: type your owner password and press Allow.
5. In a chat, open the tools menu and turn Passbook on. Ask something only your data can answer, like "What did I spend on restaurants last month?"
6. To have Claude make changes, turn on "Let them make changes" in Passbook (Settings, AI). Then open the connector's settings in Claude to choose which tools need approval, and leave them on "needs approval". If Claude doesn't show the new tools, remove the connector there and add it again.

Say what you want the way you would to a person: "Split yesterday's Costco run with my roommates", "Put $400 a month on groceries from January", "Tom paid me back $30 in cash".

Claude Desktop only adds remote servers through Customize > Connectors, not through `claude_desktop_config.json`.

## Perplexity (Pro)

Perplexity doesn't have an official help page for this that I could find; these steps come from third-party guides and a community bug report, so check the labels in the app.

1. On perplexity.ai (web or desktop, not the phone app), open Settings > Connectors.
2. Click "+ Custom connector" and choose Remote.
3. Name it "Passbook", paste the server URL ending in `/mcp`, and pick OAuth as the sign-in method.
4. Save. A Passbook page opens in the browser: type your owner password and press Allow.
5. In a new thread, turn Passbook on in the sources menu and ask a question about your accounts.

If Perplexity says the server did not return a client secret, or asks for a client ID and secret, create a confidential client and paste both into the connector's advanced settings. Use the redirect (callback) URL Perplexity shows in that form:

```bash
curl -X POST https://manaclaude-api.<your-subdomain>.workers.dev/v1/mcp/clients \
  -H "Authorization: Bearer <APP_API_TOKEN>" \
  -H "content-type: application/json" \
  -d '{"name":"Perplexity","redirectUris":["<callback URL Perplexity shows>"]}'
```

The secret is shown once. With two-step sign-in on, `APP_API_TOKEN` can't do this: make the client in the app instead (Settings, AI, Connect an assistant). The same endpoint works for Claude's "Advanced settings" if it ever needs one.

## ChatGPT

OpenAI lists custom connectors for Business and Enterprise/Edu plans. The server follows the same standard, so it should work wherever ChatGPT allows a custom remote MCP server; test on Plus before relying on it.

## Security notes

- Access tokens last an hour and refresh tokens 30 days. Grants and tokens live in the `OAUTH_KV` namespace; tokens are stored hashed.
- Ten wrong passwords from one IP in an hour block further tries for that hour.
- With two-step sign-in on (Settings, Two-step sign-in in the app), the sign-in page also asks for a code from the authenticator app, or a backup code. Five wrong codes, given after the right password, block further codes for 15 minutes.
- The app's `/v1` API uses a separate bearer token (`APP_API_TOKEN`, or with two-step sign-in one for each device). An MCP token can't call `/v1`, and the app token can't call `/mcp`.
- To cut an assistant off, remove the connector in the assistant. To cut every assistant off at once, change `MCP_OWNER_PASSWORD` and delete the `grant:` keys in `OAUTH_KV` (Cloudflare dashboard > Storage > KV).

## Testing locally

`npm run dev -w @manaclaude/backend` serves the Worker on http://localhost:8787 with a local D1 database. Put `MCP_OWNER_PASSWORD` in `backend/.dev.vars` (copy `.dev.vars.example`), then:

```bash
cd backend && npm run smoke:mcp -- http://localhost:8787 <password from .dev.vars>
```

`backend/test/mcp.test.ts` runs the full flow in CI: client registration, the consent page with a wrong and a right password, PKCE token exchange, then the official MCP SDK client lists and calls tools and checks that write tools appear only when allowed. `backend/test/mcp-write.test.ts` calls every write tool the same way, reads back what was saved, and checks that no call needs more than the 50 database queries Cloudflare's free plan allows.
