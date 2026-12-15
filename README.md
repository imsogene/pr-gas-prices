# Puerto Rico Gas Prices

Downloads DACO's daily wholesale gas price reports (Precios Prevalecientes de
Mayoristas de Gasolina), reads every wholesaler's Regular / Premium / Diesel
price, and builds a dashboard page that opens in your browser.

## Run it (Windows)
1. Install Python 3 from python.org (tick "Add Python to PATH").
2. Double-click `run_windows.bat`.

Or from a terminal:
    pip install pdfplumber
    python gas_pr.py              # last 30 days
    python gas_pr.py --days 90    # more history
    python gas_pr.py --offline    # rebuild from PDFs already downloaded

The page is `gas_prices.html`. Run the script again any day to update it.

## If downloading fails
DACO sometimes changes file names. Download the PDFs yourself from
https://www.daco.pr.gov/recursos/estudios-economicos/datos-de-combustible/
and put them in the `pdfs` folder. Keep DACO's file name (it holds the date),
then run `python gas_pr.py --offline`.

## Good to know
- These are **wholesale** prices. The pump price is higher because of the station's margin.
- Prices are shown per liter by default, since that's how PR pumps price fuel. Switch to per gallon at the top.
- Wholesaler names and prices are read from the table grid in DACO's PDF, one table row per
  wholesaler, so neighbouring wholesalers no longer get merged or split. A name shows as
  "Company / Brand" (for example "Best Pet. Corp. / Gulf"), so the same company can appear
  once per brand. If a PDF ever comes without table borders, the script falls back to reading
  plain text and prints a note; names may be wrong in that case.
- DACO sometimes types the wrong month in the gasoline date column (e.g. June instead of July).
  When the diesel date has the same day and year, the script uses it and marks the row with
  `"date_fixed": true` in gas_data.json.
- DACO's old fuel-data index page no longer exists, so the script guesses file names on
  docs.pr.gov. That works for the 2026 reports.

## Tests
    pip install pdfplumber pytest
    python -m pytest tests

`tests/samples/` holds six real DACO reports (Jul-Dec 2026) plus two small made-up PDFs built
by `tests/make_synthetic_pdfs.py` (needs reportlab only if you want to rebuild them).

## Hosted version (GitHub Pages, updates itself)
`.github/workflows/update.yml` runs on GitHub's servers twice a day
(12:15 PM and 6:15 PM Puerto Rico time), downloads any new DACO reports,
commits them to the repo so history builds up, and publishes the page to
GitHub Pages. Nobody's computer has to be on.

One-time setup:
1. Put this folder in a **public** GitHub repository (Pages is free for public repos).
2. In the repo: Settings → Pages → Source: **GitHub Actions**.
3. Actions tab → "Update gas prices" → **Run workflow** for the first build.

The page then lives at `https://<your-username>.github.io/<repo-name>/`.
If DACO has nothing new, the page is rebuilt from what is already saved, and a
banner warns visitors when the newest report is more than 4 days old.
