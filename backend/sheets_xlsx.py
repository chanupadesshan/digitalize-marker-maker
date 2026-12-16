"""The sheet tabs (SHELL, CONTRAST, ...) as an Excel file: one worksheet per sheet.

The page sends what each sheet shows: a title, a subtitle and blocks, each block a heading or a table.
A table is rows of cells, each with its text, column/row span, fill, text color, bold and alignment.
Cells are written as values (numbers stay numbers); the colors and merged headers are kept.

A block can also be a gallery: {"kind": "gallery", "columns": 0, "images": [{"data": base64}, ...]}, the pictures in
rows of 2 or 3 columns (columns 0: 3 when they are narrow, else 2), left to right.

A block can also be an image: {"kind": "image", "caption": text, "data": base64 of a PNG, JPEG or BMP}. It is
pasted at its own size under the tables above it (the original screenshots of the PO, BOM and pattern details).

A sheet with a marker plan sends the plan's data instead, under "marker": it is written in the layout of the
team's manual marker sheet, with formulas (see marker_xlsx.py).
"""
import base64
import binascii
import io
import math
import re

from openpyxl import Workbook
from openpyxl.drawing.image import Image as SheetImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from PIL import Image as PilImage

import marker_xlsx

THIN = Side(style="thin", color="BFBFBF")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
NUMBER = re.compile(r"-?\d+(?:\.\d+)?")
COLOR = re.compile(r"#[0-9a-fA-F]{6}")

MAX_SHEETS, MAX_BLOCKS, MAX_ROWS, MAX_CELLS, MAX_TEXT, MAX_SPAN = 30, 120, 600, 300, 300, 300
MAX_IMAGES, MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, SHOW_WIDTH, GAP = 80, 12 * 1024 * 1024, 40_000_000, 1500, 24


class BadSheets(ValueError):
    """What the page sent is not a set of sheets this module can write."""


def clean(text, limit=MAX_TEXT):
    """Text from the page, safe to write: no control characters, limited length."""
    return "".join(ch if ch.isprintable() else " " for ch in str(text if text is not None else "")).strip()[:limit]


def sheet_title(name, used):
    """An Excel worksheet name: at most 31 characters, none of []:*?/\\, and not used twice."""
    base = re.sub(r"[\[\]:*?/\\]", " ", clean(name, 60)).strip("' ") or "Sheet"
    base = base[:31]
    title, n = base, 2
    while title.lower() in used:
        suffix = f" ({n})"
        title, n = base[:31 - len(suffix)] + suffix, n + 1
    used.add(title.lower())
    return title


def span(value):
    try:
        return max(1, min(MAX_SPAN, int(value)))
    except (TypeError, ValueError):
        return 1


def color(value):
    value = str(value or "")
    return value[1:].upper() if COLOR.fullmatch(value) else None


def picture(block):
    """An image block's picture: (bytes, width, height). Raises BadSheets unless it is a PNG, JPEG or BMP of sane size."""
    try:
        raw = base64.b64decode(str(block.get("data", "")), validate=True)
    except (ValueError, binascii.Error) as error:
        raise BadSheets("A screenshot is not in the expected form.") from error
    if not raw or len(raw) > MAX_IMAGE_BYTES or not (raw[1:4] == b"PNG" or raw[:2] == b"\xff\xd8" or raw[:2] == b"BM"):
        raise BadSheets("A screenshot is not a PNG, JPG or BMP image, or it is too big.")
    try:
        with PilImage.open(io.BytesIO(raw)) as image:
            width, height = image.size
    except Exception as error:
        raise BadSheets("A screenshot could not be read.") from error
    if not 0 < width * height <= MAX_IMAGE_PIXELS:
        raise BadSheets("A screenshot is too big.")
    return raw, width, height


def check(sheets):
    if not isinstance(sheets, list) or not 1 <= len(sheets) <= MAX_SHEETS:
        raise BadSheets(f"Send 1 to {MAX_SHEETS} sheets.")
    images = 0
    for sheet in sheets:
        if not isinstance(sheet, dict) or not isinstance(sheet.get("blocks", []), list) or len(sheet.get("blocks", [])) > MAX_BLOCKS:
            raise BadSheets("A sheet is not in the expected form.")
        if "marker" in sheet:
            try:
                marker_xlsx.check(sheet["marker"])
            except marker_xlsx.BadMarker as error:
                raise BadSheets(str(error)) from error
        for block in sheet.get("blocks", []):
            if isinstance(block, dict) and block.get("kind") == "gallery":
                pics = block.get("images", [])
                if not isinstance(pics, list) or not all(isinstance(p, dict) for p in pics):
                    raise BadSheets("A set of screenshots is not in the expected form.")
                images += len(pics)
                if images > MAX_IMAGES:
                    raise BadSheets(f"At most {MAX_IMAGES} screenshots.")
                for pic in pics:
                    picture(pic)
                continue
            if isinstance(block, dict) and block.get("kind") == "image":
                images += 1
                if images > MAX_IMAGES:
                    raise BadSheets(f"At most {MAX_IMAGES} screenshots.")
                picture(block)
                continue
            rows = block.get("rows", []) if isinstance(block, dict) else None
            if not isinstance(rows, list) or len(rows) > MAX_ROWS:
                raise BadSheets("A table is too big or not in the expected form.")
            for row in rows:
                if not isinstance(row, list) or len(row) > MAX_CELLS or not all(isinstance(c, dict) for c in row):
                    raise BadSheets("A table row is too big or not in the expected form.")


def write_value(cell, text):
    if NUMBER.fullmatch(text):
        number = float(text)
        cell.value = int(number) if number.is_integer() and "." not in text else number
    else:
        cell.value = text or None
        if text[:1] in "=+-@":
            cell.data_type = "s"  # typed text must never run as a formula


def write_sheet(ws, sheet):
    ws.cell(1, 1, clean(sheet.get("title"), 120)).font = Font(name="Arial", bold=True, size=14)
    ws.cell(2, 1, clean(sheet.get("subtitle"), 200)).font = Font(name="Arial", size=10, color="666666")
    widths = {}
    fixed = {}   # columns made as wide as the pictures in them
    r = 4
    for block in sheet.get("blocks", []):
        if block.get("kind") == "heading":
            ws.cell(r, 1, clean(block.get("text"), 120)).font = Font(name="Arial", bold=True, size=12, color="217346")
            r += 1
            continue
        if block.get("kind") == "note":
            ws.cell(r, 1, clean(block.get("text"), 300)).font = Font(name="Arial", italic=True, size=10, color="666666")
            r += 2
            continue
        if block.get("kind") == "gallery":
            pics = []
            for item in block.get("images", []):
                raw, width, height = picture(item)
                scale = min(1, SHOW_WIDTH / width)
                pics.append((raw, round(width * scale), round(height * scale)))
            if not pics:
                continue
            widest = max(w for _, w, _ in pics)
            wanted = span(block.get("columns")) if block.get("columns") else 0
            across = max(1, min(6, wanted)) if wanted else (3 if widest <= 700 else 2)
            across = min(across, len(pics))
            for c in range(across):
                inside = [w for k, (_, w, _) in enumerate(pics) if k % across == c]
                fixed[c + 1] = (max(inside) + GAP) / 7 + 1   # a column is about 7 pixels per character
            for first in range(0, len(pics), across):
                line = pics[first:first + across]
                for c, (raw, w, h) in enumerate(line):
                    image = SheetImage(io.BytesIO(raw))
                    image.width, image.height = w, h
                    ws.add_image(image, f"{get_column_letter(c + 1)}{r}")
                r += math.ceil(max(h for _, _, h in line) / 20) + 2
            continue
        if block.get("kind") == "image":
            raw, width, height = picture(block)
            if clean(block.get("caption"), 200):
                ws.cell(r, 1, clean(block.get("caption"), 200)).font = Font(name="Arial", bold=True, size=10)
                r += 1
            image = SheetImage(io.BytesIO(raw))   # the file itself is stored: PNG and JPEG are not re-encoded
            scale = min(1, SHOW_WIDTH / width)
            image.width, image.height = round(width * scale), round(height * scale)
            ws.add_image(image, f"A{r}")
            r += math.ceil(image.height / 20) + 2   # a default row is 20 pixels high
            continue
        taken = set()   # cells already covered by a merged cell above or to the left
        rows = block.get("rows", [])
        for i, row in enumerate(rows):
            c = 1
            for spec in row:
                while (r + i, c) in taken:
                    c += 1
                cs, rs = span(spec.get("cs")), span(spec.get("rs"))
                cell = ws.cell(r + i, c)
                text = clean(spec.get("v"))
                write_value(cell, text)
                fill, ink = color(spec.get("bg")), color(spec.get("fg"))
                cell.font = Font(name="Arial", size=10, bold=bool(spec.get("b")), color=ink or "000000")
                if fill:
                    cell.fill = PatternFill("solid", start_color=fill, end_color=fill)
                cell.alignment = Alignment(horizontal={"l": "left", "r": "right"}.get(spec.get("a"), "center"),
                                           vertical="center", wrap_text=bool(spec.get("h")))
                for dr in range(rs):
                    for dc in range(cs):
                        taken.add((r + i + dr, c + dc))
                        edge = ws.cell(r + i + dr, c + dc)
                        edge.border = BOX
                        if fill and (dr or dc):
                            edge.fill = PatternFill("solid", start_color=fill, end_color=fill)
                if cs > 1 or rs > 1:
                    ws.merge_cells(start_row=r + i, start_column=c, end_row=r + i + rs - 1, end_column=c + cs - 1)
                elif not spec.get("h"):
                    widths[c] = max(widths.get(c, 0), len(text))
                c += cs
        r += len(rows) + 2
    for c in range(1, max(widths, default=1) + 1):
        ws.column_dimensions[get_column_letter(c)].width = max(8, min(30, widths.get(c, 0) + 3))
    for c, width in fixed.items():
        ws.column_dimensions[get_column_letter(c)].width = width
    ws.sheet_view.showGridLines = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


def build_sheets(sheets):
    """The .xlsx file, as bytes."""
    check(sheets)
    wb = Workbook()
    wb.remove(wb.active)
    used = set()
    results = {}
    for number, sheet in enumerate(sheets, start=1):
        ws = wb.create_sheet(sheet_title(sheet.get("title"), used))
        if "marker" in sheet:
            results[number] = marker_xlsx.write_marker(ws, sheet["marker"])
        else:
            write_sheet(ws, sheet)
    out = io.BytesIO()
    wb.save(out)
    return marker_xlsx.add_results(out.getvalue(), results) if results else out.getvalue()
