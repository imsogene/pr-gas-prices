#!/usr/bin/env python3
"""
Puerto Rico gas prices
----------------------
Downloads DACO's daily "Precios Prevalecientes de Mayoristas de Gasolina" PDFs,
reads every wholesaler's regular / premium / diesel price, and builds a
dashboard page (gas_prices.html) that opens in your browser.

Usage:
    python gas_pr.py              # fetch the last 30 days, build the page, open it
    python gas_pr.py --days 90    # fetch more history
    python gas_pr.py --offline    # don't download, just rebuild from PDFs already saved
    python gas_pr.py --no-open    # build the page without opening the browser

If downloading ever fails, download the PDFs yourself from DACO's site, drop
them in the "pdfs" folder next to this script and run with --offline.

Requires: pip install pdfplumber
"""

import argparse
import datetime as dt
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

try:
    import pdfplumber
except ImportError:
    sys.exit("Missing library. Run:  pip install pdfplumber")

HERE = Path(__file__).resolve().parent
PDF_DIR = HERE / "pdfs"
DATA_FILE = HERE / "gas_data.json"
MISS_FILE = HERE / "pdfs" / "_not_found.json"
OUT_HTML = HERE / "gas_prices.html"

LITERS_PER_GALLON = 3.785411784
INDEX_PAGE = "https://www.daco.pr.gov/recursos/estudios-economicos/datos-de-combustible/"
UA = {"User-Agent": "Mozilla/5.0 (PR gas price dashboard; personal use)"}

MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
         "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
MONTHS_EN = ["january", "february", "march", "april", "may", "june", "july",
             "august", "september", "october", "november", "december"]
MONTH_LOOKUP = {m: i + 1 for i, m in enumerate(MESES)}
MONTH_LOOKUP.update({m: i + 1 for i, m in enumerate(MONTHS_EN)})
MONTH_LOOKUP.update({m[:3]: i + 1 for i, m in enumerate(MONTHS_EN)})
MONTH_LOOKUP["setiembre"] = 9
# Spanish 3-letter abbreviations ("Dic. 10, 2026"); "set" is the old spelling of septiembre.
MONTH_LOOKUP.update({m[:3]: i + 1 for i, m in enumerate(MESES)})
MONTH_LOOKUP["set"] = 9
MONTH_LOOKUP["sept"] = 9


# ---------------------------------------------------------------- downloading

def http_get(url, timeout=20):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def date_from_name(name):
    """'PRECIOS DE MAYORISTAS 26 DE Agosto 2026.pdf' -> date(2026, 8, 26)"""
    s = urllib.parse.unquote(name).replace("-", " ").lower()
    m = re.search(r"(\d{1,2})\s+de\s+([a-záéíóú]+)\s+(\d{4})", s)
    if not m or m.group(2) not in MONTH_LOOKUP:
        return None
    try:
        return dt.date(int(m.group(3)), MONTH_LOOKUP[m.group(2)], int(m.group(1)))
    except ValueError:
        return None


def links_from_index():
    """Try DACO's fuel-data page and collect every wholesaler-price PDF link."""
    try:
        page = http_get(INDEX_PAGE).decode("utf-8", "replace")
    except Exception as e:
        print(f"  (index page not available: {e.__class__.__name__}; will guess file names)")
        return {}
    found = {}
    for href in re.findall(r'href=["\']([^"\']+\.pdf)["\']', page, re.I):
        if "mayorista" not in urllib.parse.unquote(href).lower():
            continue
        d = date_from_name(href.rsplit("/", 1)[-1])
        if d:
            found.setdefault(d, urllib.parse.urljoin(INDEX_PAGE, href))
    print(f"  index page lists {len(found)} report(s)")
    return found


def candidate_urls(d):
    """DACO has used a few naming patterns over time; try them all."""
    q = urllib.parse.quote
    mes = MESES[d.month - 1]
    out = []
    for m in (mes.capitalize(), mes, mes.upper()):
        base = f"PRECIOS DE MAYORISTAS {d.day} DE {m} {d.year}"
        for suffix in ("", " (1)"):
            out.append("https://docs.pr.gov/files/DACO/Gasolina/"
                       "Precios%20de%20Mayoristas%20Gasolina%20y%20Diesel/"
                       + q(base + suffix) + ".pdf")
        prev = d.replace(day=1) - dt.timedelta(days=1)
        for folder in (f"{d.year}/{d.month:02d}", f"{prev.year}/{prev.month:02d}"):
            for suffix in ("", "-1", "-2"):
                out.append(f"https://www.daco.pr.gov/wp-content/uploads/{folder}/"
                           f"PRECIOS-DE-MAYORISTAS-{d.day}-DE-{m}-{d.year}{suffix}.pdf")
    return out


def fetch_one(d, url_hint=None):
    target = PDF_DIR / f"{d.isoformat()}.pdf"
    for url in ([url_hint] if url_hint else []) + candidate_urls(d):
        try:
            data = http_get(url)
        except (urllib.error.URLError, TimeoutError, OSError):
            continue
        if data[:4] == b"%PDF":
            target.write_bytes(data)
            return d, True
    return d, False


def download(days):
    PDF_DIR.mkdir(exist_ok=True)
    misses = set(json.loads(MISS_FILE.read_text())) if MISS_FILE.exists() else set()
    today = dt.date.today()
    wanted = [today - dt.timedelta(days=i) for i in range(days)]
    index = links_from_index()

    todo = []
    for d in wanted:
        if (PDF_DIR / f"{d.isoformat()}.pdf").exists():
            continue
        # Past days we already looked for and couldn't find: skip (DACO doesn't publish every day).
        if d.isoformat() in misses and (today - d).days > 2 and d not in index:
            continue
        todo.append(d)

    if not todo:
        print("  nothing new to download")
        return
    print(f"  checking {len(todo)} day(s) on DACO's site...")
    got = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        for d, ok in pool.map(lambda d: fetch_one(d, index.get(d)), todo):
            if ok:
                got += 1
                misses.discard(d.isoformat())
                print(f"    ✓ {d}")
            else:
                misses.add(d.isoformat())
    MISS_FILE.write_text(json.dumps(sorted(misses)))
    print(f"  downloaded {got} new report(s)")


# ---------------------------------------------------------------- parsing

NUM = r"(\d{1,3}\.\d{1,2})"
DATE = r"([A-Za-zÁÉÍÓÚáéíóúñ]+\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}/\d{1,2}/\d{2,4})"
ROW = re.compile(rf"^(?P<name>.*?)\s*{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s+{DATE}\s+{NUM}\s+{NUM}\s+{DATE}\s*$")


def parse_row_date(s):
    s = s.strip().replace(",", "").replace(".", "")
    m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{2,4})$", s)
    if m:  # header says dd/mm/aa
        dd, mm, yy = map(int, m.groups())
        return dt.date(yy + 2000 if yy < 100 else yy, mm, dd)
    parts = s.split()
    if len(parts) == 3 and parts[0].lower() in MONTH_LOOKUP:
        return dt.date(int(parts[2]), MONTH_LOOKUP[parts[0].lower()], int(parts[1]))
    return None


def per_gallon(liter, gallon):
    """Return a sane price in cents/gallon. DACO's sheets occasionally have a typo
    in one of the two columns, so cross-check them."""
    liter, gallon = float(liter), float(gallon)
    from_liter = liter * LITERS_PER_GALLON
    if abs(from_liter - gallon) <= 1.5:
        return gallon
    # One of them is wrong. Pick the one in a plausible range (cents/gallon 150-900).
    if 150 <= gallon <= 900 and not (150 <= from_liter <= 900):
        return gallon
    if 150 <= from_liter <= 900 and not (150 <= gallon <= 900):
        return from_liter
    return gallon


def clean_name(parts, sep=" "):
    name = sep.join(re.sub(r"\s+", " ", p).strip() for p in parts if p and p.strip())
    name = re.sub(r"\*+", "", name)
    return re.sub(r"[ \t]+", " ", name).strip(" -/")


def make_row(rl, rg, pl, pg, rdate, dl, dg, ddate):
    """Build one price row. Returns None if the date can't be read."""
    d = parse_row_date(rdate)
    if d is None:
        return None
    dd = parse_row_date(ddate) if ddate else None
    row = {
        "date": d.isoformat(),
        "regular": round(per_gallon(rl, rg), 2),
        "premium": round(per_gallon(pl, pg), 2),
        "diesel": round(per_gallon(dl, dg), 2),
        "diesel_date": (dd or d).isoformat(),
    }
    # GUESS: DACO sometimes types the wrong month in the gasoline date column
    # (e.g. "June 14, 2026" next to a diesel date of "July 14, 2026" in a July report).
    # Same day and year but a different month → trust the diesel column.
    if dd and dd != d and dd.day == d.day and dd.year == d.year:
        row["date"] = dd.isoformat()
        row["date_fixed"] = True
    return row


# ---- main parser: the PDF's table grid (one cell per wholesaler)

def _find_columns(header):
    """Work out which table column holds what from the header row."""
    cols = {}
    fechas = []
    for i, cell in enumerate(header):
        c = (cell or "").lower()
        if "mayorista" in c:
            cols["name"] = i
        elif "regular" in c:
            cols["regular"] = i
        elif "premium" in c:
            cols["premium"] = i
        elif "diesel" in c:
            cols["diesel"] = i
        elif "fecha" in c:
            fechas.append(i)
    if len(fechas) != 2 or len(cols) != 4:
        return None
    cols["date"], cols["diesel_date"] = fechas
    return cols


def _pairs(cell):
    """'92.70 350.91\n91.70 347.12' -> [('92.70','350.91'), ('91.70','347.12')]"""
    return re.findall(NUM + r"\s+" + NUM, cell or "")


def _dates(cell):
    return re.findall(DATE, cell or "")


def parse_tables(tables):
    """Parse the rows of DACO's table (as returned by pdfplumber's extract()).

    Each wholesaler is one table row whose cells hold one line per price change,
    so wholesalers can't run into each other the way they can in plain text.
    Returns None if no DACO-shaped table is found, so the caller can fall back."""
    out, found = [], False
    for rows in tables:
        cols = None
        for r in rows:
            if cols is None:
                cols = _find_columns(r)
                continue
            cell = lambda k: r[cols[k]] if cols[k] < len(r) else None
            reg, prem, dsl = _pairs(cell("regular")), _pairs(cell("premium")), _pairs(cell("diesel"))
            dates, ddates = _dates(cell("date")), _dates(cell("diesel_date"))
            n = len(dates)
            if n == 0:
                continue
            if not (len(reg) == len(prem) == len(dsl) == n):
                continue  # cell layout we don't understand; skip rather than mis-assign
            found = True
            prows = []
            for i in range(n):
                row = make_row(*reg[i], *prem[i], dates[i], *dsl[i],
                               ddates[i] if i < len(ddates) else None)
                if row:
                    prows.append(row)
            if not prows:
                continue
            name = clean_name((cell("name") or "").splitlines(), sep=" / ")
            if not name and out:
                # A row with no name cell is a wholesaler continued from the previous
                # page or row; attach it there.
                out[-1]["rows"].extend(prows)
                continue
            out.append({"name": name or f"(name not read #{len(out) + 1})", "rows": prows})
    return out if found else None


# ---- fallback parser: plain text (used only when no table grid is found)

def parse_text(text):
    """Turn the PDF's text into a list of wholesalers with their price rows.

    Fallback only. In plain text the name cell is spread over the wholesaler's
    rows and there is no sign of where one wholesaler ends, so a new one starts
    whenever the date stops increasing. That merges two wholesalers when the first
    one's last date is earlier than the next one's first date."""
    groups, cur = [], None
    for line in text.splitlines():
        m = ROW.match(line.strip())
        if not m:
            continue
        g = m.groups()
        name, (rl, rg, pl, pg), rdate, (dl, dg), ddate = g[0], g[1:5], g[5], g[6:8], g[8]
        row = make_row(rl, rg, pl, pg, rdate, dl, dg, ddate)
        if row is None:
            continue
        if cur is None or row["date"] <= cur["rows"][-1]["date"]:
            cur = {"name_parts": [], "rows": []}
            groups.append(cur)
        if name.strip():
            cur["name_parts"].append(name)
        cur["rows"].append(row)

    out = []
    for i, gr in enumerate(groups, 1):
        out.append({"name": clean_name(gr["name_parts"], sep=" / ") or f"(name not read #{i})",
                    "rows": gr["rows"]})
    return out


def page_tables(page):
    """pdfplumber sometimes sees DACO's grid as two tables side by side (gasoline on
    the left, diesel on the right). Glue those back into one table, row by row."""
    found = sorted(page.find_tables(), key=lambda t: (round(t.bbox[1]), t.bbox[0]))
    merged = []  # [(bbox, rows)]
    for t in found:
        rows = t.extract()
        for i, (bb, mrows) in enumerate(merged):
            same_band = abs(bb[1] - t.bbox[1]) < 3 and abs(bb[3] - t.bbox[3]) < 3
            if same_band and len(mrows) == len(rows) and t.bbox[0] >= bb[2] - 3:
                merged[i] = ((bb[0], bb[1], t.bbox[2], bb[3]),
                             [a + b for a, b in zip(mrows, rows)])
                break
        else:
            merged.append((t.bbox, rows))
    return [rows for _, rows in merged]


def parse_pdf(path):
    with pdfplumber.open(path) as pdf:
        tables = [rows for p in pdf.pages for rows in page_tables(p)]
        result = parse_tables(tables)
        if result:
            return result
        text = "\n".join((p.extract_text() or "") for p in pdf.pages)
    print(f"  note: no price table grid found in {Path(path).name}; reading plain text instead"
          " (wholesaler names and boundaries may be wrong)")
    return parse_text(text)


def build_data():
    data = {"reports": {}}
    for pdf in sorted(PDF_DIR.glob("*.pdf")):
        d = None
        try:
            d = dt.date.fromisoformat(pdf.stem)
        except ValueError:
            d = date_from_name(pdf.name)  # PDFs you dropped in by hand
        if d is None:
            print(f"  skipping {pdf.name}: can't tell its date from the file name")
            continue
        try:
            suppliers = parse_pdf(pdf)
        except Exception as e:
            print(f"  skipping {pdf.name}: {e}")
            continue
        if not suppliers:
            print(f"  warning: no prices found in {pdf.name} (format may have changed)")
            continue
        data["reports"][d.isoformat()] = suppliers
    data["generated"] = dt.datetime.now().isoformat(timespec="minutes")
    DATA_FILE.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    return data


# ---------------------------------------------------------------- page

def build_html(data):
    template = (HERE / "dashboard_template.html").read_text(encoding="utf-8")
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    OUT_HTML.write_text(template.replace("/*__DATA__*/null", payload), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description="Puerto Rico gas price dashboard (DACO data)")
    ap.add_argument("--days", type=int, default=30, help="how many days back to fetch (default 30)")
    ap.add_argument("--offline", action="store_true", help="don't download; use PDFs already in ./pdfs")
    ap.add_argument("--no-open", action="store_true", help="don't open the browser")
    args = ap.parse_args()

    PDF_DIR.mkdir(exist_ok=True)
    if not args.offline:
        print("Downloading DACO reports...")
        download(args.days)
    print("Reading PDFs...")
    data = build_data()
    n = len(data["reports"])
    if n == 0:
        print("No reports found. If downloads keep failing, save DACO's PDFs into the 'pdfs' folder"
              " and run:  python gas_pr.py --offline")
    else:
        latest = max(data["reports"])
        print(f"  {n} report(s); latest is {latest} with {len(data['reports'][latest])} wholesalers")
    build_html(data)
    print(f"Page written to {OUT_HTML}")
    if not args.no_open:
        webbrowser.open(OUT_HTML.as_uri())


if __name__ == "__main__":
    main()
