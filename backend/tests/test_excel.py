"""The Excel downloads. The marker sheet is checked against knowledge/marker-sheet-excel.md and marker-plan.md."""
import io
import unittest

from openpyxl import load_workbook

import support  # noqa: F401  (puts the backend folder on the path)
from export_xlsx import build_workbook
from sheets_xlsx import BadSheets, build_sheets

# Two fabric-colors and five sizes. Marker 1 is used for both colors, marker 2 for the second one only.
MARKER_PLAN = {
    "stno": "1541",
    "sizes": ["48", "50", "52", "54", "56"],
    "sizeNames": ["C48", "C50", "C52", "C54", "C56"],
    "fabrics": [{"key": "53", "name": "1812-5300", "type": "SH", "contracts": "355346", "order": [140, 190, 100, 190, 110]},
                {"key": "33", "name": "1811-3300", "type": "SH", "contracts": "355347", "order": [440, 940, 1090, 760, 500]}],
    "markers": [{"name": "355346-1", "width": "150", "length": "397", "ratio": ["2", "2", "1", "2", "1"], "plies": ["70", "220"]},
                {"name": "355346-2", "width": "150", "length": "200.5", "ratio": ["", "1", "1", "1", "1"], "plies": ["", "280"]}],
    "pos": [{"contract": "355346", "color": "5300", "qty": [140, 190, 100, 190, 110]}],
    "custom": [], "hidden_columns": [], "fills": {},
}
# With 5 sizes and 2 fabric-colors the columns are: sizes F:J, PCS K, TOTL PLIS L and M, then CUT QTY, MAKER and
# USED in N:P and Q:S. Fabric-colors are rows 5:8, markers 12:41, totals 42, left to cut 43:46.


def open_book(data, results=False):
    return load_workbook(io.BytesIO(data), data_only=results)


class MarkerSheet(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = build_sheets([{"title": "SHELL", "blocks": [], "marker": MARKER_PLAN}])
        cls.formulas = open_book(data)["SHELL"]
        cls.results = open_book(data, results=True)["SHELL"]

    def cell(self, ref, formula, result):
        """The formula Excel works with, and the result saved with it for a file opened without calculating."""
        self.assertEqual(self.formulas[ref].value, formula, ref)
        self.assertAlmostEqual(self.results[ref].value, result, places=6, msg=ref)

    def test_one_marker_row(self):
        self.cell("D12", '=IF(C12="","",C12+1)', 398)            # layer length = marker length + 1
        self.cell("K12", "=SUM(F12:J12)", 8)                     # PCS
        self.cell("N12", "=K12*L12", 8 * 70)                     # CUT QTY = PCS x TOTL PLIS
        self.cell("O12", "=L12*C12/100", 70 * 397 / 100)         # MAKER = TOTL PLIS x marker length / 100
        self.cell("P12", '=IF(D12="",0,L12*D12/100)', 70 * 398 / 100)
        self.cell("Q12", "=K12*M12", 8 * 220)
        self.cell("Q13", "=K13*M13", 4 * 280)

    def test_totals(self):
        self.cell("N42", "=SUM(N12:N41)", 8 * 70)
        self.cell("Q42", "=SUM(Q12:Q41)", 8 * 220 + 4 * 280)
        self.cell("R42", "=SUM(R12:R41)", (220 * 397 + 280 * 200.5) / 100)

    def test_left_to_cut(self):
        for column, first, second in (("F", 0, 0), ("G", 50, 220), ("H", 30, 590), ("I", 50, 40), ("J", 40, 0)):
            with self.subTest(column):
                self.cell(f"{column}43", f"={column}5-SUMPRODUCT({column}$12:{column}$41,$L$12:$L$41)", first)
                self.cell(f"{column}44", f"={column}6-SUMPRODUCT({column}$12:{column}$41,$M$12:$M$41)", second)
        self.cell("K43", "=SUM(F43:J43)", 170)

    def test_typed_text_never_becomes_a_formula(self):
        plan = {**MARKER_PLAN, "markers": [{"name": '=HYPERLINK("x")', "ratio": [], "plies": []}],
                "pos": [{"contract": "=1+1", "color": "@x", "qty": []}]}
        ws = open_book(build_sheets([{"title": "SHELL", "blocks": [], "marker": plan}]))["SHELL"]
        typed = {c.value: c.data_type for row in ws.iter_rows() for c in row if c.value in ('=HYPERLINK("x")', "=1+1", "@x")}
        self.assertEqual(typed, {'=HYPERLINK("x")': "s", "=1+1": "s", "@x": "s"})


class TableSheets(unittest.TestCase):
    def test_numbers_text_and_merged_cells(self):
        rows = [[{"v": "Sizes", "cs": 2}], [{"v": "48"}, {"v": "0.55"}], [{"v": "=2+3"}, {"v": "Shell"}]]
        ws = open_book(build_sheets([{"title": "CON/1", "blocks": [{"kind": "table", "rows": rows}]}])).active
        self.assertEqual(ws.title, "CON 1")
        self.assertEqual([str(r) for r in ws.merged_cells.ranges], ["A4:B4"])
        self.assertEqual((ws["A5"].value, ws["B5"].value, ws["B6"].value), (48, 0.55, "Shell"))
        self.assertEqual((ws["A6"].value, ws["A6"].data_type), ("=2+3", "s"))

    def test_what_is_not_a_set_of_sheets_is_refused(self):
        for sheets in (None, [], "text", [{"blocks": [{"rows": "x"}]}], [{"marker": []}],
                       [{"blocks": [{"kind": "image", "data": "not a picture"}]}]):
            with self.subTest(sheets=sheets), self.assertRaises(BadSheets):
                build_sheets(sheets)


class POSummary(unittest.TestCase):
    def test_quantities_and_total(self):
        groups = [{"caption": "Model 1541", "sizes": [48, 50, 52],
                   "rows": [{"contract": "355800", "color": "=1+1", "sizes": {"48": 10, "52": 5}}]}]
        ws = open_book(build_workbook(groups, {"name": "Nimal", "at": "2026-12-23"})).active
        self.assertEqual([c.value for c in ws[3]], [355800, "=1+1", 10, None, 5, None, "=SUM(C3:E3)"][:ws.max_column])
        self.assertEqual(ws["B3"].data_type, "s")
        self.assertIn("Approved by: Nimal", ws["A5"].value)


if __name__ == "__main__":
    unittest.main()
