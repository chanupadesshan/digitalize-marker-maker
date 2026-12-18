"""Reads a pattern details screenshot (one row per fabric) with the vision model on OpenRouter."""
import re
import tempfile
import uuid
from pathlib import Path

from PIL import Image

from openrouter_vlm import call_model, parse_reply

PATTERN_PROMPT = """This is a screenshot of a "pattern details" table from an apparel company. Each row is one fabric
(shell, contrast, cordura, interlining and so on). Copy the table exactly as printed. Reply with JSON only:
{"articles": ["1811(SHELL)", "1845"],
 "headers": ["BULK STY", "MDL NUMBER", "VARIANT", "FABRIC ARTICAL", "FABRIC", "FABRIC", "", "SIZE"],
 "rows": [["1541", "1541-1811-FIFO-PRD-SL", "1541-PR", "1811(SHELL)", "SHELL", "1", "", ""],
          ["", "", "", "1845", "CONTRAST -1", "4", "", ""]]}
Work in this order:
1. articles: read only the FABRIC ARTICAL column, top to bottom, one entry per row. Count them carefully.
2. headers: the header cells from left to right, as printed. Use "" for a header cell with no text.
3. rows: one row per entry in articles, in the same order, with one value per header.
   Read each row along its own horizontal line: a value belongs to the row it is level with.
   A cell may be empty. Use the vertical grid lines to decide which column a value is in, not its alignment:
   a value printed at the right edge of a cell still belongs to that cell.
   This table usually has two columns named FABRIC: the first holds the fabric name (SHELL, CONTRAST -1, CORDURA,
   INTRLINING...), but on some rows it holds a number instead, printed right-aligned (for example 1585);
   keep that number in the first FABRIC column. The second FABRIC column holds a short code on every row:
   one or two digits or a letter (for example 1, 4, 3, 2, 8, F, I). Never move a value from the first FABRIC
   column into the second, and never leave the second one empty when a code is printed there.
   Use "" for an empty cell. Do not repeat the header row. Do not add, merge or invent rows.
Many screenshots have NO header row: the table starts with the first fabric. Then use these headers:
["BULK STY", "MDL NUMBER", "VARIANT", "FABRIC ARTICAL", "FABRIC", "FABRIC"] (plus "" and "SIZE" when there are more
columns on the right), and tell the columns apart by what they hold, from left to right:
   - BULK STY: the style number, such as 1478, usually on the first row only
   - MDL NUMBER: a long code, such as 1478C-1514-FIFO-PRD-SL
   - VARIANT: the style, sometimes with a letter or more, such as 1478, 1478C, 1478D, 1541-PR
   - FABRIC ARTICAL: the number of the fabric itself, directly before the fabric name, such as 1514, 1548, 2020
   - then the fabric name (SHELL, CONTRAST, CODURA, POCKETING...) and its short code
For example, the row | 1478D-1514-FIFO-PRD-SL | 1478D | 1548 | CODURA | 8 | has VARIANT "1478D" and FABRIC ARTICAL "1548".
The FABRIC ARTICAL is a different column from the VARIANT: never copy the variant into it. Two rows can have the
same FABRIC ARTICAL.
Every line with a fabric name is a row, down to the bottom of the table. The last rows often have their first three
columns empty, such as | | | | 2020 | POCKETING | 10 |. Do not skip them."""

MIN_WIDTH = 1800  # small screenshots are enlarged first, so the model can read the small text


def clean_text(value, limit=80):
    text = "".join(ch if ch.isprintable() else " " for ch in str(value if value is not None else ""))
    return " ".join(text.split())[:limit]


def same(a, b):
    return re.sub(r"\W", "", a).lower() == re.sub(r"\W", "", b).lower()


def enlarged(path):
    """A larger copy of a small screenshot, or None when it is big enough already."""
    with Image.open(path) as image:
        if image.width >= MIN_WIDTH:
            return None
        scale = min(3.0, MIN_WIDTH / image.width)
        bigger = image.convert("RGB").resize((round(image.width * scale), round(image.height * scale)), Image.LANCZOS)
        target = Path(tempfile.gettempdir()) / f"pattern-{uuid.uuid4()}.png"
        bigger.save(target)
        return target


def variant_as_article(headers, rows):
    """True when a row has its VARIANT as its FABRIC ARTICAL: the two columns were mixed up."""
    art = next((i for i, h in enumerate(headers) if re.search("artic", h, re.I)), -1)
    var = next((i for i, h in enumerate(headers) if re.search("variant", h, re.I)), -1)
    return art >= 0 and var >= 0 and any(r[art] and same(r[art], r[var]) for r in rows)


MIXED_UP = """
Take care: an earlier reading of this screenshot copied the VARIANT column into FABRIC ARTICAL. Read the FABRIC ARTICAL
from the column directly before the fabric name, and count the lines again, including the last ones."""


def read_once(path, extra=""):
    data = parse_reply(call_model(path, PATTERN_PROMPT + extra, max_tokens=4000))
    headers = [clean_text(h, 40) for h in (data.get("headers") or [])][:16]
    articles = [clean_text(a) for a in (data.get("articles") or []) if clean_text(a)]
    rows = []
    for row in (data.get("rows") or [])[:60]:
        if not isinstance(row, list):
            continue
        cells = [clean_text(c) for c in row][:len(headers) or 16]
        if not headers:
            headers = [""] * len(cells)
        cells += [""] * (len(headers) - len(cells))
        if any(cells) and not all(same(c, h) for c, h in zip(cells, headers)):
            rows.append(cells)
    # Self-check: the rows must follow the article list, one row per article.
    col = next((i for i, h in enumerate(headers) if re.search("artic", h, re.I)), -1)
    found = [r[col] for r in rows if r[col]] if col >= 0 else []
    agrees = col < 0 or (len(found) == len(articles) and all(same(a, b) for a, b in zip(found, articles)))
    return {"headers": headers, "rows": rows}, agrees


def extract_pattern(path):
    big = enlarged(path)
    try:
        result, agrees = read_once(big or path)
        mixed = variant_as_article(result["headers"], result["rows"])
        if not agrees or mixed:  # read it once more before giving up
            result, agrees = read_once(big or path, MIXED_UP if mixed else "")
    finally:
        if big:
            big.unlink(missing_ok=True)
    if not result["rows"]:
        raise RuntimeError("No pattern details table was found in this screenshot.")
    if variant_as_article(result["headers"], result["rows"]):
        result["check"] = "The FABRIC ARTICAL numbers look like a copy of the VARIANT column. Compare with the original and fix them."
    else:
        result["check"] = "" if agrees else "The rows did not match the FABRIC ARTICAL column. Compare with the original and fix it."
    return result
