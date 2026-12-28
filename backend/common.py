"""Small helpers used by more than one module."""
from flask import request

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def body():
    """The JSON object of the request, or {} when it holds something else."""
    data = request.get_json(force=True, silent=True)
    return data if isinstance(data, dict) else {}


def printable(value, keep=""):
    """A value as text with every control character turned into a space, except those in `keep`."""
    text = "" if value is None else str(value)
    return "".join(ch if ch.isprintable() or ch in keep else " " for ch in text)


def image_extension(data):
    """".png", ".jpg" or ".bmp" from the first bytes of a picture, or None."""
    if data[1:4] == b"PNG":
        return ".png"
    if data[:2] == b"\xff\xd8":
        return ".jpg"
    if data[:2] == b"BM":
        return ".bmp"
    return None
