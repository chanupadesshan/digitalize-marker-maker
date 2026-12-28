"""Reads a PO screenshot with a vision model on OpenRouter (the image is sent to OpenRouter)."""
import base64
import http.client
import json
import os
import re
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed, wait

import spend
from parse_po import validate, size_of, keep_name

URL = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "qwen/qwen3-vl-235b-a22b-instruct"
# The second reader for the Check PO screen: a model from another company, so that the two do not tend to make the
# same mistake. OPENROUTER_CHECK_MODEL changes it.
CHECK_MODEL = "google/gemini-3.8-flash"
MIME = {".png": "image/png", ".jpg": "image/jpeg", ".bmp": "image/bmp"}

PROMPT = """This is a screenshot of one or more purchase orders (PO) from an apparel company.
Copy the values exactly as printed. Reply with JSON only, no other text, in this shape:
{"contract": "", "techpack": "", "model": "", "quality": "", "color": "", "total": 0,
 "sizes": [{"size": "C48", "quantity": 10}]}
- contract: the number under "Contract no".
- techpack, model, quality, color: the numbers after "teckpack", "Modell ID", "QualityID", "ColorID".
  Each number belongs to the label on its own line. If a label has nothing after it (for example "teckpack:" with no
  number), use "" for it. Never take the number from the next line and never move the numbers below it up to fill the
  empty one: "Modell ID", "QualityID" and "ColorID" keep their own values.
- total: the number after "Total quantity".
- sizes: one entry per row of the Size / Quantity table, in the order shown, the size exactly as printed, in full, with all its letters (C48, D88, 48L, XL).
Use "" for a text value that is not on the screenshot and null for a missing number. Do not guess or calculate.
If the picture shows more than one purchase order (more than one "Contract no"), for example several POs copied
together from Excel, reply with {"orders": [...]} holding one object of the shape above for each of them, row by
row from the top, left to right. Read every one and keep each one's sizes with its own contract number."""


# The second reader also says where each value is, for the boxes drawn on the picture (Gemini's own box format).
CHECK_PROMPT = PROMPT + """
Also say where each value is printed, so that it can be marked on the picture. A box is [ymin, xmin, ymax, xmax] on
a scale of 0 to 1000 of the whole picture. Add to each order "boxes": {"contract": [], "color": [], "total": []}, the
box around each of those numbers, and add to every size row "box": the box around that row's size and quantity."""


def configured():
    return bool(os.environ.get("OPENROUTER_API_KEY", "").strip())


def call_model(path, prompt=PROMPT, max_tokens=None, model=None, extra=None):
    key = os.environ["OPENROUTER_API_KEY"].strip()
    model = model or os.environ.get("OPENROUTER_MODEL", "").strip() or DEFAULT_MODEL
    image = base64.b64encode(path.read_bytes()).decode()
    body = {
        "model": model,
        "temperature": 0,
        "usage": {"include": True},   # the answer then says what it cost, for the AI spend page
        **({"max_tokens": max_tokens} if max_tokens else {}),
        **(extra or {}),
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
        except (OSError, http.client.HTTPException) as error:   # not reached, cut off, or no reply in time
            # A timeout has already taken 120 seconds, so it is tried only once more: nginx waits 300 seconds.
            slow = isinstance(error, TimeoutError) or isinstance(getattr(error, "reason", None), TimeoutError)
            if attempt < (1 if slow else 3):
                time.sleep(2 ** (attempt + 1))
                continue
            if slow:
                raise RuntimeError("OpenRouter took too long to answer. Try again.") from None
            raise RuntimeError(f"Could not reach OpenRouter: {getattr(error, 'reason', error)}") from None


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
    """One PO, or {"orders": [PO, ...]} when the picture holds several (POs copied together from Excel)."""
    data = parse_reply(call_model(path))
    orders = data.get("orders")
    if not isinstance(orders, list):
        return to_po(data)
    found = [to_po(order) for order in orders if isinstance(order, dict)]
    if not found:
        raise RuntimeError("No purchase order was found in the picture. Try again.")
    return found[0] if len(found) == 1 else {"orders": found}


def check_po(path):
    """The POs of a screenshot as the second model reads them. It is not told what the first one read."""
    model = os.environ.get("OPENROUTER_CHECK_MODEL", "").strip() or CHECK_MODEL
    # It only copies what is printed, so little thinking is needed (this model cannot think none at all).
    data = parse_reply(call_model(path, CHECK_PROMPT, model=model, extra={"reasoning": {"effort": "low"}}))
    orders = data.get("orders") if isinstance(data.get("orders"), list) else [data]
    found = [{**to_po(order), "boxes": boxes_of(order)} for order in orders if isinstance(order, dict)]
    if not any(po["sizes"] for po in found):
        raise RuntimeError("The second reader found no sizes in the picture. Try again.")
    return found


def to_box(value):
    """[ymin, xmin, ymax, xmax] out of 1000 to [left, top, width, height] in percent; None when it is not a box."""
    if not (isinstance(value, list) and len(value) == 4 and all(isinstance(n, (int, float)) and 0 <= n <= 1000 for n in value)):
        return None
    top, left, bottom, right = value
    if bottom <= top or right <= left:
        return None
    return [left / 10, top / 10, (right - left) / 10, (bottom - top) / 10]


def boxes_of(order):
    """Where the values of one PO are on the picture: {"contract": box, "color": box, "total": box, "48": box, ...}."""
    named = order.get("boxes") if isinstance(order.get("boxes"), dict) else {}
    found = {key: to_box(named.get(key)) for key in ("contract", "color", "total")}
    for row in order.get("sizes") or []:
        size = size_of(row.get("size"))
        if size:
            found.setdefault(str(size[0]), to_box(row.get("box") or row.get("box_2d")))
    return {key: box for key, box in found.items() if box}


def to_po(data):
    po = {"contract": digits(data.get("contract")), "techpack": digits(data.get("techpack")),
          "model": digits(data.get("model")), "quality": digits(data.get("quality")),
          "color": digits(data.get("color")), "statedTotal": None, "sizes": {}, "warnings": []}
    total = digits(data.get("total"))
    po["statedTotal"] = int(total) if total else None

    for row in data.get("sizes") or []:
        size, quantity = size_of(row.get("size")), digits(row.get("quantity"))
        if not size or not quantity:
            po["warnings"].append(f"Could not read the size row {row}.")
            continue
        size, name = size
        po["sizes"][size] = po["sizes"].get(size, 0) + int(quantity)
        keep_name(po, size, name)
    if not po["sizes"]:
        po["warnings"].append("Size table not found.")
    validate(po)
    return po
