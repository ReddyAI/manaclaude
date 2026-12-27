# Design system

Code: `apps/mobile/src/design/`. Every component reads its colours, type, spacing, corner radius and motion from the active Unistyles theme, so switching the look restyles the whole app at runtime.

## How a page is built

Every page uses the same parts in the same order, so a new one needs no layout of its own:

1. `Screen` with a title. A screen opened from another one passes `back`, which puts an arrow left of the title (on a wide web window the trail "Accounts / Add account" takes its place). The currency chip goes in `actions`.
2. `Hero`, when the page is about one number: what it is, the number, one line that says how it is going, then its chart or bar.
3. `Section`s: cards whose first line is their title, with a total or a link on the right. Rows are `ListRow`s. Small print, such as what a total leaves out, goes in `foot` under the content.
4. On wide screens, `Columns` puts what goes with the main list in a second column. Pages of one column pass `width="narrow"`.

Pop-ups are `BottomSheet`s with their buttons pinned in `footer`. One button does what the sheet is for, and something else to do, such as Remove or Skip, stands to its left. There is no Cancel: drag the sheet down, tap beside it or go back (a wide screen has an X too). A form closes when it has saved. Anything that can't be undone asks once more in the same place with `SheetConfirm`.

| Area                     | Taken from                                                                     |
| ------------------------ | ------------------------------------------------------------------------------ |
| Home                     | Copilot's one large number and chart, with Monarch's cards under it            |
| Transactions             | Copilot's review with AI confidence; Lunch Money's dense table on wide screens |
| Budgets                  | Simplifi's Spending Plan as a second view; Monarch's Flex groups as a setting  |
| Recurring                | Rocket Money's keep, cancel and review decisions, with the bills on a calendar |
| Net worth and cash flow  | Monarch's reports                                                              |
| Recaps                   | Monarch's Month in Review and Copilot's monthly recap                          |
| Currencies, tags, splits | Lunch Money                                                                    |
| Connectors               | Sure                                                                           |

## Looks

Three looks, each with light and dark. The user picks the look, its colours and light, dark or the phone's own setting in Settings, Appearance.

| Look     | Inspired by | What changes                                                                                                                                                            |
| -------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Midnight | Copilot     | Large display numbers (46 px hero), charts first, flat cards in dark mode, in the colours you pick (below)                                                              |
| Warm     | Monarch     | Cream and brown palette, orange accent, card widgets with soft shadows                                                                                                  |
| Compact  | Lunch Money | 13 px body text, 44 px rows, tighter spacing, small radii, outlined cards, spreadsheet transactions table on wide screens with resizable columns and bulk-select totals |

Midnight comes in six palettes (`palettes.ts`), and the first is the one the app starts with:

| Palette  | Page and cards       | What you can tap |
| -------- | -------------------- | ---------------- |
| Graphite | plain greys          | blue             |
| Black    | true black           | white            |
| Gold     | warm charcoal        | gold             |
| Teal     | black, a bit green   | teal             |
| Lime     | graphite             | lime             |
| Navy     | the navy it began as | blue             |

Colour goes where it says something: the accent on what can be tapped, green, red and yellow in the money, and one colour per category. Pages, cards, the bars and notices stay grey. A palette is a few lines in `palettes.ts`; `contrast.test.ts` checks that every text can be read on every surface in all sixteen themes.

All looks use green for income, red for spending and yellow for pending (`theme.colors.income`, `spending`, `pending`). Net worth has a colour of its own, `netWorth`: blue, or the accent.

`data/appearance.ts` puts the saved look on before the first page is drawn. On the phone a change of look then reaches every style by itself. In a browser only the colours do (they are CSS variables), so two things take care of the sizes: `unistyles.ts` makes every StyleSheet follow the theme, and the root layout redraws the pages when the look changes, at the same address. `e2e/looks.spec.ts` fails when any text has a size its look doesn't have.

## Tokens (`tokens.ts`)

- `colors`: canvas, surfaces, borders, text levels, accent, the four money colours with muted variants, chart colours, tab bar, 12 category slots plus `categoryMuted` tints.
- `type`: display, title, headline, body, bodyStrong, label, caption, micro, amountHero, amountLarge, amount, amountSmall. All Inter (400/500/600/700).
- `space`, `radius`, `size` (icons, avatars, rows, buttons, inputs, tab bar, sidebar, charts, switches), `motion` (fast, normal, slow, spring, press scale), `haptics` (scrub ticks on/off, iOS impact strength), `layout` (card style, dense tables, chart-first).

Add a token instead of a number. ESLint fails on hex/rgb literals and numeric sizes inside `src/features/` and `src/app/`.

## Components (`components/`)

| File                                      | Exports                                                                                                                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Screen.tsx`                              | `Screen`: safe area, title, back, header actions, `width` full or narrow. `tab` makes a second tap on the tab scroll to the top                                                                       |
| `Hero.tsx`                                | `Hero`: the page's number with its label, one line of context and its chart                                                                                                                           |
| `Section.tsx`                             | `Section`: titled card with `note` (a count), `caption`, `trailing`, `action`, `foot` (small print). `onPressTitle` opens a screen, `expanded` and `onToggle` fold the content                        |
| `Columns.tsx`                             | `Columns` (main and side, or two equal ones), `useWide`, `splitEvenly`                                                                                                                                |
| `Card.tsx`                                | `Card` (raised, flat or outlined per look; optional `onPress`). Use `Section` when it has a title                                                                                                     |
| `ListRow.tsx`                             | `ListRow`: leading, title, subtitle (two lines on a row that only opens a page, otherwise one; `subtitleLines` changes it), trailing, chevron, `dimmed`, `dense`                                      |
| `ShareRow.tsx`                            | `ShareRow`: one part of a total, with a bar for its size                                                                                                                                              |
| `Steps.tsx`                               | `Steps`: numbered steps, each a sentence with an optional button or address below it                                                                                                                  |
| `ChipRow.tsx`                             | `ChipRow`: chips on one line that scrolls out to the edge of the screen                                                                                                                               |
| `PeriodSwitcher.tsx`                      | `PeriodSwitcher`: a month or week with a step each way                                                                                                                                                |
| `Text.tsx`, `MoneyText.tsx`               | `Text` with `variant`, `tone`, `numeric`; `MoneyText` for integer minor units, always tabular figures, `colorize` flow/signed                                                                         |
| `Icon.tsx`                                | `Icon` (Lucide icons by name, category icon keys included)                                                                                                                                            |
| `Button.tsx`                              | `Button` (primary, secondary, ghost, danger; sm/md/lg; one line, never wrapped), `IconButton`                                                                                                         |
| `Controls.tsx`                            | `Switch`, `SegmentedControl`, `Chip`, `Badge`, `Dot`, `ProgressBar` (`marker`, and `pace` for green, yellow and red), `TextField` (`icon`, `trailing` for a small control in the field), `FieldFrame` |
| `Private.tsx`                             | `Private`, `Unread`: what the assistant must not see, or needn't (below)                                                                                                                              |
| `List.tsx`                                | `List`: FlashList for lists that can grow                                                                                                                                                             |
| `Form.tsx`                                | `Form`, `FormGroup` (a label over chips or a segmented control), `ChipSet`, `AmountField` (its currency switch is in the field), `SwitchRow`                                                          |
| `DateField.tsx`                           | `DateField`: a date in words that opens a calendar. `optional` adds a button to clear it, `max` is the last day that can be picked. No form asks for a typed date                                     |
| `BottomSheet.tsx`                         | `BottomSheet`: drag to close; on wide screens a dialog in the middle, or a drawer on the right with `placement="drawer"`. The content scrolls, `footer` stays                                         |
| `SheetActions.tsx`                        | `SheetActions` (the footer's buttons, with `aside` and `note`), `SheetConfirm`, `FieldsToFix`, `SheetRows`                                                                                            |
| `Layout.tsx`                              | `VStack`, `HStack`, `Spacer`, `Divider`, `Divided` (hairlines between blocks), `ListInset` (lines a long list up with the title)                                                                      |
| `Decor.tsx`                               | `Avatar` (initials, never logos), `IconBadge`, `EmptyState`, `Banner`                                                                                                                                 |
| `PressableScale.tsx`, `PressableRow.tsx`  | Press-to-shrink wrapper for cards and buttons; highlight on press for rows                                                                                                                            |
| `charts/Charts.tsx`, `charts/LineKey.tsx` | `LineChart` (area, comparison line, scrubbing; `baseline="zero"` for spending), `Sparkline`, `BarChart`, `DonutChart`, `StackedBar`; `LineKey` names a line                                           |

Feature-level building blocks used by several screens: `features/currency/Amount.tsx` (follows the display currency), `features/currency/CurrencyChip.tsx`, `features/transactions/TransactionRow.tsx`, `features/transactions/CategoryPicker.tsx`, and `NeedsBackend`, the one notice for a page that works only with a backend.

## Vibrations (`haptics.ts`, `vibrations.ts`)

Call `haptic(event)`; never call expo-haptics directly. The events are `tap`, `selection` (a pick, a tab), `toggleOn` and `toggleOff`, `longPress`, `tick` (sliding over a chart), `confirm` (saved, reviewed) and `reject` (it didn't work).

Android plays our own patterns through `modules/vibration`, because the ones Android picks by itself were too weak to feel. `vibrations.ts` holds them as plain data, in three versions and three strengths:

| Version     | What it plays                                | Needs                                             |
| ----------- | -------------------------------------------- | ------------------------------------------------- |
| Crisp       | single strokes of the motor: a click, a thud | Android 12 and a motor that knows them            |
| Full        | plain pulses of 6 to 40 ms                   | Android 8 and a motor with more than one strength |
| Phone's own | the clicks the phone's maker tuned           | Android 10                                        |

The app starts with the first one of these that the phone has, on strong. Settings, Appearance, "How it vibrates" changes it, with a button to feel each event. The choice stays on that phone (`data/vibration.ts`). The phone's own strength for touch vibrations counts on top. iOS uses expo-haptics, and a browser has none.

A tap is felt once. Give a control its vibration with `pressHaptic` (`Press` and everything built on it). `tapWith` runs what the tap is for first: when that calls `haptic` itself, such as `confirm` after saving, the control's own is left out. It comes as the finger lands, except inside something that scrolls and on primary buttons, where it comes as the finger lifts (`feel` overrides this). After one on touch, only `reject` still adds another.

The switch in Settings turns them all off. Compact skips the ticks on charts.

## Motion and lists

Reanimated drives press feedback, switches, progress bars and sheets; Gesture Handler (v3 hook API, `usePanGesture`) drives chart scrubbing, sheet dragging and column resizing. In the review queue a swipe right marks a transaction reviewed and a swipe left skips it. One line under the row says why it is asked, with a button for each answer where there are some. Use `List` (`components/List.tsx`, FlashList with one of its errors caught) for any list that can grow.

What keeps it smooth:

- A tab's route wraps its screen in `tabScreen` (`navigation/tabScreen.tsx`). The other tabs are built in the background after the first one shows, and a tab out of sight waits with its redraw until nothing has changed for a moment, or until it is opened (`data/HoldWhileHidden.tsx`).
- In a browser a tab out of sight is also left out of layout and painting, and out of reach of the Tab key (`tabScreen`). On the phone the system does that.
- A page under the one in front keeps its size in a browser (the rule for it is in `public/index.html`). The router's own way of hiding it makes every row in it measure nothing, and a list then draws all the rows it has.
- The website is one file (`asyncRoutes: false` in `app.json`), so no page has to be fetched or waited for when it is opened. What is big and rarely used, such as the barcode drawing, is still fetched when it is needed.
- `PressableRow` paints each row by itself in a browser (`contain: paint`), so scrolling a list doesn't paint the other rows again.
- State that changes while a finger moves (the scrubbed day of a chart) lives in the smallest component that shows it.
- Rows and Home's cards are wrapped in `memo`. `useSame` (`data/memo.ts`) keeps a derived object the same one while it says the same, and the id maps in `useLookups` last as long as the list they were made from.
- A sheet keeps its content while it slides away.
- The Android app asks for the screen's fastest rate (`modules/smoothness`). Without that, Android draws a list 120 times a second only while it glides fast, then 80 and in the last stretch 60 times, which is where the eye follows the text. The emulated phone drew all of it 60 times. Battery saver and the phone's own setting for the screen still win.
- Nothing big is built or redrawn while something scrolls: `whenStill` (`design/scrolling.ts`) holds the building of the other tabs and their redraws back until the page has stood still for a moment.
- To see it on a phone, Settings, Status has "Count the frames": the refreshes without a new picture while something moved, and on which page. `e2e/android/frames.mjs` counts the same way on an emulator, for two builds or for one build compiled in different ways, and `trace.mjs` says what a stop waits for (the "Android frames" workflow runs both).

## What the assistant can read and press

You can tell the app to do something, and it presses its own buttons in front of you (`features/assistant/`). It works on every screen without the screen knowing about it, because the shared components say what they are (`design/reach.ts`): their label, value, whether they are on, and what a press does. That only holds for components from this folder, so:

- A press goes through `PressableScale`, `PressableRow`, `Press`, `Button`, `IconButton`, `ListRow`, `Chip` or a `Text` with `onPress`. Give anything without words an `accessibilityLabel`; that is its name for the assistant too. Two buttons on one page need different names ("Delete Food", "Delete Travel").
- `variant="danger"`, and any button named delete, remove, disconnect, undo and the like, is left to the person. Pass `yours` for others that must be: what leaves the app, opens the camera or a file picker, or sends something to someone.
- A primary `Button` saves. The assistant presses it only right after it has read the page again.
- `TextField secret` hides what is typed. `Private` hides a whole part, such as keys, sign-in pages and gift card codes: it is neither read nor pressed.
- `Unread` leaves out what is drawn twice, such as a chart whose numbers are listed under it.
- `ListRow chosen` marks the picked one in a list of choices.
- `DateField` takes a typed `YYYY-MM-DD` from the assistant, though a person only sees the calendar. `recent` makes it say Today and Yesterday.
- A page has one `Screen`. On a phone a sheet is a window of its own, so what must stay in front of one, such as the assistant's bar, is drawn inside it through `LayerOverlay`.

`page.ts` writes the page in front as text with numbered controls, and `hands.ts` presses and types. Adding cash (`cashCommand.ts`, `cashRun.ts`) and opening a page need no AI. For the rest, `aiRun.ts` sends that text to the AI chosen in Settings through the backend (`POST /v1/assistant/step`) and carries out what it answers, one look at a time. When the AI says it is done, `ended.ts` checks that something was kept (`data/kept.ts`) before the bar shows a tick; a choice that stays on the phone calls `noteKept()` for that. Settings that only say how a page is shown (`VIEW_ONLY` in `data/settingsStore.ts`) are noted apart and count only when the request was about them.

## Navigation

Phones show a bottom bar with Home, Transactions, Budgets, Recurring and Accounts. There is no More menu: Settings opens from the gear at the top right of every page, and Net worth from the number at the top of Accounts. Back in Settings returns to the page the gear was pressed on. The plus for cash floats at the bottom right on Home and Transactions, with the smaller AI button above it, which is there on every page. Both are gone while you review or pick rows, so they never cover a check button there (`quiet` on `Screen`). At 900 px and wider a left sidebar lists all of these plus Net worth, Cash flow, Investments, Planning and Settings, on every screen. Change the order in `navigation/tabs.ts`.

In the phone's app a swipe turns to the tab beside this one (`navigation/TabSwipe.tsx`). What scrolls sideways itself takes the finger first, because it starts sooner: a chart after 4 dp, a sideways list after 8, a row to review after 10, a page after 18. Something new that moves sideways has to start before 18 as well, and it has to be a gesture of Gesture Handler's, or a quick finger passes both marks at once and the page wins. A sideways `ScrollView` gets that from `Sideways` around it, as in `ChipRow` and `TileStrip`. Where a swipe must not turn the page, call `useHoldTabs(true)` from `navigation/holdTabs.ts`, as picking rows and the assistant do. The router keeps tabs out of sight off the window; a swipe puts the next one back, and the pages move once it is drawn. Browsers and wide screens have no swipe.

Settings is a short list that opens one page each (`navigation/settingsPages.ts`). Its search finds every single setting: the words are in `features/settings/find/settingsIndex.ts`, a `SettingsRow` takes its name and help line from there by its `id`, and any other control goes inside a `SettingSpot`. A test fails for a control without a place in that list. Go to another screen with `goTo` and back with `goBack` from `navigation/navigate.ts`: `goBack` takes the address to use when there is nothing to go back to.
