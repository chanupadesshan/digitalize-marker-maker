"""The activity log: who did what and when, for the administrators' Logs page. See knowledge/activity-log.md."""
import time

from flask import g, has_request_context

from db import connect

SCHEMA = """
CREATE TABLE IF NOT EXISTS activity_log (
    id         BIGSERIAL PRIMARY KEY,
    user_id    INTEGER,
    username   TEXT NOT NULL DEFAULT '',   -- copied, so the row stays readable after the user is deleted
    name       TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL,
    action     TEXT NOT NULL,
    job        TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_log_created ON activity_log (created_at DESC);
"""
KINDS = ("Sign in", "Jobs", "Uploads", "Approvals", "Downloads", "Users", "Settings")
PAGE = 50
KEEP_MONTHS = 12          # lines older than this are deleted, so the table stays small
CLEAN_EVERY = 24 * 3600   # seconds between two clean-ups
_cleaned = 0.0


def clean_up():
    """Deletes the lines older than KEEP_MONTHS. Returns how many. Never raises."""
    global _cleaned
    _cleaned = time.time()
    try:
        with connect() as conn:
            return conn.execute("DELETE FROM activity_log WHERE created_at < now() - make_interval(months => %s)",
                                (KEEP_MONTHS,)).rowcount
    except Exception as error:  # noqa: BLE001
        print(f"Activity log: could not clean up ({error.__class__.__name__}: {error})", flush=True)
        return 0


def init():
    with connect() as conn:
        conn.execute(SCHEMA)
    clean_up()


def job_label(job_id, contracts):
    return f"PO {contracts}" if contracts else f"Job {job_id}"


def record(kind, action, job="", user=None):
    """Writes one line. Never raises: a problem with the log must not stop what the person is doing."""
    try:
        if user is None:
            user = g.get("user") if has_request_context() else None
        if not user:
            return
        with connect() as conn:
            conn.execute("INSERT INTO activity_log (user_id, username, name, kind, action, job) VALUES (%s, %s, %s, %s, %s, %s)",
                         (user.get("id"), user.get("username") or "", user.get("name") or "", kind, action[:500], job[:300]))
        if time.time() - _cleaned > CLEAN_EVERY:   # the app may run for weeks without a restart
            clean_up()
    except Exception as error:  # noqa: BLE001
        print(f"Activity log: could not write ({error.__class__.__name__}: {error})", flush=True)


def page(args):
    """One page of the log, newest first, with the filters of the Logs page."""
    where, values = ["TRUE"], []
    if args.get("user"):
        where.append("username = %s")
        values.append(args["user"])
    if args.get("kind") in KINDS:
        where.append("kind = %s")
        values.append(args["kind"])
    if args.get("days") in ("1", "7", "30", "90"):
        where.append("created_at > now() - make_interval(days => %s)")
        values.append(int(args["days"]))
    search = (args.get("q") or "").replace("\x00", "").strip()[:100]
    if search:
        where.append("(action ILIKE %s OR job ILIKE %s OR name ILIKE %s OR username ILIKE %s)")
        like = "%" + search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        values += [like] * 4
    try:
        number = min(max(int(args.get("page") or 1), 1), 100_000)
    except ValueError:
        number = 1
    sql = " AND ".join(where)
    with connect() as conn:
        total = conn.execute(f"SELECT count(*) AS n FROM activity_log WHERE {sql}", values).fetchone()["n"]
        rows = conn.execute(f"""SELECT id, username, name, kind, action, job, created_at FROM activity_log WHERE {sql}
                                ORDER BY id DESC LIMIT {PAGE} OFFSET %s""", [*values, (number - 1) * PAGE]).fetchall()
        people = conn.execute("""SELECT username, max(name) AS name FROM
                                 (SELECT username, name FROM activity_log UNION SELECT username, name FROM users) p
                                 WHERE username <> '' GROUP BY username ORDER BY lower(username)""").fetchall()
    return {"rows": [{**r, "created_at": r["created_at"].isoformat()} for r in rows], "total": total,
            "page": number, "size": PAGE, "kinds": list(KINDS), "people": people}
