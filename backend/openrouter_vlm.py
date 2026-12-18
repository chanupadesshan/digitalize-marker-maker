"""Reads a PO screenshot with a vision model on OpenRouter (the image is sent to OpenRouter)."""
import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed, wait

import spend
from parse_po import validate

URL = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "qwen/qwen3-vl-235b-a22b-instruct"
MIME = {".png": "image/png", ".jpg": "image/jpeg", ".bmp": "image/bmp"}

PROMPT = """This is a screenshot of one purchase order (PO) from an apparel company.
Copy the values exactly as printed. Reply with JSON only, no other text, in this shape:
{"contract": "", "techpack": "", "model": "", "quality": "", "color": "", "total": 0,
 "sizes": [{"size": "C48", "quantity": 10}]}
- contract: the number under "Contract no".
- techpack, model, quality, color: the numbers after "teckpack", "Modell ID", "QualityID", "ColorID".
- total: the number after "Total quantity".
- sizes: one entry per row of the Size / Quantity table, in the order shown.
Use "" for a text value that is not on the screenshot and null for a missing number. Do not guess or calculate."""


def configured():
    return bool(os.environ.get("OPENROUTER_API_KEY", "").strip())


def call_model(path, prompt=PROMPT, max_tokens=None):
    key = os.environ["OPENROUTER_API_KEY"].strip()
    model = os.environ.get("OPENROUTER_MODEL", "").strip() or DEFAULT_MODEL
    image = base64.b64encode(path.read_bytes()).decode()
    body = {
        "model": model,
        "temperature": 0,
        "usage": {"include": True},   # the answer then says what it cost, for the AI spend page
        **({"max_tokens": max_tokens} if max_tokens else {}),
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": f"data:{MIME[path.suffix]};base64,{image}"}},
        ]}],
    }
    request = urllib.request.Request(
        URL, data=json.dumps(body).encode(), method="POST",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    # Many screenshots are read at once, so wait and retry when OpenRouter says "too busy".
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                reply = json.load(response)
            spend.note(reply, model)
            return reply["choices"][0]["message"]["content"]
        except urllib.error.HTTPError as error:
            if error.code in (401, 403):
                raise RuntimeError("OpenRouter rejected the API key. Check OPENROUTER_API_KEY in .env.") from None
            if error.code in (429, 500, 502, 503, 504) and attempt < 3:
                try:
                    delay = float(error.headers.get("Retry-After", ""))
                except ValueError:
                    delay = 2 ** (attempt + 1)
                time.sleep(min(delay, 20))
                continue
            try:
                detail = json.load(error)["error"]["message"]
            except Exception:
                detail = error.reason
            raise RuntimeError(f"OpenRouter error {error.code}: {detail}") from None
        except urllib.error.URLError as error:
            if attempt < 3:
                time.sleep(2 ** (attempt + 1))
                continue
            raise RuntimeError(f"Could not reach OpenRouter: {error.reason}") from None


HEDGE_AFTER = 30  # seconds: a reply slower than this is usually stuck in a queue at the provider


def call_fast(path, prompt=PROMPT, max_tokens=None, hedge_after=HEDGE_AFTER):
    """Like call_model, but when the reply is slow, asks a second time and takes whichever answer comes
    first. Most replies come in 20 seconds, but now and then one waits over a minute at the provider."""
    pool = ThreadPoolExecutor(2)
    try:
        jobs = [spend.submit(pool, call_model, path, prompt, max_tokens)]
        if not wait(jobs, timeout=hedge_after).done:
            jobs.append(spend.submit(pool, call_model, path, prompt, max_tokens))
        error = None
        for job in as_completed(jobs):
            try:
                return job.result()
            except Exception as failure:   # the other request may still answer
                error = failure
        raise error
    finally:
        pool.shutdown(wait=False)   # the slower request finishes on its own; its answer is not used


def digits(value):
    return re.sub(r"\D", "", str(value if value is not None else ""))


def close_brackets(text):
    """The model sometimes forgets a closing ] or } (for example ]]]} where ]]]]} is meant). Adds the missing
    ones where the brackets stop matching, and at the end. Text inside strings is left alone."""
    out, stack, in_string, escaped = [], [], False, False
    pairs = {"{": "}", "[": "]"}
    for ch in text:
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            out.append(ch)
            continue
        if ch == '"':
            in_string = True
        elif ch in pairs:
            stack.append(pairs[ch])
        elif ch in "]}":
            while stack and stack[-1] != ch and ch in stack:   # close what was left open inside
                out.append(stack.pop())
            if stack and stack[-1] == ch:
                stack.pop()
            else:
                continue   # a closing bracket with nothing to close: drop it
        out.append(ch)
    return "".join(out) + "".join(reversed(stack))


def parse_reply(reply):
    found = re.search(r"\{.*\}", reply or "", re.S)
    if not found:
        raise RuntimeError("The model did not return readable data. Try again.")
    try:
        return json.loads(found.group(0))
    except ValueError:
        pass
    # Repair the brackets, on the found text and on everything from the first { (in case the last } is missing).
    rest = reply[reply.index("{"):].strip().removesuffix("```").strip()
    for text in (found.group(0), rest):
        try:
            return json.loads(close_brackets(text))
        except ValueError:
            continue
    raise RuntimeError("The model did not return readable data. Try again.")


def extract_po(path):
    data = parse_reply(call_model(path))

    po = {"contract": digits(data.get("contract")), "techpack": digits(data.get("techpack")),
          "model": digits(data.get("model")), "quality": digits(data.get("quality")),
          "color": digits(data.get("color")), "statedTotal": None, "sizes": {}, "warnings": []}
    total = digits(data.get("total"))
    po["statedTotal"] = int(total) if total else None

    for row in data.get("sizes") or []:
        size, quantity = digits(row.get("size")), digits(row.get("quantity"))
        if not size or not quantity:
            po["warnings"].append(f"Could not read the size row {row}.")
            continue
        po["sizes"][int(size)] = po["sizes"].get(int(size), 0) + int(quantity)
    if not po["sizes"]:
        po["warnings"].append("Size table not found.")
    validate(po)
    return po
