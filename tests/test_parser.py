"""Tests for the DACO PDF parser.  Run:  python -m pytest tests"""
import datetime as dt
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import gas_pr  # noqa: E402

SAMPLES = HERE / "samples"
REAL = sorted(SAMPLES.glob("PRECIOS DE MAYORISTAS *.pdf"))

# The 14 wholesaler/brand rows DACO printed in every report from Jul-Dec 2026.
EXPECTED_NAMES = [
    "Total Petroleum", "T - Express", "SOL PUERTO RICO / Mobil", "Puerto Rico Energy LLC / Puma",
    "TORAL / SHELL", "Best Pet. Corp. / Gulf", "BVI Gas Inc DBA / Cabo Rojo Gas & Oil / Ultra top Fuel",
    "Ecomaxx / Peerless Oil", "Sunoco / Peerless Oil", "Bitas's Fuel Corp.", "American Petroleum",
    "Puerto Rico Energy LLC / Texaco", "Best Pet. Corp. / Phillips 66", "Best Pet. Corp. / 76",
]


def by_name(suppliers):
    return {s["name"]: s for s in suppliers}


def test_samples_present():
    assert len(REAL) >= 6


@pytest.mark.parametrize("pdf", REAL, ids=lambda p: p.stem)
def test_real_report_structure(pdf):
    report_date = gas_pr.date_from_name(pdf.name)
    assert report_date is not None
    sups = gas_pr.parse_pdf(pdf)
    assert [s["name"] for s in sups] == EXPECTED_NAMES
    for s in sups:
        assert len(s["rows"]) == 3, s["name"]
        dates = [r["date"] for r in s["rows"]]
        assert dates == sorted(dates), s["name"]
        for r in s["rows"]:
            d = dt.date.fromisoformat(r["date"])
            assert report_date - dt.timedelta(days=10) <= d <= report_date, (s["name"], r)
            for fuel in ("regular", "premium", "diesel"):
                assert 200 <= r[fuel] <= 700, (s["name"], fuel, r)  # cents per gallon
            assert r["regular"] < r["premium"], (s["name"], r)


def test_known_values_12_dec_2026():
    sups = by_name(gas_pr.parse_pdf(SAMPLES / "PRECIOS DE MAYORISTAS 12 DE diciembre 2026.pdf"))
    last = sups["Total Petroleum"]["rows"][-1]
    assert last == {"date": "2026-12-12", "regular": 335.77, "premium": 400.12,
                    "diesel": 426.62, "diesel_date": "2026-12-12"}
    sunoco = sups["Sunoco / Peerless Oil"]["rows"]
    # Gasoline and diesel dates differ on this row in the PDF.
    assert sunoco[0]["date"] == "2026-12-08" and sunoco[0]["diesel_date"] == "2026-12-09"


@pytest.mark.parametrize("name", ["PRECIOS DE MAYORISTAS 31 DE julio 2026.pdf",
                                  "PRECIOS DE MAYORISTAS 15 DE Septiembre 2026.pdf"])
def test_table_split_in_two_is_glued(name):
    """In these PDFs pdfplumber sees the diesel columns as a separate table."""
    sups = by_name(gas_pr.parse_pdf(SAMPLES / name))
    assert len(sups) == 14
    assert all(r["diesel"] > 0 for s in sups.values() for r in s["rows"])


def test_repeated_date_stays_with_wholesaler():
    """15 Sep 2026: TORAL / SHELL lists September 12 twice. The old parser split it."""
    sups = by_name(gas_pr.parse_pdf(SAMPLES / "PRECIOS DE MAYORISTAS 15 DE Septiembre 2026.pdf"))
    toral = sups["TORAL / SHELL"]["rows"]
    assert [r["date"] for r in toral] == ["2026-09-11", "2026-09-12", "2026-09-12"]
    assert toral[-1]["regular"] == 418.67


def test_wrong_month_typo_is_fixed():
    """15 Jul 2026: Phillips 66 / 76 gasoline dates say June but diesel says July."""
    sups = by_name(gas_pr.parse_pdf(SAMPLES / "PRECIOS DE MAYORISTAS 15 DE julio 2026 (1).pdf"))
    rows = sups["Best Pet. Corp. / Phillips 66"]["rows"]
    assert [r["date"] for r in rows] == ["2026-07-11", "2026-07-14", "2026-07-15"]
    assert all(r.get("date_fixed") for r in rows)


def test_adjacent_wholesalers_not_merged():
    """Alpha's only price is Dec 9, Beta's first is Dec 10. The old parser merged them."""
    sups = gas_pr.parse_pdf(SAMPLES / "synthetic_merge_case.pdf")
    assert [s["name"] for s in sups] == ["Alpha Fuels / BrandA", "Beta Oil", "Gamma Petroleum"]
    assert [len(s["rows"]) for s in sups] == [1, 2, 1]
    assert sups[1]["rows"][-1]["regular"] == 325.55


def test_plain_text_fallback_still_reads_prices():
    """Without table borders the parser falls back to text. It still gets every price row,
    but can't tell where Alpha ends and Beta begins (known limitation)."""
    sups = gas_pr.parse_pdf(SAMPLES / "synthetic_no_grid.pdf")
    assert sum(len(s["rows"]) for s in sups) == 4


def test_parse_tables_attaches_nameless_row_to_previous():
    header = ["MAYORISTA", "Regular", "Premium", "FECHA", "Diesel", "FECHA"]
    rows = [header,
            ["A", "90.00 340.69", "105.00 397.47", "December 9, 2026", "115.00 435.32", "December 9, 2026"],
            [None, "88.00 333.12", "103.00 389.90", "December 10, 2026", "113.00 427.75", "December 10, 2026"]]
    out = gas_pr.parse_tables([rows])
    assert len(out) == 1 and len(out[0]["rows"]) == 2


def test_parse_tables_returns_none_without_daco_header():
    assert gas_pr.parse_tables([[["foo", "bar"], ["1", "2"]]]) is None


@pytest.mark.parametrize("text,expected", [
    ("December 12, 2026", dt.date(2026, 12, 12)),
    ("Dic. 10, 2026", dt.date(2026, 12, 10)),
    ("Ago 3, 2026", dt.date(2026, 8, 3)),
    ("Set. 15, 2026", dt.date(2026, 9, 15)),
    ("Sept. 15, 2026", dt.date(2026, 9, 15)),
    ("diciembre 1, 2026", dt.date(2026, 12, 1)),
    ("12/12/26", dt.date(2026, 12, 12)),
    ("Foo 1, 2026", None),
])
def test_parse_row_date(text, expected):
    assert gas_pr.parse_row_date(text) == expected


@pytest.mark.parametrize("name,expected", [
    ("PRECIOS DE MAYORISTAS 26 DE Agosto 2026.pdf", dt.date(2026, 8, 26)),
    ("PRECIOS DE MAYORISTAS 15 DE julio 2026 (1).pdf", dt.date(2026, 7, 15)),
    ("PRECIOS-DE-MAYORISTAS-16-DE-Enero-2026-1.pdf", dt.date(2026, 1, 16)),
    ("PRECIOS%20DE%20MAYORISTAS%2012%20DE%20diciembre%202026.pdf", dt.date(2026, 12, 12)),
])
def test_date_from_name(name, expected):
    assert gas_pr.date_from_name(name) == expected


def test_per_gallon_cross_check():
    assert gas_pr.per_gallon("92.70", "350.91") == 350.91
    # gallon column typo: fall back to liters * 3.785
    assert round(gas_pr.per_gallon("92.70", "35.91"), 2) == 350.91
