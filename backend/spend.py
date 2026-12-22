"""What the AI reading costs, per user, for the administrators' AI spend page. See knowledge/ai-spend.md."""
import contextvars
import uuid
from contextlib import contextmanager

from db import connect

SCHEMA = """
CREATE TABLE IF NOT EXISTS ai_usage (
    id         BIGSERIAL PRIMARY KEY,
    user_id    INTEGER,
    username   TEXT NOT NULL DEFAULT '',   -- copied, so the row stays readable after the user is deleted
    name       TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL,
    read_id    TEXT NOT NULL,              -- the calls for one screenshot share it
    model      TEXT NOT NULL DEFAULT '',
    tokens_in  INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    cost       NUMERIC(14, 8) NOT NULL DEFAULT 0,   -- US dollars
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_usage_created ON ai_usage (created_at);
"""
PERIODS = {
    "month": "created_at >= date_trunc('month', now())",
    "last-month": "created_at >= date_trunc('month', now()) - interval '1 month' AND created_at < date_trunc('month', now())",
    "7": "created_at > now() - interval '7 days'",
    "30": "created_at > now() - interval '30 days'",
    "all": "TRUE",
}
_reading = contextvars.ContextVar("reading", default=None)


def init():
    with connect() as conn:
        conn.execute(SCHEMA)


@contextmanager
def reading(kind, user):
    """Everything OpenRouter is asked inside this block is counted for this user and this one screenshot."""
    token = _reading.set({"kind": kind, "user": user, "read_id": uuid.uuid4().hex})
    try:
        yield
    finally:
        _reading.reset(token)


def submit(pool, fn, *args):
    """pool.submit, with the current user kept: a new thread would not know who the call is for."""
    return pool.submit(contextvars.copy_context().run, fn, *args)


def note(reply, model):
    """Saves the price of one answer from OpenRouter. Never raises."""
    who = _reading.get()
    if not who:
        return
    try:
        usage = reply.get("usage") or {}
        user = who["user"] or {}
        with connect() as conn:
            conn.execute(
                """INSERT INTO ai_usage (user_id, username, name, kind, read_id, model, tokens_in, tokens_out, cost)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (user.get("id"), user.get("username") or "", user.get("name") or "", who["kind"], who["read_id"],
                 str(reply.get("model") or model)[:200], int(usage.get("prompt_tokens") or 0),
                 int(usage.get("completion_tokens") or 0), max(float(usage.get("cost") or 0), 0)))
    except Exception as error:  # noqa: BLE001
        print(f"AI spend: could not save ({error.__class__.__name__}: {error})", flush=True)


def questions_today(user_id, timezone):
    """How many chat questions this person has asked since midnight in that time zone."""
    with connect() as conn:
        return conn.execute(
            """SELECT count(DISTINCT read_id) AS n FROM ai_usage WHERE kind = 'Chat' AND user_id = %s
               AND created_at >= date_trunc('day', now() AT TIME ZONE %s) AT TIME ZONE %s""",
            (user_id, timezone, timezone)).fetchone()["n"]


def summary(period):
    where = PERIODS.get(period, PERIODS["month"])
    with connect() as conn:
        rows = conn.execute(f"""
            SELECT username, max(name) AS name,
                   count(DISTINCT read_id) FILTER (WHERE kind NOT IN ('PO check', 'Chat')) AS screenshots,
                   coalesce(sum(cost), 0)::float AS total,
                   coalesce(sum(cost) FILTER (WHERE kind IN ('PO', 'PO check')), 0)::float AS po,
                   coalesce(sum(cost) FILTER (WHERE kind = 'BOM'), 0)::float AS bom,
                   coalesce(sum(cost) FILTER (WHERE kind = 'Pattern details'), 0)::float AS pattern,
                   coalesce(sum(cost) FILTER (WHERE kind = 'Chat'), 0)::float AS chat,
                   count(DISTINCT read_id) FILTER (WHERE kind = 'Chat') AS chat_n,
                   count(DISTINCT read_id) FILTER (WHERE kind = 'PO') AS po_n,
                   count(DISTINCT read_id) FILTER (WHERE kind = 'BOM') AS bom_n,
                   count(DISTINCT read_id) FILTER (WHERE kind = 'Pattern details') AS pattern_n
            FROM ai_usage WHERE {where} GROUP BY username""").fetchall()
        people = conn.execute("SELECT username, name FROM users").fetchall()
    have = {r["username"] for r in rows}
    empty = dict.fromkeys(("screenshots", "total", "po", "bom", "pattern", "chat", "po_n", "bom_n", "pattern_n", "chat_n"), 0)
    rows += [{**p, **empty} for p in people if p["username"] not in have]   # users who spent nothing show as $0
    rows.sort(key=lambda r: (-r["total"], (r["name"] or r["username"]).lower()))
    return {"users": rows}
