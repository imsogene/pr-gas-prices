"""Build the small made-up DACO-style PDFs used by the tests.

Only needed if you want to regenerate them (pip install reportlab).
The generated PDFs are already in tests/samples/.

synthetic_merge_case.pdf: wholesaler A's only price is from Dec 9 and wholesaler B's
first price is from Dec 10. The old text parser started a new wholesaler only when
the date went backwards, so it merged A and B into one.
synthetic_no_grid.pdf: the same data printed without table borders, to exercise the
plain-text fallback.
"""
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter, landscape
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph
from reportlab.lib.styles import getSampleStyleSheet

OUT = Path(__file__).resolve().parent / "samples"

HEADER = ["MAYORISTA", "Gasolina Regular\n(¢/litro) (¢/galón)", "Gasolina Premium\n(¢/litro) (¢/galón)",
          "FECHA\n(dd/mm/aa)", "Diesel\n(¢/litro) (¢/galón)", "FECHA\n(dd/mm/aa)"]
ROWS = [
    ["Alpha Fuels*\nBrandA", "90.00 340.69", "105.00 397.47", "December 9, 2026",
     "115.00 435.32", "December 9, 2026"],
    ["Beta Oil**", "88.00 333.12\n86.00 325.55", "103.00 389.90\n101.00 382.33",
     "December 10, 2026\nDecember 12, 2026", "113.00 427.75\n111.00 420.18",
     "December 10, 2026\nDecember 12, 2026"],
    ["Gamma Petroleum", "91.00 344.47", "106.00 401.25", "December 11, 2026",
     "116.00 439.11", "December 11, 2026"],
]


def build(path, grid):
    doc = SimpleDocTemplate(str(path), pagesize=landscape(letter))
    title = Paragraph("PRECIOS PREVALECIENTES DE MAYORISTAS DE GASOLINA<br/>12 de DICIEMBRE de 2026",
                      getSampleStyleSheet()["Title"])
    t = Table([HEADER] + ROWS)
    style = [("FONTSIZE", (0, 0), (-1, -1), 9), ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]
    if grid:
        style.append(("GRID", (0, 0), (-1, -1), 0.5, colors.black))
    t.setStyle(TableStyle(style))
    doc.build([title, t])


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    build(OUT / "synthetic_merge_case.pdf", grid=True)
    build(OUT / "synthetic_no_grid.pdf", grid=False)
    print("written to", OUT)
