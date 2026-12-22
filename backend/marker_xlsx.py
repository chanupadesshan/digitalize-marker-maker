"""A marker sheet (SHELL, CON or INTER) in the layout of the team's manual Excel sheet (see knowledge/marker-sheet-excel.md).

The page sends only data (sizes, fabric-colors, marker rows, POs). The layout, the colors and the formulas are
made here, so the file calculates in Excel like the manual one. Text from the page is never used as a formula.

Every formula is saved with its result (see add_results). Excel does not calculate a downloaded file until the
user clicks Enable Editing, and some viewers never calculate: without saved results those cells look empty.
"""
import datetime
import io
import re
import zipfile
from xml.sax.saxutils import escape

from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as letter

NUMBER = re.compile(r"-?\d+(?:[.,]\d+)?")
COLOR = re.compile(r"#[0-9a-fA-F]{6}")

FABRIC_SLOTS, MARKER_SLOTS = 4, 30     # the manual sheet: 4 fabric-colors, rows 12:41
SHOWN_SIZES, SHOWN_MARKERS = 12, 12                    # the rest of the slots are hidden, as in the manual sheet
MAX_SIZES, MAX_FABRICS, MAX_MARKERS, MAX_POS, MAX_CUSTOM = 80, 12, 200, 400, 20

# The colors of the manual sheet, one per fabric-color.
ORDER_FILL = ["DAEEF3", "E4DFEC", "FCD5B4", "92CDDC"]      # rows 5:8
HEAD_FILL = ["DCE6F1", "E4DFEC", "FCD5B4", "92CDDC"]       # rows 9:11
PLIES_FILL = ["DAEEF3", "DDD9C4", "FCD5B4", "B8CCE4"]      # TOTL PLIS
BLOCK_FILL = ["D8E4BC", "DCE6F1", "B1A0C7", "FDE9D9"]      # CUT QTY / MAKER / USED
LEFT_FILL = ["DAEEF3", "DDD9C4", "FCD5B4", "B8CCE4"]       # left to cut
SUM_FILL = ["FFFF00", "C4D79B", "B8CCE4", "DCE6F1"]        # summary rows
SIZE_FILL = ["92D050"] * 19 + ["B1A0C7"] * 6 + ["FABF8F"] * 8 + ["FCD5B4"] * 2 + ["8DB4E2"]
LAYER, GRAY, GRAY2 = "FABF8F", "BFBFBF", "C0C0C0"
SEPARATOR = "FABF8F"

THIN = Side(style="thin", color="000000")


class BadMarker(ValueError):
    """What the page sent is not a marker plan this module can write."""


def check(data):
    if not isinstance(data, dict):
        raise BadMarker("The marker plan is not in the expected form.")
    limits = {"sizes": MAX_SIZES, "fabrics": MAX_FABRICS, "markers": MAX_MARKERS, "pos": MAX_POS,
              "custom": MAX_CUSTOM, "hidden_columns": 400}
    for key, most in limits.items():
        value = data.get(key, [])
        if not isinstance(value, list) or len(value) > most:
            raise BadMarker("The marker plan is too big or not in the expected form.")
    for key in ("fabrics", "markers", "pos", "custom"):
        if not all(isinstance(item, dict) for item in data.get(key, [])):
            raise BadMarker("The marker plan is not in the expected form.")
    if not isinstance(data.get("fills", {}), dict) or len(data.get("fills", {})) > 20000:
        raise BadMarker("The marker plan is not in the expected form.")


def clean(text, limit=300):
    return "".join(ch if ch.isprintable() else " " for ch in str("" if text is None else text)).strip()[:limit]


def items(value):
    return value if isinstance(value, list) else []


def number(value):
    """A typed value as a number, 0 when it is not one."""
    text = clean(value)
    return float(text.replace(",", ".")) if NUMBER.fullmatch(text) else 0


def shown(value):
    """A result as it is saved: whole numbers without '.0', text as it is."""
    if isinstance(value, str):
        return value
    value = round(float(value), 10)
    return int(value) if value.is_integer() else value


FORMULA_CELL = re.compile(r'<c r="([A-Z]+[0-9]+)"([^>]*)><f>([^<]*)</f><v\s*/?>(?:</v>)?</c>')


def add_results(xlsx, results):
    """Puts the result of each formula into the saved file. results: {sheet number from 1: {'A1': value}}."""
    def filled(cells):
        def one(match):
            ref, attrs, formula = match.groups()
            if ref not in cells:
                return match.group(0)
            value = cells[ref]
            if isinstance(value, str):
                return f'<c r="{ref}"{attrs} t="str"><f>{formula}</f><v>{escape(value)}</v></c>'
            return f'<c r="{ref}"{attrs}><f>{formula}</f><v>{value}</v></c>'
        return one

    names = {f"xl/worksheets/sheet{n}.xml": cells for n, cells in results.items()}
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(xlsx)) as source, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for name in source.namelist():
            data = source.read(name)
            if name in names:
                data = FORMULA_CELL.sub(filled(names[name]), data.decode("utf-8")).encode("utf-8")
            target.writestr(name, data)
    return out.getvalue()


def put(cell, value):
    """A typed value: numbers as numbers ('397,1' too), anything else as text that can never run as a formula."""
    text = clean(value)
    if NUMBER.fullmatch(text):
        number = float(text.replace(",", "."))
        cell.value = int(number) if number.is_integer() and "." not in text and "," not in text else number
    elif text:
        cell.value = text
        cell.data_type = "s"


def empty(mark):
    """Whether nothing is typed in a marker row."""
    extra = mark.get("extra") if isinstance(mark.get("extra"), dict) else {}
    values = [mark.get(k) for k in ("name", "width", "length", "layer", "eff")]
    return not any(clean(v) for v in values + items(mark.get("ratio")) + items(mark.get("plies")) + list(extra.values()))


def separated(markers):
    """The marker rows as they are written. Returns (slots, bands): slots holds the marker number of each row
    (None for an added separator row), bands the positions that are separators.

    A separator goes where the next fabric-color's markers start, only when every marker is for one fabric-color.
    An empty row already there is used as the separator."""
    colors = [[i for i, q in enumerate(items(m.get("plies"))) if number(q) > 0] for m in markers]
    if any(len(c) > 1 for c in colors):
        return list(range(len(markers))), set()
    slots, bands, last = [], set(), None
    for n, (mark, color) in enumerate(zip(markers, colors)):
        if color and not mark.get("hidden"):
            if last is not None and color[0] != last:
                if not (slots and slots[-1] is not None and empty(markers[slots[-1]])):
                    slots.append(None)
                bands.add(len(slots) - 1)
            last = color[0]
        slots.append(n)
    return slots, bands


def write_marker(ws, data):
    """Writes the sheet. Returns the result of every formula, for add_results."""
    check(data)
    results = {}

    def calc(cell, formula, value):
        cell.value = formula
        results[cell.coordinate] = shown(value)

    def typed(value):
        """What put() would hold: a number, or the text."""
        text = clean(value)
        return number(text) if NUMBER.fullmatch(text) else text

    sizes = [clean(s, 10) for s in data.get("sizes", [])]
    named = [clean(s, 10) for s in items(data.get("sizeNames"))]   # with the letter: C48, D88
    named = named if len(named) == len(sizes) else sizes
    fabrics, markers, pos = data.get("fabrics", []), data.get("markers", []), data.get("pos", [])
    custom = data.get("custom", [])

    # ---- positions (columns and rows), the manual sheet's when nothing is bigger than it ----
    n_sizes = max(1, len(sizes))                              # columns: only for the sizes the sheet cuts, none empty
    n_fab = max(FABRIC_SLOTS, len(fabrics))                   # rows kept for fabric-colors: the same as the manual sheet
    n_col = max(1, len(fabrics))                              # columns: only for the fabric-colors there are, none empty
    slots, bands = separated(markers)
    n_marks = max(MARKER_SLOTS, len(slots))
    first = 6                                                 # F
    last = first + n_sizes - 1                                # AO
    pcs = last + 1                                            # AP
    plies = [pcs + 1 + i for i in range(n_col)]               # AQ:AT with 4 fabric-colors
    block = [pcs + 1 + n_col + 3 * i for i in range(n_col)]   # AU, AX, BA, BD with 4
    end = block[-1] + 2                                       # BF with 4
    summary_end = pcs + 9                                     # the summary rows are this wide, however few the columns
    own = {clean(c.get("id"), 10): end + 1 + i for i, c in enumerate(custom)}
    fab_row = [5 + i for i in range(n_fab)]                   # 5:8
    head = 5 + n_fab                                          # 9
    top = head + 3                                            # 12
    bottom = top + n_marks - 1                                # 41
    total = bottom + 1                                        # 42
    left_row = [total + 1 + i for i in range(n_fab)]          # 43:46
    sum_row = [total + 1 + n_fab + i for i in range(n_fab)]   # 47:50
    po_head = sum_row[-1] + 4                                 # 54
    po_last = po_head + max(len(pos), 1)
    F, L, P = letter(first), letter(last), letter(pcs)

    def style(row, col, fill=None, bold=True, size=11, edges="lrtb", align="center", fmt=None):
        cell = ws.cell(row, col)
        cell.font = Font(name="Arial", size=size, bold=bold)
        cell.alignment = Alignment(horizontal=align, vertical="center")
        cell.border = Border(left=THIN if "l" in edges else None, right=THIN if "r" in edges else None,
                             top=THIN if "t" in edges else None, bottom=THIN if "b" in edges else None)
        if fill:
            cell.fill = PatternFill("solid", start_color=fill, end_color=fill)
        if fmt:
            cell.number_format = fmt
        return cell

    def pick(colors, i):
        return colors[i % len(colors)]

    # ---- rows 2:4, the header ----
    for row, label in ((2, "ST:NO"), (3, "CL"), (4, "DATE")):
        style(row, 1, edges="", align="left").value = label
        style(row, 2, edges="")
    put(ws.cell(2, 2), data.get("stno"))
    ws.cell(4, 2).value, ws.cell(4, 2).number_format = datetime.date.today(), "mm-dd-yy"
    style(head - 2, 1, edges="", align="left").value = "BUYER"
    style(3, 4).value, style(3, 5).value = "PO#", "COLO"
    style(4, 4), style(4, 5)
    for i in range(n_sizes):
        cell = style(4, first + i)
        if i < len(sizes):
            put(cell, named[i])
    for i in range(n_col):
        style(4, plies[i], size=9).value = "ORD/QTY"

    # ---- rows 5:8, the order of each fabric-color ----
    for i, row in enumerate(fab_row):
        fabric = fabrics[i] if i < len(fabrics) else {}
        for col in (1, 2, 3):
            style(row, col, align="right")
        put(style(row, 4, align="right"), fabric.get("contracts"))
        put(style(row, 5), fabric.get("name"))
        order = items(fabric.get("order"))
        for k in range(n_sizes):
            cell = style(row, first + k, fmt="0")
            if k < len(order) and fabric:
                put(cell, order[k])
        style(row, pcs, fill=pick(ORDER_FILL, i), edges="")
        if i < n_col:
            calc(style(row, plies[i], fill=pick(ORDER_FILL, i), fmt="0"), f"=SUM({F}{row}:{L}{row})",
                 sum(number(q) for q in order[:n_sizes]) if fabric else 0)

    # ---- rows 9:11, the marker table headers ----
    for col in range(1, end + 1):
        for k, row in enumerate((head, head + 1, head + 2)):
            style(row, col, edges=("lrt", "lr", "lrb")[k], size=10 if col < 4 or col > plies[-1] else 11)
    for i in range(n_sizes):
        ws.cell(head + 1, first + i).border = Border()
    ws.cell(head, first).value = "MARKER RATIO BREAKDOWN"
    ws.cell(head, first).font = Font(name="Arial", size=12, bold=True)
    ws.merge_cells(start_row=head, start_column=first, end_row=head, end_column=last)
    ws.cell(head, pcs).value = "PCS"
    ws.cell(head, pcs).font = Font(name="Arial", size=12, bold=True)
    for col, (upper, lower) in enumerate((("MARKER", "NAME"), ("MARKER", "WIDTH"), ("MARKER", "LENGTH"),
                                           ("LAYER", "LENGTH"), ("MARKER", "EFF")), start=1):
        ws.cell(head + 1, col).value, ws.cell(head + 2, col).value = upper, lower
    for i in range(n_sizes):
        cell = style(head + 2, first + i, fill=pick(SIZE_FILL, i))
        if i < len(sizes):
            calc(cell, f"={letter(first + i)}4", typed(named[i]))
    for i in range(n_col):
        col = plies[i]
        for row in (head, head + 1, head + 2):
            style(row, col, fill=pick(HEAD_FILL, i))
        name = clean(fabrics[i].get("name")) if i < len(fabrics) else ""
        calc(ws.cell(head, col), f'=E{fab_row[i]}&""', name)
        ws.cell(head, col).font = Font(name="Arial", size=10, bold=True)
        ws.cell(head + 1, col).value, ws.cell(head + 2, col).value = "TOTL", "PLIS"
        for k, (upper, lower) in enumerate((("CUT", "QTY"), ("MAKER", "FABRIC"), ("USED", "FABRIC"))):
            for row, edges in ((head, "t"), (head + 1, "lrt"), (head + 2, "lrb")):
                style(row, block[i] + k, fill=pick(HEAD_FILL, i), size=10, edges=edges)
            ws.cell(head + 1, block[i] + k).value, ws.cell(head + 2, block[i] + k).value = upper, lower
        calc(ws.cell(head, block[i] + 1), f"={letter(col)}{head}", name)
    for c, col in zip(custom, own.values()):
        ws.cell(head + 1, col).font = Font(name="Arial", size=10, bold=True)
        put(ws.cell(head + 1, col), c.get("title"))
        for row, edges in ((head, "lrt"), (head + 1, "lr"), (head + 2, "lrb")):
            style(row, col, edges=edges, size=10)

    # ---- marker rows ----
    sums_ratio = [[0.0] * n_fab for _ in range(n_sizes)]      # ratio x TOTL PLIS of all rows, per size and fabric
    tot = [[0.0, 0.0, 0.0] for _ in range(n_fab)]             # CUT QTY, MAKER, USED of all rows, per fabric
    for n in range(n_marks):
        row = top + n
        index = slots[n] if n < len(slots) else None
        mark = {} if index is None else markers[index]
        put(style(row, 1), mark.get("name"))
        put(style(row, 2), mark.get("width"))
        put(style(row, 3, fmt="0.00"), mark.get("length"))
        layer = style(row, 4, fill=LAYER, fmt="0.00")
        length = number(mark.get("length"))
        if clean(mark.get("layer")):
            put(layer, mark.get("layer"))
            used_length = number(mark.get("layer"))
        else:
            has = bool(clean(mark.get("length")))
            used_length = length + 1 if has else 0
            calc(layer, f'=IF(C{row}="","",C{row}+1)', used_length if has else "")     # layer length = marker length + 1
        put(style(row, 5), mark.get("eff"))
        ratio, mine = items(mark.get("ratio")), items(mark.get("plies"))
        for i in range(n_sizes):
            cell = style(row, first + i, bold=False)
            if i < len(ratio):
                put(cell, ratio[i])
        count = sum(number(q) for q in ratio[:n_sizes])
        calc(style(row, pcs, fill=LAYER), f"=SUM({F}{row}:{L}{row})", count)
        for i in range(n_col):
            q = letter(plies[i])
            cell = style(row, plies[i], fill=pick(PLIES_FILL, i))
            if i < len(mine):
                put(cell, mine[i])
            fill = pick(BLOCK_FILL, i)
            layers = number(mine[i]) if i < len(mine) else 0
            values = (count * layers, layers * length / 100, layers * used_length / 100)
            calc(style(row, block[i], fill=fill, bold=False), f"={P}{row}*{q}{row}", values[0])
            calc(style(row, block[i] + 1, fill=fill, bold=False), f"={q}{row}*C{row}/100", values[1])
            calc(style(row, block[i] + 2, fill=fill, bold=False), f'=IF(D{row}="",0,{q}{row}*D{row}/100)', values[2])
            tot[i] = [a + b for a, b in zip(tot[i], values)]
            for k in range(min(len(ratio), n_sizes)):
                sums_ratio[k][i] += number(ratio[k]) * layers
        extra = mark.get("extra") if isinstance(mark.get("extra"), dict) else {}
        for key, col in own.items():
            put(style(row, col, bold=False), extra.get(key))
        if n in bands:
            for col in [*range(1, end + 1), *own.values()]:
                ws.cell(row, col).fill = PatternFill("solid", start_color=SEPARATOR, end_color=SEPARATOR)

    # ---- totals ----
    for col in range(1, end + 1):
        style(total, col, fill=GRAY if col <= 3 else GRAY2, bold=False)
    calc(ws.cell(total, pcs), f"=SUM({F}{total}:{L}{total})", 0)
    for i in range(n_col):
        if i == 3:
            style(total, plies[i], fill="92CDDC", bold=False)
        for k in range(3):
            c = letter(block[i] + k)
            calc(style(total, block[i] + k, fill=pick(BLOCK_FILL, i), bold=False), f"=SUM({c}{top}:{c}{bottom})", tot[i][k])

    # ---- left to cut ----
    for i, row in enumerate(left_row[:n_col]):
        fill, q = pick(LEFT_FILL, i), letter(plies[i])
        fabric = fabrics[i] if i < len(fabrics) else {}
        order, rest = items(fabric.get("order")), 0
        calc(style(row, 5, fill=fill, edges=""), f'=E{fab_row[i]}&""', clean(fabric.get("name")))
        for k in range(n_sizes):
            c = letter(first + k)
            cell = style(row, first + k, fill=fill, edges="", fmt="0")
            if k < len(sizes):
                left = (number(order[k]) if k < len(order) else 0) - sums_ratio[k][i]
                rest += left
                calc(cell, f"={c}{fab_row[i]}-SUMPRODUCT({c}${top}:{c}${bottom},${q}${top}:${q}${bottom})", left)
        calc(style(row, pcs, fill=fill, edges="", fmt="0"), f"=SUM({F}{row}:{L}{row})", rest)

    # ---- summary ----
    for i, row in enumerate(sum_row[:n_col]):
        fill = pick(SUM_FILL, i)
        for col in range(2, max(end, summary_end) + 1):
            style(row, col, fill=fill, edges="")
        cut, maker, used = (letter(block[i] + k) for k in range(3))
        fabric = fabrics[i] if i < len(fabrics) else {}
        calc(ws.cell(row, pcs), f'=D{fab_row[i]}&""', clean(fabric.get("contracts")))
        ws.cell(row, pcs + 1).value = clean(fabric.get("type"), 8) or "SH"
        calc(ws.cell(row, pcs + 2), f'=E{fab_row[i]}&""', clean(fabric.get("name")))
        calc(ws.cell(row, pcs + 4), f"={cut}{total}", tot[i][0])
        pieces = letter(pcs + 4)
        for col, formula, value in (
                (pcs + 5, f"={maker}{total}", tot[i][1]), (pcs + 6, f"={used}{total}", tot[i][2]),
                (pcs + 8, f'=IFERROR({letter(pcs + 5)}{row}/{pieces}{row},"")', tot[i][1] / tot[i][0] if tot[i][0] else ""),
                (pcs + 9, f'=IFERROR({letter(pcs + 6)}{row}/{pieces}{row},"")', tot[i][2] / tot[i][0] if tot[i][0] else "")):
            calc(ws.cell(row, col), formula, value)
            ws.cell(row, col).number_format = "0.00"

    # ---- the PO table ----
    style(po_head, 4), style(po_head, 5)
    for k in range(n_sizes):
        cell = style(po_head, first + k)
        if k < len(sizes):
            calc(cell, f"={letter(first + k)}4", typed(named[k]))
    for n in range(max(len(pos), 1)):
        row, po = po_head + 1 + n, pos[n] if n < len(pos) else {}
        put(style(row, 4), po.get("contract"))
        put(style(row, 5), po.get("color"))
        qty = items(po.get("qty"))
        for k in range(n_sizes):
            cell = style(row, first + k, fmt="0")
            if k < len(qty):
                put(cell, qty[k])
        calc(style(row, pcs, edges="", align="right", fmt="0"), f"=SUM({F}{row}:{L}{row})",
             sum(number(q) for q in qty[:n_sizes]))
    sums = po_last + 1
    style(sums, 4), style(sums, 5)
    for k in range(n_sizes):
        c = letter(first + k)
        cell = style(sums, first + k, fmt="0")
        if k < len(sizes):
            calc(cell, f"=SUM({c}{po_head + 1}:{c}{po_last})",
                 sum(number(items(po.get("qty"))[k]) for po in pos if k < len(items(po.get("qty")))))
    calc(style(sums, pcs, fmt="0"), f"=SUM({P}{po_head + 1}:{P}{po_last})",
         sum(number(q) for po in pos for q in items(po.get("qty"))[:n_sizes]))

    # ---- widths, hidden rows and columns ----
    widths = {1: 12.9, 2: 11.3, 3: 12.1, 4: 9.4, 5: 10.7, pcs: 8.7}
    for i, width in enumerate([5.1, 5.7, 6.1, 5.9, 5.9, 6.4, 5.9, 4.7, 7.3]):
        widths[first + i] = width
    for i in range(9, n_sizes):
        widths[first + i] = 4.7
    for i in range(n_col):
        widths[plies[i]] = [9.4, 10.1, 9.3, 9.3][i % 4]
        for k, width in enumerate([9.3 if i == 0 else 6.7, 8.7 if i == 0 else 8.0, 6.7]):
            widths[block[i] + k] = width
    for col in own.values():
        widths[col] = 12
    for col, width in widths.items():
        ws.column_dimensions[letter(col)].width = width
    for i in range(max(SHOWN_SIZES, len(sizes)), n_sizes):
        ws.column_dimensions[letter(first + i)].hidden = True
    for n in range(max(SHOWN_MARKERS, len(slots)), n_marks):
        ws.row_dimensions[top + n].hidden = True
    for i in range(len(fabrics), n_fab):
        ws.row_dimensions[left_row[i]].hidden = True
        ws.row_dimensions[sum_row[i]].hidden = True

    # Columns and rows the user hid on the page.
    where = {"name": 1, "width": 2, "length": 3, "layer": 4, "eff": 5, "pcs": pcs, **own}
    where.update({f"s{size}": first + i for i, size in enumerate(sizes)})
    for i, fabric in enumerate(fabrics):
        d = clean(fabric.get("key"), 30)
        where.update({f"pl:{d}": plies[i], f"cq:{d}": block[i], f"mf:{d}": block[i] + 1, f"uf:{d}": block[i] + 2})
    for key in data.get("hidden_columns", []):
        if str(key) in where and not (str(key) in own and where[str(key)] <= summary_end):   # never hide the summary
            ws.column_dimensions[letter(where[str(key)])].hidden = True
    row_of = {index: top + n for n, index in enumerate(slots) if index is not None}   # separators move rows down
    for n, mark in enumerate(markers):
        if mark.get("hidden"):
            ws.row_dimensions[row_of[n]].hidden = True

    # Fill colors the user gave cells: 'row|column', row = marker number, 'tot' or 'bal:<fabric>'.
    keys = {clean(f.get("key"), 30): i for i, f in enumerate(fabrics)}
    for key, value in data.get("fills", {}).items():
        part, _, column = str(key).partition("|")
        value = str(value)
        if column not in where or not COLOR.fullmatch(value):
            continue
        if part == "tot":
            row = total
        elif part.startswith("bal:") and part[4:] in keys:
            row = left_row[keys[part[4:]]]
        elif part.isdigit() and int(part) in row_of:
            row = row_of[int(part)]
        else:
            continue
        ws.cell(row, where[column]).fill = PatternFill("solid", start_color=value[1:], end_color=value[1:])

    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = 5                                   # legal, as the manual sheet
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins.left = ws.page_margins.right = 0
    ws.page_margins.top = ws.page_margins.bottom = 0.25
    print_to = max([end, summary_end, *own.values()])
    ws.print_area = f"A1:{letter(print_to)}{sums}"
    return results
