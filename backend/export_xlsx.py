"""The summary tables as a spreadsheet: one layout, used both for the .xlsx file and for the on-screen preview."""
import io
import re

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, Side
from openpyxl.utils import get_column_letter

THIN = Side(style="thin")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
BOLD = Font(name="Arial", bold=True, size=11)
CENTER = Alignment(horizontal="center")


def as_number(value):
    """Keep ID numbers numeric, like the sample table."""
    value = str(value)
    return int(value) if re.fullmatch(r"\d{1,15}", value) else value


def clean(text, limit):
    """Text from the page, safe to print: no control characters, limited length."""
    return "".join(ch if ch.isprintable() else " " for ch in str(text or "")).strip()[:limit]


def approval_text(approval):
    name = clean(approval.get("name"), 80)
    return f"Approved{' by: ' + name if name else ''}     Date: {clean(approval.get('at'), 20)}"


def layout(groups, approval=None):
    """Rows of the sheet. kind is caption, header, data, approval or blank; a data row also carries its total."""
    rows = []
    for index, group in enumerate(groups):
        if index:
            rows.append({"kind": "blank", "cells": []})
        sizes = group["sizes"]
        rows.append({"kind": "caption", "cells": [group["caption"]]})
        rows.append({"kind": "header", "cells": [None, None, *sizes, None]})
        for row in group["rows"]:
            quantities = [row["sizes"].get(str(size)) for size in sizes]
            quantities = [None if q in ("", None) else q for q in quantities]
            rows.append({
                "kind": "data",
                "cells": [as_number(row["contract"]), as_number(row["color"]), *quantities, None],
                "total": sum(q for q in quantities if isinstance(q, (int, float))),
                "sizeCount": len(sizes),
            })
    if approval:
        rows.append({"kind": "blank", "cells": []})
        rows.append({"kind": "approval",
                     "cells": [approval_text(approval)]})
    return rows


def build_workbook(groups, approval=None):
    wb = Workbook()
    ws = wb.active
    ws.title = "PO summary"
    widest = 1
    for r, row in enumerate(layout(groups, approval), start=1):
        cells = row["cells"]
        widest = max(widest, len(cells) + (1 if row["kind"] == "data" else 0))
        for c, value in enumerate(cells, start=1):
            cell = ws.cell(r, c, value)
            if isinstance(value, str) and value[:1] in "=+-@":
                cell.data_type = "s"  # typed text must never run as a formula
            if row["kind"] == "caption":
                cell.font = BOLD
            elif row["kind"] in ("header", "data"):
                cell.border, cell.font, cell.alignment = BOX, BOLD, CENTER
        if row["kind"] == "data":
            # The total sits outside the grid and stays right if a quantity is edited in Excel.
            first, last = get_column_letter(3), get_column_letter(2 + row["sizeCount"])
            ws.cell(r, len(cells) + 1, f"=SUM({first}{r}:{last}{r})").font = BOLD
    ws.column_dimensions["A"].width = ws.column_dimensions["B"].width = 11
    for col in range(3, widest + 1):
        ws.column_dimensions[get_column_letter(col)].width = 7
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
