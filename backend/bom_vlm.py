"""Reads a bill of materials (BOM) screenshot with the vision model on OpenRouter.
Only text is read. Colors are not extracted: the original screenshot stays the place to see them.

The time goes into writing the answer, so to be fast: the model answers in a short form (lists on one
line instead of named fields), and the table is read in two halves at the same time: the left columns
(Dev No to Qty) and the color columns. Small screenshots are enlarged first, so the digits are read right."""
from concurrent.futures import ThreadPoolExecutor

import spend
from openrouter_vlm import call_fast, parse_reply
from pattern_vlm import enlarged

BOM_PROMPT = """This is a screenshot of a bill of materials (BOM) table from an apparel company: fabrics and trims
in rows, and one column for each garment color. Each garment color has a plain colored swatch column (no text)
next to its text column: ignore the swatch columns. Copy the text exactly as printed.
Reply with JSON only, in this short form:
{"colors": [["8933", "Navy/HV yellow"]],
 "sections": [["Wovens", [
   ["R1811\\nR1811", "65% Polyester, 35% Cotton", "65% Polyester, 35% Cotton,", "Shell 1_Fabric 1_Care\\nMain fabric", "0.55 m",
    [["3300", "HV yellow"]]]]]]}
- colors: one [number, name] per color column header, left to right.
- sections: one [heading, rows] per bold heading (such as Wovens or Knits).
- each row: [dev no, description, composition, placement, qty, cells].
  dev no: the first column, with \\n between its lines. placement: the whole Placement cell, with \\n between its
  lines. qty: the quantity with its unit.
- cells: one [number, text under the number] per color column, in the same order as colors. Keep notes such as
  "(contrast 15797)" in the text. Copy every digit exactly; check numbers such as 5500 and 5000 carefully.
Use "" for anything that is empty. Do not guess or add rows.
Write the JSON on one line, with no spaces or line breaks between the items."""

# The two halves, read at the same time. Used together when they agree on the number of rows.
LEFT_PROMPT = """This is a screenshot of a bill of materials (BOM) table from an apparel company. Read only the left part
of each row: Dev No, Description, Composition, Placement, Qty. Ignore the color columns on the right. Copy the text
exactly. Reply with JSON only, on one line with no spaces between items, in this form:
{"sections":[["Wovens",[["R1811\\nR1811","65% Polyester, 35% Cotton","65% Polyester, 35% Cotton,","Shell 1_Fabric 1_Care\\nMain fabric","0.55 m"]]]]}
- one [heading, rows] per bold heading (such as Wovens or Knits); one row per table row, top to bottom.
- use \\n between the lines of a cell. Use "" for empty cells. Do not guess or add rows."""

RIGHT_PROMPT = """This is a screenshot of a bill of materials (BOM) table from an apparel company. Read only the color
columns on the right. Each garment color has a plain colored swatch column (no text) next to its text column: ignore
the swatches. Reply with JSON only, on one line with no spaces between items, in this form:
{"colors":[["8933","Navy/HV yellow"]],"rows":[[["3300","HV yellow"]]]}
- colors: one [number, name] per color column header, left to right.
- rows: one entry per table row, top to bottom (skip the bold section headings such as Wovens), each with one
  [number, text under the number] per color column, in the order of colors. Keep notes such as "(contrast 15797)".
- copy every digit exactly; check numbers such as 5500 and 5000 carefully. Use "" for empty cells. Do not guess."""

EMPTY_CELL = {"code": "", "name": ""}


def clean_text(value, limit):
    """Text from the model, safe to show: no control characters except line breaks, limited length."""
    if isinstance(value, list):
        value = "\n".join(str(v) for v in value)
    text = "".join(ch if ch == "\n" or ch.isprintable() else " " for ch in str(value if value is not None else ""))
    return text.strip()[:limit]


def pair(item):
    """A [number, name] pair (the short form) or {"code", "name"} (the long form)."""
    if isinstance(item, dict):
        return item.get("code"), item.get("name")
    if isinstance(item, (list, tuple)):
        return (list(item) + ["", ""])[:2]
    return item, ""


def read_row(row, color_count):
    if isinstance(row, dict):   # the long form, in case the model answers with named fields
        row = [row.get("devNo"), row.get("description"), row.get("composition"), row.get("placement"),
               row.get("qty"), row.get("cells")]
    if not isinstance(row, (list, tuple)):
        return None
    dev, description, composition, placement, qty, cells = (list(row) + [""] * 6)[:6]
    cells = [{"code": clean_text(code, 20), "name": clean_text(name, 80)}
             for code, name in map(pair, cells if isinstance(cells, list) else [])][:color_count]
    cells += [dict(EMPTY_CELL)] * (color_count - len(cells))
    return {"devNo": clean_text(dev, 60), "description": clean_text(description, 300),
            "composition": clean_text(composition, 200), "placement": clean_text(placement, 400),
            "qty": clean_text(qty, 30), "cells": cells}


def read_halves(path):
    """Reads the left columns and the color columns at the same time and joins them row by row.
    Returns None when the two halves do not agree on the number of rows."""
    with ThreadPoolExecutor(2) as pool:
        left = spend.submit(pool, call_fast, path, LEFT_PROMPT, 4000)
        right = spend.submit(pool, call_fast, path, RIGHT_PROMPT, 4000)
        left, right = parse_reply(left.result()), parse_reply(right.result())
    sections = [s for s in (left.get("sections") or []) if isinstance(s, (list, tuple)) and len(s) >= 2
                and isinstance(s[1], list)]
    cells = right.get("rows") or []
    if not sections or len(cells) != sum(len(s[1]) for s in sections):
        return None
    joined, i = [], 0
    for name, rows in sections:
        out = []
        for row in rows:
            out.append((list(row) if isinstance(row, (list, tuple)) else [])[:5] + [""] * max(0, 5 - len(row or []))
                       + [cells[i]])
            i += 1
        joined.append([name, out])
    return {"colors": right.get("colors") or [], "sections": joined}


def extract_bom(path):
    bigger = enlarged(path)
    try:
        data = read_halves(bigger or path)
        if data is None:   # the halves did not line up: read the whole table in one go (slower)
            data = parse_reply(call_fast(bigger or path, BOM_PROMPT, max_tokens=6000))
    finally:
        if bigger:
            bigger.unlink(missing_ok=True)
    colors = []
    for item in (data.get("colors") or [])[:12]:
        code, name = pair(item)
        colors.append({"code": clean_text(code, 20), "name": clean_text(name, 60)})
    sections = []
    for section in (data.get("sections") or [])[:10]:
        if isinstance(section, dict):
            name, rows = section.get("name"), section.get("rows")
        elif isinstance(section, (list, tuple)) and len(section) >= 2:
            name, rows = section[0], section[1]
        else:
            continue
        rows = [r for r in (read_row(row, len(colors)) for row in (rows or [])[:80]) if r]
        if rows:
            sections.append({"name": clean_text(name, 40), "rows": rows})
    if not sections:
        raise RuntimeError("No BOM table was found in this screenshot.")
    return {"colors": colors, "sections": sections}
