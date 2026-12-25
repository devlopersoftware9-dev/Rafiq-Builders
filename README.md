# Rafiq-Builders

## Sign-in and access
Everyone signs in on the dashboard with a PIN (`auth.js`). The admin opens **Users & access** to add
users, set their PIN and role (admin, supervisor, HOD, user) and tick which tools they may open.
Each user only sees their tools, and a tool page sends anyone without access back to the dashboard.
Users are stored in the Google Sheet *Users* tab (Name, Role, PIN, Active, Access) through the Apps
Script web app; without it the app runs in demo mode. Note: this is a static website, so the tool
pages themselves are not secret; the PIN check protects the data in the Google Sheet.

Tools dashboard: https://devlopersoftware9-dev.github.io/Rafiq-Builders/

| Tool | Folder | Link |
|---|---|---|
| Cheque Printer | `cheque-printer/` | https://devlopersoftware9-dev.github.io/Rafiq-Builders/cheque-printer/ |
| Mali & House Cleaning Roster | `roster/` | https://devlopersoftware9-dev.github.io/Rafiq-Builders/roster/ |
| Bank Reconciliation | `bank-reconciliation/` | https://devlopersoftware9-dev.github.io/Rafiq-Builders/bank-reconciliation/ |
| Vendor Reconciliation | `vendor-reconciliation/` | https://devlopersoftware9-dev.github.io/Rafiq-Builders/vendor-reconciliation/ |
| All Vehicles | `vehicles/` | https://devlopersoftware9-dev.github.io/Rafiq-Builders/vehicles/ |

### Adding a new tool
1. Create a folder for it (e.g. `bank-reconciliation/`) with its own `index.html`.
2. Add one entry to the `TOOLS` list in the root `index.html`.
3. Link back to the dashboard from the tool with `<a href="../">`.

## All Vehicles
List of the company vehicles (number, owner, type, E-Tag ID, register date, due date, status) with
search, filters and print. **Add vehicle** and **Edit** save to the sheet. The data stays in the Google Sheet tab *E-Tag-ID* and is never put in this repository.
To link it, set `VEHICLE_SHEET_ID` in the deployed Apps Script (`roster/apps-script/Code.gs`) and deploy a new
version. Until then the page lets the user paste a copy of the table and add to it, saved in that browser only; once the
sheet is linked, the page offers to send those entries to it.

## Android app
The Android app (APK) is in `android/`; see `android/README.md`.

## Cheque Printer

Browser-based tool to fill and print bank cheques on a printer. No server or installation needed: open `cheque-printer/index.html` in Chrome or Edge.

### Features
- Date printed as `DDMMYYYY` in the 8 date boxes (SBP standard, PSD Circular No. 1 of 2014)
- Pay to name, amount in figures, and amount in words, generated automatically in English
  - Million (international) or Lakh / Crore system
  - Long amounts wrap onto the second words line automatically
- Optional "A/C Payee Only" crossing and "or bearer" strike-through
- Preset list of Pakistani banks, plus custom banks or cheque books
- Per-bank layout calibration: drag fields in the preview or set positions in mm
- Direct print, or a PDF at exact cheque size
- Cheque register with CSV export for Excel
- Layout export and import (JSON) to copy the calibration to another computer

### How to print
1. Fill in Bank, Date, Pay to and Amount.
2. Click **Seedha print karein** (direct print) or **Print PDF banayein** (PDF download).
3. In the print dialog set scale to **Actual size / 100%**. Turn off "Fit to page".

### One normal cheque view for every bank
Every bank uses the normal cheque view (the Excel print-area presets in `banks.js` are no longer used).
Each user sets the boxes once against their own cheque and clicks **Save layout**.

### SBP standard layout and feeding
Banks without their own layout use the State Bank standard layout (PSD Circular 1 of 2014): date boxes
DDMMYYYY top-right, Pay line ending in "or bearer", two Rupees lines, PKR box on the right.
By default these print on a cheque-size page turned a quarter turn, so the cheque goes into the printer
**date and amount side (right edge) first**. Other feeding options are under *Paper in printer*.

### Bank layouts
Saved layouts for each bank live in `cheque-printer/banks.js` (size and field positions in mm).
When a bank is selected its saved layout loads automatically; no adjustment is needed before printing.
To add a bank, measure its cheque (or a straight scan of it) and add an entry to `banks.js`.
Banks without an entry use the SBP standard default and show "Layout not set up yet".

### Setting up a new bank (simple)
Under the preview there are three options:
1. **Set up from a cheque photo**: drop a scan or a photo (taken from straight above) of a blank cheque.
   The tool finds the cheque corners, straightens it, and reads the 8 date boxes, the Pay line,
   the amount-in-words lines and the amount box (`cheque-reader.js`, plain JavaScript, runs in the browser).
   Enter the cheque size from a ruler, check what was found, then click *Use this layout*.
   The result is an Excel-style layout (boxes you can click and edit in the preview) printed on Letter landscape,
   with the cheque at the same place on the page as the office Excel templates (`FEED_DEFAULT` in
   `index.html`, worked out from the Meezan template and a Meezan cheque photo), so cheques go into the
   printer the same way as before.
2. **Same layout as another bank**: copy a bank's saved layout in one click.
3. **Whole print a little off?**: after a test print, move everything together in 1 mm steps.
Then click **Save layout**. To change one field, open the adjust section and click its box in the preview.

### Printing (everyday use)
Choose a bank, fill in date, Pay to and amount, click **Print now** (Actual size / 100%), and put the cheque
in the printer as shown under the preview. All layout and format settings are inside
*"Print not lining up on the cheque? Adjust this bank's layout"*, closed by default.

When you change `banks.js` or `cheque-reader.js`, bump the `?v=` number on their `<script>` tags in
`cheque-printer/index.html`, so browsers load the new file instead of a cached copy.

### First-time calibration (once per bank / cheque book)
1. Click **Test print (plain paper)** and print it on plain A4 at 100%.
2. Hold the printout behind a blank cheque against the light and check where the text falls.
3. Fix positions under **Layout & printer settings** (mm), or drag fields in the preview.
4. Use **Printer offset X/Y** if every field is shifted by the same amount.
5. Choose the paper mode that matches how the cheque sits in your printer: cheque-size page, A4 top-left, or A4 top-center.

Layouts and the register are saved in the browser (localStorage). Use **Layout file save karein** to back up the layouts or move them to another PC.


## Mali & House Cleaning Roster
Monthly Gardening and Cleaning schedule. Admin adds work (work, start/finish date, workers);
the supervisor marks it **Checked** and the HOD marks it **Verified**. Each step stores who did it and
the server date and time, plus remarks. Late checks (after the finish date) are flagged.

Data is kept in a Google Sheet through a Google Apps Script web app (`roster/apps-script/Code.gs`,
setup steps at the top of that file). Users and PINs are in the sheet's *Users* tab (roles: admin,
supervisor, hod). Without a connected sheet the page runs in demo mode (PINs 1234 / 1111 / 2222).

## Bank Reconciliation

Banks, then accounts, then saved reconciliations. For each period upload the bank statement (PDF)
and the ledger exported from the school system (Excel/CSV). The tool matches the entries, lists
every difference, builds the BRS and a JV booking sheet, and downloads it all as Excel.

- **Marked statement** opens the bank's own PDF with every unmatched line coloured and a comment beside it, and
  downloads it. The PDF is kept in the browser (IndexedDB); `lib/` holds pdf-lib (MIT) for writing it.
- **Marked ledger** makes a PDF of the ledger (A4 table) with the same colours and comments.
- Click the Difference box to see what it is made of: groups that add up to it, each with its entries.
- These open as windows that can stay open together: move by the title bar, resize at the corner, or use the bar at the
  bottom to open another one beside them. The page behind stays usable.
- **Contra entries** lists an entry together with the entry that corrects it: a wrong ledger entry and the JV that takes it
  out, a bank entry booked later by a JV, or a payment the bank returned. Each pair counts only after the user confirms it;
  until then both stay open and no other JV is suggested for them. Periods closed earlier keep their result.
- **Other accounts** compares the open entries with those of every other account saved in the browser, to find entries posted
  in the wrong account, and shows the one JV that corrects both (`crossAccounts` in `recon-core.js`).
- **Corrections** keeps a record (`p.log`): each new ledger or statement for a period is compared with the one before it,
  and what was wrong and how it was put right is stored with date, user and file, also after the period is closed.
- Every tab and window has **Print** (A4; "Save as PDF" in the print window) and **Excel**. Download Excel gives all tabs in one file.
- Statement formats: UBL (more banks are added in `recon-core.js`).
- Matching: same amount and date; same amount a few days apart; one bank entry for several fees
  of one family (by parent name); one fee paid in two bank entries; JV totals booked later; and
  possible matches (same name, close amount) that the user confirms.
- Workflow: book the JVs in the school system, export the ledger again and upload it, then
  Close period. The closing balances become the next opening and open items are checked again.
- Data is saved in the browser (localStorage `rb-recon-v1`); Download backup moves it.
- Computer folder (Chrome/Edge): choose a folder with `Statements/` (PDFs) and `GL/` (Excel) once.
  Each account then has **Create reconciliation from computer folder**: it joins that account's
  statements by opening/closing balance and takes its ledger lines (GL account code, or a file
  named with the account's last 4 digits) for the same dates. Nothing is created automatically.
- `recon-core.js` has no page code, so it can be tested in Node.

## Vendor Reconciliation

Any number of vendors, each with its own saved reconciliations: the vendor's statement against our
ledger. It has its own access tick (`vendor`), so a user can have it without Bank Reconciliation.

- Both files can be PDF, Excel or CSV in any layout. The columns are guessed, shown for checking, and
  remembered per vendor. A GL export with all accounts also works: pick the vendor's account.
- Everything runs in the browser, without AI. For a scanned PDF there is an optional manual step: copy the
  instructions into Claude, attach the file there, and paste the table back.
- Matching: invoice number and amount, amount and date, several lines for one, same invoice number
  with another amount. Lines can also be matched or unmatched by hand.
- Data is saved in the browser (localStorage `rb-vendor-v1`), separate from the bank data.
- `vendor-core.js` has no page code, so it can be tested in Node.
