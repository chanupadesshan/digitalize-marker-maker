"""Turns the words an OCR engine found on one PO screenshot into PO fields."""
import re


def to_rows(words):
    """Group words on the same horizontal line, top to bottom, left to right."""
    rows = []
    for word in sorted(words, key=lambda w: w["y"] + w["h"] / 2):
        middle = word["y"] + word["h"] / 2
        if rows and abs(middle - rows[-1]["middle"]) < max(word["h"], rows[-1]["height"]) * 0.6:
            rows[-1]["words"].append(word)
        else:
            rows.append({"middle": middle, "height": word["h"], "words": [word]})
    return [[w["text"] for w in sorted(r["words"], key=lambda w: w["x"])] for r in rows]


def to_digits(text):
    """Fix common OCR confusions, used only where a number is expected."""
    text = re.sub(r"[Oo]", "0", text)
    text = re.sub(r"[Il|]", "1", text)
    return re.sub(r"[,.\s]", "", text)


def as_number(text):
    digits = to_digits(text)
    return int(digits) if digits.isdigit() else None


def parse_po(words):
    rows = to_rows(words)
    lines = [" ".join(row) for row in rows]
    po = {"contract": "", "techpack": "", "model": "", "quality": "", "color": "",
          "statedTotal": None, "sizes": {}, "warnings": []}

    def field(label):
        """The value is the last number on the label's line."""
        for line in lines:
            if re.search(label, line, re.I):
                numbers = [t for t in line.split() if to_digits(t).isdigit()]
                return to_digits(numbers[-1]) if numbers else ""
        return ""

    po["techpack"] = field(r"te[chk]{1,3}\s*pack")
    po["model"] = field(r"mode[l1I]{1,2}\s*[I1l]D")
    po["quality"] = field(r"qua[l1I]ity\s*[I1l]D")
    po["color"] = field(r"co[l1I]or\s*[I1l]D")
    total = field(r"tota[l1I]\s*quantity")
    po["statedTotal"] = int(total) if total else None

    contract_lines = [i for i, line in enumerate(lines) if re.search(r"contract", line, re.I)]
    if contract_lines:
        i = contract_lines[0]
        for line in lines[i:i + 2]:
            found = re.search(r"\d{5,}", line)
            if found:
                po["contract"] = found.group(0)
                break
    if len(contract_lines) > 1:
        po["warnings"].append("This screenshot seems to hold more than one PO. Upload one PO per screenshot.")

    header = next((i for i, line in enumerate(lines) if re.match(r"size\b", line, re.I)), -1)
    if header >= 0:
        for line in (l.strip() for l in lines[header + 1:]):
            match = re.match(r"^[-–—_~]?\s*C\s*(\d{2,3})\b(.*)$", line, re.I)
            if not match:
                if re.search(r"\d", line):
                    po["warnings"].append(f'Could not read the size on the line "{line}".')
                continue
            size, quantity = int(match.group(1)), as_number(match.group(2))
            if quantity is None:
                po["warnings"].append(f"Could not read the quantity for size {size}.")
            else:
                po["sizes"][size] = po["sizes"].get(size, 0) + quantity

    if header < 0:
        po["warnings"].append("Size table not found.")
    validate(po)
    return po


def validate(po):
    """Warn about anything missing from a PO, whichever reader produced it."""
    for key, label in (("contract", "Contract number"), ("color", "Color ID"), ("techpack", "Tech pack"),
                       ("model", "Model ID"), ("quality", "Quality ID")):
        if not po[key]:
            po["warnings"].append(f"{label} not found.")
    if po["statedTotal"] is None:
        po["warnings"].append("Total quantity not found, so sizes could not be checked.")
