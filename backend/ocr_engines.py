"""OCR engines. Each takes an image path and returns words: [{text, x, y, w, h}]."""
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).parent


def read_windows(path):
    """The OCR built into Windows (offline). Runs ocr.ps1."""
    command = ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned",
               "-File", str(HERE / "ocr.ps1"), str(path)]
    done = subprocess.run(command, capture_output=True, text=True, timeout=60, encoding="utf-8")
    if done.returncode:
        raise RuntimeError(done.stderr.strip() or "Windows OCR failed.")
    result = json.loads(done.stdout)[0]
    if result["error"]:
        raise RuntimeError(result["error"])
    return result["words"]


_rapid = None


def read_rapid(path):
    """RapidOCR (offline, installed with pip). Reads whole text boxes rather than single words."""
    global _rapid
    if _rapid is None:
        from rapidocr_onnxruntime import RapidOCR
        _rapid = RapidOCR()
    boxes, _ = _rapid(str(path))
    words = []
    for points, text, _score in boxes or []:
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        words.append({"text": text, "x": min(xs), "y": min(ys), "w": max(xs) - min(xs), "h": max(ys) - min(ys)})
    return words


ENGINES = {"windows": read_windows, "rapid": read_rapid}


def read_image(path, engine=None):
    return ENGINES[engine or os.environ.get("OCR_ENGINE", "windows")](path)


if __name__ == "__main__":
    # python ocr_engines.py <engine> <image>...   Prints what each engine found, for comparison.
    name, *images = sys.argv[1:]
    for image in images:
        print(image)
        for word in sorted(ENGINES[name](image), key=lambda w: (round(w["y"] / 10), w["x"])):
            print(f'  {word["text"]!r:30} x={word["x"]:.0f} y={word["y"]:.0f}')
