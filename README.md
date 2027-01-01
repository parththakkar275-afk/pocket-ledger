# Pocket Ledger: personal expense tracker for iPhone

Pocket Ledger is a Progressive Web App (PWA): a web app you add to your Home Screen. It then opens full-screen like an app. It is plain HTML, CSS and JavaScript, with no build step, no third-party libraries and no analytics.

## Two ways to run it

| | **A. claude.ai link** (ready now) | **B. Installed PWA** (your own hosting) |
|---|---|---|
| Open from | https://claude.ai/artifact/8Boa9U5LRnKm2XiN6r2uWk | https://parththakkar275-afk.github.io/pocket-ledger/ |
| Where data is stored | Private storage for this artifact on claude.ai, tied to your signed-in account. The platform keeps it separate from anyone else who opens the page, including the owner. It is not end-to-end encrypted. | Only on the phone, in Safari's on-device database (IndexedDB). Nothing is sent anywhere. |
| Sync | Yes, to any device where you are signed in | None. Move data by backup and restore. |
| Offline | No. It needs a connection. | Yes. Fully usable offline once installed. |
| Needs an account | claude.ai sign-in | No |
| Capacity | About 25,000 saved items (years of normal use) | Limited by phone storage |

The app shows which mode it is in at the top right: "Saved to your account" or "On this device".

### Setup A: use it today
1. On your iPhone, open the link above in Safari (or in the Claude app) and sign in to claude.ai.
2. Optional: in Safari, tap **Share**, then **Add to Home Screen**. This adds a shortcut to the page. It is not a standalone offline app.

### Setup B: install as a standalone offline app
Live at **https://parththakkar275-afk.github.io/pocket-ledger/** (GitHub Pages, from the `main` branch of this repository). To publish an update: bump `CACHE` in `sw.js`, then commit and push. The installed app picks up the new version the next time it is opened.

To host it somewhere else instead:
The folder must be served over **https** (a requirement for PWAs). Any free static host works. For example:
- **GitHub Pages:** create a repository, upload the contents of this folder, then go to Settings → Pages → Deploy from branch.
- **Netlify** or **Cloudflare Pages:** drag the folder onto their deploy page. A free account keeps the site permanently.

Upload these files: `index.html`, `styles.css`, `app.js`, `sw.js`, `manifest.webmanifest`, and `icons/`. The `scripts/` folder is not needed.

Then on your iPhone:
1. Open your https address in **Safari**.
2. Tap **Share** (the square with an up arrow), then **Add to Home Screen**, then **Add**.
3. Open **Ledger** from the Home Screen. Always use this icon: data saved inside the installed app is separate from data in the Safari tab.

Why installing matters: Safari may delete stored data for websites you haven't used in 7 days. Apps added to the Home Screen are exempt. The app shows a reminder until you install it.

No desktop is needed for everyday use. A computer is only needed once, to upload the files for Setup B.

## Household sharing (claude.ai version only)
Sharing needs somewhere online that both phones can reach, so it lives in the claude.ai version (Setup A). The installed GitHub Pages app stays personal and on-device.

- **Two ledgers:** tap the pill at the top right (👤 Personal ▾ / 🏠 Household ▾) to switch.
  - **Personal** is private to each person, even from each other.
  - **Household** is shared. It has its own entries, budgets, categories, accounts, recurring items and currency.
- **Who did what:** each household entry shows who added it (You / their name). Filters can show one person's entries, and Reports has "Spending by person".
- **Live updates:** changes appear on the other phone within seconds while the app is open.
- **Who can see it:** household data is visible only to people you give **Contributor or Editor** access. Viewers and commenters get nothing. It is stored on claude.ai and is not end-to-end encrypted.
- **Inviting your partner:**
  1. Open More → Household sharing and tap **Share** (or use the artifact's Share menu on claude.ai).
  2. Add their email as **Editor**. Someone outside your organization must be an Editor, and your organization must allow outside invites.
  3. They open the link, sign in to claude.ai and pick **Household**. Android works too, in Chrome or the Claude app.
- **View only:** anyone who can open the page but not edit sees a "View only" notice, and their changes are refused.
- **Starting with existing entries:** in Personal, Download backup. Switch to Household and Restore it. Do this only while the household is empty, because restoring replaces it.
- **Test:** `scripts/household-e2e.mjs` simulates two people plus a view-only member sharing one store (22 checks).

## Backup, restore and CSV export
All three are under **More → Backup, restore & export**.

- **Download backup:** saves `pocket-ledger-backup_<date>.json`, which contains everything: transactions, categories, accounts, budgets, recurring rules and preferences. On iPhone the share sheet opens: choose **Save to Files** and pick iCloud Drive. The Home screen reminds you after 30 days without a backup.
- **Restore from backup:** pick a backup `.json` file. The app checks it, shows what it contains and warns that restoring **replaces everything currently in the app**. It also offers **Download current data first**. Files that aren't Pocket Ledger backups are rejected, and damaged entries are skipped and counted.
- **Export CSV:** choose all time, this month, last month, this year or the current Activity filter. The file opens in Numbers, Excel or Google Sheets. It is a report, not a backup, so it cannot be restored.
- **Change or lose your phone:**
  - Setup A: sign in on the new device and your data is there.
  - Setup B: restore your latest backup file on the new phone. Without a backup, data on a lost phone cannot be recovered.

## Features
- **Transactions:** add, edit, duplicate and delete expenses, income and transfers between accounts. Each has an amount, category and subcategory, date, account, payee and note. Deleting asks for confirmation and offers Undo. The Save button ignores repeated taps.
- **Quick entry:** tap +, type the amount (decimal keypad), tap a category, then Save. Account defaults to the last one used, date to today, with Today and Yesterday buttons. Payee suggestions come from past entries, and a known payee fills in its usual category.
- **Recurring:** weekly, monthly, yearly or daily repeats with an optional end date, pause and edit. Due copies are added when you open the app, including any missed. Monthly dates on the 29th to 31st move to the last day of shorter months.
- **Search and filters:** text search across payee, note, category, account and amount. Filters for date range (presets or custom), type, category including its subcategories, account, and minimum and maximum amount.
- **Categories:** 20 default expense and 6 income categories, including subcategories. Add, rename, reorder (↑ ↓), archive, delete when unused, choose an icon and a colour.
- **Budgets:** an overall monthly budget and per-category budgets (subcategory spending counts). Each shows spent, remaining and percentage. Warnings appear at a threshold you choose (80% by default) and when you go over, as Home alerts and right after saving an expense.
- **Accounts:** cash, bank, credit card, wallet/UPI, savings and other. Each has an opening balance (it can be marked as owed), a current balance and its own transaction history. All balances are **tracked manually**: nothing links to a bank.
- **Dashboard:** spent, income and net for the month, daily average, budget meter, alerts, top categories, recent transactions and the next 14 days of recurring items.
- **Reports:** week, month, year or custom range. Income vs spending bar chart (tap a bar for its amounts), spending and income by category (tap one to see its transactions) and top payees. Empty states explain what to do.
- **Data:** CSV export, JSON backup and restore, sample data that you can remove, and erase-all, which requires typing DELETE.
- **iPhone:** works on screens down to 320px wide (iPhone SE). Touch targets are at least 44px. Light and dark mode follow your phone's setting. Inputs use 16px text so iOS doesn't zoom in, and the layout respects the notch and Home indicator.

## Accuracy
- Amounts are stored as whole minor units (paise or cents), so totals have no floating-point rounding errors. Decimals are limited to what the currency allows (2 for INR).
- Dates are stored as plain calendar dates (YYYY-MM-DD) without a time zone, so an entry never moves to another day when you travel.
- Currency is one setting for the whole app (INR by default). Changing it only changes how amounts are displayed: nothing is converted.

## Sample data
Use **More → Backup → Load sample data**, or the button on an empty Home screen. It loads about 3 months of made-up entries, a rent rule and budgets, all tagged **Sample**. **Remove sample data** deletes only items with that tag.

## Limitations
- No bank or card syncing, by design. It would require a paid aggregator service and sharing bank credentials.
- No push notifications or reminders. Budget warnings appear inside the app, and recurring items are added when you open it.
- No receipt photos, multiple currencies or currency conversion.
- Setup A needs a connection. Setup B has no sync between devices: use backup and restore instead.
- Data in the installed Home Screen app is separate from data in a Safari tab at the same address.

## Privacy
The app asks only for the transactions you type. It never asks for bank passwords, card numbers, your name or your email. There are no analytics, ads or third-party scripts.

## For whoever maintains it
- `app.js`: all logic (storage adapters, views, sheets, data import and export).
- `styles.css`: styles.
- `sw.js`: offline cache. Bump `CACHE` in this file when you change app files.
- `scripts/make_icons.js`: regenerates the PNG icons with no dependencies.
- `scripts/e2e.mjs`: end-to-end test in headless Chrome. Serve the folder at `http://127.0.0.1:8765`, then run `node scripts/e2e.mjs`.
