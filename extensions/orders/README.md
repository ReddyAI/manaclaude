# Passbook orders

A Chrome extension that reads the owner's own Amazon and Target orders on their computer and sends them to their Worker, so a card charge shows what was bought and can be split by item.

## Use it

The app has the steps, the download and the code: Transactions, Orders, Chrome extension (`/orders/extension`). In short: unzip the download, load the folder in `chrome://extensions` with Developer mode on, paste the code from the app into the extension, then press Get orders.

To update it, download it again, replace the files in the folder with the new ones, and press the reload arrow on its card in `chrome://extensions`. The code and the memory of what was read stay, because the extension keeps its id (the `key` in `public/manifest.json` fixes it).

It isn't in the Chrome Web Store, so Chrome doesn't update it by itself.

## What it reads and sends

- Order number, day, item names, quantities, prices, and what was charged on which day. That is the whole of `OrderImportItem` in `packages/shared/src/api/orders.ts`.
- Addresses, card numbers and passwords are on some of these pages. They are not read. Of the payment, only whether it was a gift card or points is looked at, to leave those out.
- It sends to one address, the Worker in the code. The code's key (`pbo_...`) can only call `POST /v1/orders/import`; a new code or Disconnect in the app ends it. The Worker keeps the key's hash and not the key.
- Chrome asks for permission for that one address when the code is used.

## How it reads

It opens a tab at the shop without coming to the front, puts a reader in it and closes it at the end. The reader asks for the same pages a person would open, one after the other, with a pause between them (1.5 to 3 seconds at Amazon, 3 to 5 at Target). The tab comes to the front only when the shop wants a sign-in or a check that a person is there.

- Amazon (`src/amazon/`): the list of charges (Your payments, Transactions) says what was charged on which day for which orders; each order's own page has the items. When that list can't be read, the order history takes its place, with each order's total as one charge. amazon.com in English only.
- Target (`src/target/`): the order lists for online and in-store purchases, then the invoice or receipt of each. Target's own pages ask its API with a key they carry; the extension takes it from the page's own requests.

One entry goes out for every card charge. An order charged in parts becomes several, with the order's number and a part ("112-.../4799"). When the shop doesn't say which items a charge paid for, all of them are listed with their share, marked "(part)". Refunds, gift cards and points are left out.

What was read is remembered (up to 8,000 orders a shop), so the next run only opens new ones. "Send all of them again" doesn't mind that for one run. "Get new orders once a day while Chrome is open" is off until it's ticked, and reads only shops that were read by hand before.

## When a shop changes its pages

The extension says that the pages look different and offers "Copy the page layout for Claude": the page's structure with every letter as "a" and every digit as "9" (`src/outline.ts`). That is enough to fix the reader and shows nobody's orders.

The readers were written from field notes of two open-source projects, [amazon-orders](https://pypi.org/project/amazon-orders/) and [target-go](https://github.com/jasonwaters/target-go), and tested against made-up shops. They haven't run against the real ones yet.

## Work on it

```bash
npm test -w @manaclaude/orders-extension         # Vitest with jsdom, made-up shops in test/fakes/
npm run typecheck -w @manaclaude/orders-extension
node extensions/orders/build.mjs                 # dist/passbook-orders and dist/passbook-orders.zip
node extensions/orders/build.mjs --into <site>   # also puts the ZIP into a website's folder
```

`apps/mobile/e2e/orders.spec.ts` runs the built extension in Chromium, from the code made in the app to the split charge. The website builds (`.github/workflows/web.yml` and `deploy-worker.yml`) put the ZIP on the site as `/passbook-orders.zip`, where the app's page finds it.

| File                | What it does                                                                          |
| ------------------- | ------------------------------------------------------------------------------------- |
| `src/background.ts` | Opens the tab, times the pauses, sends orders, keeps the state of a run               |
| `src/popup.ts`      | The window behind the icon: the code, the two shops, how far back                     |
| `src/page/*.ts`     | The scripts put into a shop's tab; they talk to the background script and nobody else |
| `src/shop.ts`       | What both readers share: pauses, what went wrong, what was read                       |
| `src/state.ts`      | What is kept in Chrome's storage                                                      |
