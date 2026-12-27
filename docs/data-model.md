# Data model

The one model lives in `packages/shared/src/model/` and is imported as `@manaclaude/shared` by the app, the backend and the connectors. `FinanceDataset` (in `dataset.ts`) bundles everything; the sample data and, later, the backend's sync endpoint both produce it.

Change the model only by adding things (a field, a type, a union member). Don't rename or remove fields other sessions use. If the type you need is already here, use it.

## Conventions

| Thing                      | Rule                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Money                      | `MinorUnits` integer plus `CurrencyCode`. USD 12.34 is `1234`, INR 1,00,000.00 is `10000000`. Helpers: `formatMoney`, `parseMoneyInput`, `allocate`, `fromMajor`, `toMajor` (charts only). |
| Quantities and unit prices | `DecimalString` ("0.15", "104250.00"). Exact BigInt helpers in `money/decimal.ts`: `addDec`, `mulDec`, `valueInMinor`, `proRateMinor`.                                                     |
| Dates                      | `LocalDate` "2026-11-04", `YearMonth` "2026-11", `IsoDateTime` UTC. Helpers in `dates/dates.ts`.                                                                                           |
| Ids                        | Strings. Sample data uses readable ids (`acc_checking`); the backend may use UUIDs.                                                                                                        |
| Colours in data            | `ColorSlot` ("c1" to "c12"). The theme maps slots to real colours, so data never holds a colour value.                                                                                     |

## Sign rules

- `Transaction.amount`: negative = money left the account, positive = money arrived. A card purchase is negative on the card; the payment to the card is positive on the card and negative on checking. Plaid reports the opposite sign; connectors flip it.
- `Account.balance`: assets are what you have; liabilities are what you owe, as a positive number. Net worth = assets minus liabilities (`currentNetWorth` in `apps/mobile/src/data/metrics.ts`).
- `originalAmount` / `originalCurrency`: always set. They equal `amount` / `currency` unless the merchant charged in another currency (EUR 42.50 on a USD card).

## Entities

| Entity                                                                  | File                             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Account                                                                 | `account.ts`                     | `type` includes `cash`; every account has a `currency`. `subtype` covers `nre`, `nro`, `401k`, `demat` and more. `isDefaultCash` marks the quick-add target per currency. A card or loan can have the bank's `nextPaymentDue`, `minimumPayment`, `statementBalance` and `statementDate`; what you type yourself is in the setting `debtTerms` and wins.                                                                                                                                                      |
| BalanceSnapshot                                                         | `account.ts`                     | Balance history for net worth charts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Transaction                                                             | `transaction.ts`                 | `kind` (regular, transfer, card_payment, loan_payment, investment_contribution), `transferLinkId`, `receiptId`, `aiCategoryConfidence` 0 to 1, `reviewed`, `userEditedFields`, provider identity (`source`, `externalId`, `pendingExternalId`), import identity (`importFingerprint`).                                                                                                                                                                                                                       |
| TransferLink                                                            | `transaction.ts`                 | Both sides of a transfer with both amounts and `impliedRate`. Status `auto`, `suggested`, `confirmed`, `rejected`. Only `auto` and `confirmed` hide the pair from spending and income.                                                                                                                                                                                                                                                                                                                       |
| MoneyBack                                                               | `moneyBack.ts`                   | Ties money that came in to the purchase it is for: a card offer, a refund or cash back. Status `expected`, `auto`, `suggested`, `confirmed`, `rejected`.                                                                                                                                                                                                                                                                                                                                                     |
| SplitRequest / SplitLineInput                                           | `transaction.ts`                 | Split children are transactions with `splitParentId`; the parent gets `isSplitParent` and is left out of reports.                                                                                                                                                                                                                                                                                                                                                                                            |
| Merchant                                                                | `transaction.ts`                 | Clean name, default category, raw aliases.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Category, CategoryGroup, Tag                                            | `category.ts`                    | `kind` expense, income or transfer. Icons are keys the app maps to Lucide icons.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Rule                                                                    | `rule.ts`                        | Conditions and actions; `source: 'learned'` for rules made from AI corrections.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| CategoryBudget, Goal                                                    | `budget.ts`                      | Monthly budget per category with `rollover` and optional `flexType`.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| RecurringItem                                                           | `recurring.ts`                   | Bills, subscriptions, income; `decision` keep/cancel/review; `priceHistory` for price-increase alerts.                                                                                                                                                                                                                                                                                                                                                                                                       |
| Security, Holding, TaxLot, InvestmentActivity, RealizedGain, PricePoint | `investment.ts`                  | Lots come from the broker (`source: 'broker'`) or are derived from activities (`'derived'`, FIFO in `investments/lots.ts`). NSE and BSE are exchange codes. A `PricePoint` is a close in today's units (splits taken out, dividends left in): every day for two weeks, then the last one of each month for two years.                                                                                                                                                                                        |
| Receipt                                                                 | `receipt.ts`                     | `r2Key`, merchant, date, total, tip, line items, `matchedTransactionId`, status. `localUri` (optional): where the photo sits on the device until it is uploaded; `r2Key` is `pending-upload/<id>.jpg` until then.                                                                                                                                                                                                                                                                                            |
| FxRate                                                                  | `fx.ts`                          | Stored with base USD. `source` openexchangerates (hourly latest) or frankfurter_ecb (daily).                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Settings, MoneyPolicies                                                 | `settings.ts`                    | `displayCurrencyMode` USD/INR/BOTH/NATIVE, `aiEnabled`, `aiProvider`, `aiChoices` (the model of each AI service and how hard it thinks), `look` midnight/warm/compact, `palette` (Midnight's colours), haptics, dashboard layout, policies.                                                                                                                                                                                                                                                                  |
| ConnectorDefinition, Connection, adapter contract                       | `connector.ts`                   | Registry entries; one Connection per login; `ConnectorAdapter.sync()` returns `SyncResult` with amounts already in the model's sign rule.                                                                                                                                                                                                                                                                                                                                                                    |
| Pass, Order                                                             | `api/passes.ts`, `api/orders.ts` | Kept beside the dataset, with routes of their own. A pass's `codeKind` is the kind of barcode on the card (EAN-13, Aztec and nine more), and `codeFormat` the closest one every version of the app can draw. A gift card's PIN is `sealedPin`: encrypted on the phone, so the Worker, the export, the assistant and Claude never see it (`isSealedPin` refuses a readable one). `giftCardsWorth` gives what gift cards were worth on a day; net worth counts it only with the setting `giftCardsInNetWorth`. |

## Money policies (defaults from the brief)

`DEFAULT_MONEY_POLICIES` in `settings.ts`, applied by `reportTreatment` in `policy/treatment.ts`:

- Transfers between own accounts, credit card payments and brokerage/retirement contributions are not spending or income.
- Loan payments are split: principal (`kind: 'loan_payment'`) is excluded, interest (a regular line in an interest category) is spending.
- A refund (money in, expense category) reduces that category in the month it posts. A category can go negative (`categoryFloor: 'none'`).
- Money that is tied to a purchase (see "What a purchase really cost") lowers the purchase's category in the purchase's month, and is never income.
- Pending transactions count until they post.
- Spending reports convert each transaction with the rate on its date; balances use the latest rate; a linked cross-currency transfer keeps its own rate.

Each option has an alternative value so Settings can change it later; tests cover both.

## What a purchase really cost

The card takes the whole price, and the offer, the refund or the cash back comes later as an entry of its own. A `MoneyBack` row (`packages/shared/src/model/moneyBack.ts`) ties the two together.

- `purchaseId` and `creditId` are whole entries, never lines of a split. A purchase can have several rows, an entry that came in belongs to one purchase. Status: `expected` (you said it will come, no `creditId` yet), then the ones of a `TransferLink`.
- A row without a purchase says what the entry is instead: `kind: 'cash_back'` and `confirmed` is cash back taken out of the card, `rejected` is "for no purchase", so nobody asks about it again.
- `countsUnder` in `policy/treatment.ts` is the one place that says which day, category and amount an entry counts under. Whatever adds up by month or category goes through it, next to `reportTreatment`. A list that is cut by month or category first takes the credits along with `withMoneyBack`.
- On a split purchase the money comes off your biggest line; a refund that is split itself comes off the lines with the same category. On a shared purchase a refund is divided like the purchase, while offers and cash back stay with the owner of the card.
- `planMoneyBack` in `policy/moneyBack.ts` does the matching: the same card, up to 120 days after the purchase, all credits together not above it, and the shop's name in the text or money of exactly that amount you said would come. One clear match is linked, several become `suggested`. The Worker runs it after the transfer matcher (`backend/src/services/money-back.ts`).
- Money you said would come waits for its own amount: a credit of another amount gets a row of its own, and the expected one stays. A row that did arrive keeps the amount in `expectedAmount`, so `unlinkMoneyBack` can put the expected one back, with the day it had, when the match was wrong. The alert after 30 days names every late amount of the purchase, and one that was put away returns only when another amount becomes late.
- The cost shown on a purchase comes from `moneyBackByPurchase`, which leaves out what the totals leave out. A credit that becomes a transfer or a card payment loses its link (`endMoneyBack` on the Worker, `applyEndLinks` in the app); one that is left out of reports keeps it and doesn't count.
- A refund that was divided like its purchase becomes whole again when it is unlinked or moved to another purchase. One that was divided in another way stays as it is.
- `Settings.cardRewards` holds what a card pays back, typed in on its page. `estimateCashBack` works out about what each purchase earns from the day the rates were set. It is only shown, unless `moneyPolicies.cashBack` is `reduce_category`. Merging a category takes its rate along, unless the other one has a rate already.

## What needs a look

`reviewer(books).of(transaction)` in `packages/shared/src/policy/review.ts` says where an entry stands: `ask` with the reason and one line of text, `waiting`, `filed` or `done`. The list to review, its count on Home, the dot on a row, the filters "To review" and "Filed by the app", the assistant and the Claude connector (`backend/src/services/review.ts`) all ask there. It changes no total.

- Nothing is stored for an entry that the app files by itself. `reviewed` is only ever set by you, or by a rule or an answer that does it for you. So another choice under "What to ask me about" (`Settings.askAbout`) brings entries back.
- Filed: a category from a rule, the bank, a file or you; from an AI that is at least 90% sure; or from one that is at least 60% sure where you kept the same category for the last entry with that name.
- Asked, in this order: which purchase money that came in is for, someone paying you back, a pair that may be a transfer, a purchase like one you shared, the same amount at the same shop on one account within two days, an amount more than three times the usual there (and at least $20 or ₹1,000 above it), money on a card that fits no purchase, no category, a doubtful one.
- An odd amount, a second charge and money that fits no purchase are only asked about for 60 days. A pair of equal charges is no question any more at a shop where you let one pass.
- Waiting: pending entries, and new ones without a category while the AI still has a night or two to sort them (`CATEGORY_WAIT_DAYS`). With the AI off they are asked about at once.

## Shop orders

One `Order` stands for one card charge (`packages/shared/src/orders/match.ts`).

- An order the shop charged in parts is several rows, with ids like `112-0000001-0000001/4799`; `orderNumber` gives the shop's own number. The parts take the place of the whole order from Amazon's file unless that one was split or put away already.
- `orderCandidates` finds the charge: the same shop, the exact amount, from the order's day to a week after, or around the day the shop says it charged. The app and the Worker use the same function. Several charges that fit make the order `ambiguous`; orders of one price are paired by the shop's own charge days first.
- `itemsForCharge` and `orderSplitLines` make the lines of a split. Tax and shipping are shared out by price, so the lines add up to the charge. An applied order is an ordinary split; undoing the split makes the order `matched` again.
- The key of the Chrome extension (`pbo_...`) is stored as a hash and opens `POST /v1/orders/import` only.

## Venmo statements

A row of Venmo's CSV (`packages/shared/src/import/venmo.ts`) becomes one of three things.

- Paid by or into a bank directly: the bank has the same line already, so no row is added. The bank's transaction gets the person's name and the note, marked as edited (`userEditedFields`), and the import remembers what it was before.
- Paid from the Venmo balance, or a transfer to the bank: a row in the account "Venmo", with `venmo:<id>` as its identity.
- A direct payment the bank hasn't listed yet: a row in "Venmo" together with the transfer that paid for it (`venmo:<id>/bank`). When the bank's line arrives, the matcher links the two. A fee is a row of its own (`venmo:<id>/fee`).

The balance of an account kept by hand is taken from a statement (Venmo, OFX or PDF) when the statement's rows add up to its closing balance and it is newer than the balance there.

## Shared costs

A purchase shared with other people is an ordinary split, so the backend stores nothing new for it (`packages/shared/src/sharing/`).

- A person is a tag whose id starts with `tag_person_`. Tag lists leave people out (`plainTags`).
- Your part is a normal split line in its category. Everyone else's part is a line of `kind: 'transfer'` with that person's tag, so no report, budget or income total counts it.
- Money they pay you back is a whole transaction of `kind: 'transfer'` with their tag. Something you bought for one person alone is the same thing the other way round.
- `sharedCosts(transactions, tags)` works out who owes what from those rows alone. Nothing else keeps a balance.
- What you chose lives in `Settings.sharing`: shops and cards that are always shared, purchases shared while they were pending, the names people's payments come under, and the ones that stay yours.
- The app divides by itself, under the split key `share_<transaction id>`, so two devices make one split.
- Bills keep the whole charge in `expectedAmount`. `billParts` gives your part, and totals of what you have to pay use that.

## What protects data integrity

These map to the build checks in `research/sure/rea.md` (see `docs/backend-plan.md`):

- One transaction per provider id: `(accountId, source, externalId)` is unique.
- Re-imports of files without ids match on `importFingerprint`, which includes an occurrence number, so two identical coffees stay two rows and a second import adds nothing.
- `userEditedFields` lists fields the user changed; sync, rules and AI leave them alone.
- Splits must add up to the parent exactly (`validateSplit`), carry an `idempotencyKey`, and are written in one D1 batch.
- Rejected transfer links stay stored so the matcher never proposes them again.
