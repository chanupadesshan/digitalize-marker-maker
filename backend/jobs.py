"""Saved jobs: the job data in PostgreSQL, its screenshots in a folder outside the codebase (see knowledge/saved-jobs.md).

Every route runs after the sign-in check of app.py, which puts the signed-in user in g.user.
"""
import json
import os
import re
import shutil
import uuid
from pathlib import Path

from flask import Blueprint, Response, g, jsonify, request

from activity import job_label, record
from db import connect

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id         SERIAL PRIMARY KEY,
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    mode       TEXT NOT NULL,
    state      JSON NOT NULL,   -- json, not jsonb: the order of the fields must stay, the approvals compare it
    contracts  TEXT NOT NULL DEFAULT '',
    colors     TEXT NOT NULL DEFAULT '',
    model      TEXT NOT NULL DEFAULT '',
    pieces     INTEGER NOT NULL DEFAULT 0,
    stage      TEXT NOT NULL DEFAULT '',
    done       BOOLEAN NOT NULL DEFAULT FALSE,
    rev        INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_updated ON jobs (updated_at DESC);
-- A short summary of the marker sheets, worked out by the page, for the Dashboard.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS metrics JSON;
"""

bp = Blueprint("jobs", __name__)
MAX_STATE = 5 * 1024 * 1024
MAX_IMAGE = 25 * 1024 * 1024
MAX_METRICS = 300 * 1024
KINDS = ("pos", "po"), ("boms", "bom"), ("pats", "pat")   # list in the state -> prefix of its image files
SHOTS = {"po": "PO", "bom": "BOM", "pat": "pattern details"}
APPROVALS = ("approval", "the PO table"), ("bomApproval", "the BOMs"), ("patApproval", "the pattern details")
IMAGE_KEY = re.compile(r"(po|bom|pat)-\d{1,12}")


class BadJob(Exception):
    """The request is not acceptable; the message says why."""


def data_dir():
    default = Path(__file__).resolve().parent.parent.parent / "MarkerPlanData"   # next to the project folder
    return Path(os.environ.get("DATA_DIR") or default)


def folder(job_id):
    return data_dir() / "jobs" / str(int(job_id))


def init():
    with connect() as conn:
        conn.execute(SCHEMA)


def image_type(data):
    if data.startswith(b"\x89PNG"):
        return "image/png"
    if data.startswith(b"\xff\xd8"):
        return "image/jpeg"
    if data.startswith(b"BM"):
        return "image/bmp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _scope():
    """The SQL condition for the jobs this user may open and change."""
    if g.user["role"] == "Administrator":
        return "TRUE", []
    return "user_id = %s", [g.user["id"]]


def _fields(data):
    state, summary = data.get("state"), data.get("summary") or {}
    if not isinstance(state, dict) or not isinstance(summary, dict) or data.get("mode") not in ("single", "multiple"):
        raise BadJob("That is not a job.")
    for name, _ in KINDS:
        items = state.get(name)
        if not isinstance(items, list) or not all(isinstance(x, dict) for x in items):
            raise BadJob("That is not a job.")
    text = json.dumps(state)
    if len(text) > MAX_STATE or "\\u0000" in text:
        raise BadJob("The job is too large to save.")

    def short(key):
        return str(summary.get(key) or "").replace("\x00", "")[:300]

    try:
        pieces = min(max(int(summary.get("pieces") or 0), 0), 2_000_000_000)
    except (TypeError, ValueError):
        pieces = 0
    return [data["mode"], text, short("contracts"), short("colors"), short("model"), pieces, short("stage")[:40]]


def _metrics(data):
    """The marker summary for the Dashboard, as text for the database, or None."""
    found = (data.get("summary") or {}).get("metrics")
    if not isinstance(found, dict):
        return None
    text = json.dumps(found)
    return text if len(text) <= MAX_METRICS and "\\u0000" not in text else None


def _image_keys(job_id):
    path = folder(job_id)
    return sorted(p.name for p in path.iterdir() if IMAGE_KEY.fullmatch(p.name)) if path.is_dir() else []


def _prune(job_id, state):
    """Screenshots of rows that were removed from the job are deleted. Gives the names of the deleted ones."""
    wanted = {f"{prefix}-{item.get('id')}" for name, prefix in KINDS for item in state[name]}
    removed = [key for key in _image_keys(job_id) if key not in wanted]
    for key in removed:
        (folder(job_id) / key).unlink(missing_ok=True)
    return removed


def _log_changes(old, new, label, removed):
    """Approvals, sheets marked done and removed screenshots, found by comparing the job before and after a save."""
    for key, what in APPROVALS:
        if bool(old.get(key)) != bool(new.get(key)):
            now = new.get(key)
            if isinstance(now, dict) and now.get("skipped"):   # nobody approved: checking is off in Settings
                record("Approvals", f"Went on without checking {what} (checking is off)", label)
            else:
                record("Approvals", f"Approved {what}" if now else f"Approval of {what} was withdrawn", label)

    def done(state):
        sheets = (state.get("sheetValues") or {}).get("sheetsdone") if isinstance(state.get("sheetValues"), dict) else None
        return {k for k, v in sheets.items() if v} if isinstance(sheets, dict) else set()

    newly = len(done(new) - done(old))
    if newly:
        record("Jobs", "Marked a marker sheet as done" if newly == 1 else f"Marked {newly} marker sheets as done", label)
    for key in removed:
        record("Uploads", f"Removed a {SHOTS[key.split('-')[0]]} screenshot", label)


@bp.errorhandler(BadJob)
def bad_job(error):
    return jsonify(error=str(error)), 400


@bp.get("/api/jobs")
def list_jobs():
    where, args = ("TRUE", []) if g.user["role"] == "Dashboard viewer" else _scope()
    with connect() as conn:
        rows = conn.execute(
            f"""SELECT j.id, coalesce(j.user_id = %s, FALSE) AS mine, j.mode, j.contracts, j.colors, j.model, j.pieces, j.stage, j.done, j.created_at, j.updated_at,
                       coalesce(u.name, '') AS made_by, coalesce(u.factory, '') AS factory, coalesce(u.country, '') AS country
                FROM (SELECT * FROM jobs WHERE {where}) j LEFT JOIN users u ON u.id = j.user_id
                ORDER BY j.updated_at DESC LIMIT 1000""", [g.user["id"], *args]).fetchall()
    return jsonify(jobs=[{**r, "created_at": r["created_at"].isoformat(), "updated_at": r["updated_at"].isoformat()} for r in rows])


@bp.get("/api/jobs/stats")
def job_stats():
    """One small row per job, for the Dashboard. A marker creator counts their own jobs; the other roles count all."""
    where, args = ("TRUE", []) if g.user["role"] == "Dashboard viewer" else _scope()
    with connect() as conn:
        rows = conn.execute(
            f"""SELECT j.pieces, j.pos, j.done, j.stage, j.mode, j.model, j.contracts, j.metrics, j.created_at,
                       coalesce(u.name, '') AS made_by, coalesce(u.factory, '') AS factory, coalesce(u.country, '') AS country
                FROM (SELECT user_id, pieces, done, stage, mode, model, contracts, metrics, created_at,
                             coalesce(json_array_length(state->'pos'), 0) AS pos FROM jobs WHERE {where}) j
                LEFT JOIN users u ON u.id = j.user_id""", args).fetchall()
    return jsonify(jobs=[{**r, "created_at": r["created_at"].isoformat()} for r in rows])


@bp.post("/api/jobs")
def create_job():
    data = request.get_json(force=True, silent=True) or {}
    values = _fields(data)
    with connect() as conn:
        row = conn.execute(
            """INSERT INTO jobs (user_id, mode, state, contracts, colors, model, pieces, stage, metrics)
               VALUES (%s, %s, %s::json, %s, %s, %s, %s, %s, %s::json) RETURNING id, rev""", [g.user["id"], *values, _metrics(data)]).fetchone()
        # A folder with this number can only be left over from an older database: its pictures are not this job's.
        shutil.rmtree(folder(row["id"]), ignore_errors=True)
    record("Jobs", "Started a new job", job_label(row["id"], values[2]))
    return jsonify(id=row["id"], rev=row["rev"]), 201


@bp.get("/api/jobs/<int:job_id>")
def get_job(job_id):
    where, args = _scope()
    with connect() as conn:
        row = conn.execute(f"SELECT id, mode, state, rev, contracts FROM jobs WHERE id = %s AND {where}", [job_id, *args]).fetchone()
    if not row:
        return jsonify(error="This job does not exist any more."), 404
    label = job_label(job_id, row.pop("contracts"))
    if request.args.get("for") == "download":   # the Download button of the jobs table only reads the job
        record("Downloads", "Downloaded a job from the jobs table", label)
    else:
        record("Jobs", "Opened the job", label)
    body = json.dumps({**row, "images": _image_keys(job_id)})   # not jsonify: it would sort the fields of the job
    return Response(body, mimetype="application/json")


@bp.put("/api/jobs/<int:job_id>")
def save_job(job_id):
    data = request.get_json(force=True, silent=True) or {}
    mode, text, *summary = _fields(data)
    metrics = _metrics(data)
    where, args = _scope()
    with connect() as conn:
        current = conn.execute(f"SELECT rev, state, mode = %s AND state::text = %s AS same FROM jobs WHERE id = %s AND {where} FOR UPDATE",
                               [mode, text, job_id, *args]).fetchone()
        if not current:
            return jsonify(error="This job does not exist any more."), 404
        if current["same"]:   # nothing new (a page refresh): the last change date stays
            if metrics and current["rev"] == data.get("rev"):   # a job from before the Dashboard had these numbers
                conn.execute("UPDATE jobs SET metrics = %s::json WHERE id = %s", [metrics, job_id])
            return jsonify(rev=current["rev"])
        if current["rev"] != data.get("rev"):
            return jsonify(error="This job was changed somewhere else. Open it again from Create job."), 409
        row = conn.execute(
            """UPDATE jobs SET mode = %s, state = %s::json, contracts = %s, colors = %s, model = %s, pieces = %s, stage = %s,
                      metrics = %s::json, rev = rev + 1, updated_at = now() WHERE id = %s RETURNING rev""", [mode, text, *summary, metrics, job_id]).fetchone()
        removed = _prune(job_id, data["state"])
    _log_changes(current["state"], data["state"], job_label(job_id, summary[0]), removed)
    return jsonify(rev=row["rev"])


@bp.patch("/api/jobs/<int:job_id>")
def mark_job(job_id):
    data = request.get_json(force=True, silent=True) or {}
    if not isinstance(data.get("done"), bool):
        raise BadJob("Nothing to change.")
    where, args = _scope()
    with connect() as conn:
        row = conn.execute(f"UPDATE jobs SET done = %s WHERE id = %s AND {where} RETURNING id, contracts", [data["done"], job_id, *args]).fetchone()
    if row:
        record("Jobs", "Finished the job" if data["done"] else "Put the job back in progress", job_label(job_id, row["contracts"]))
    return jsonify(ok=True) if row else (jsonify(error="This job does not exist any more."), 404)


@bp.delete("/api/jobs/<int:job_id>")
def delete_job(job_id):
    where, args = _scope()
    with connect() as conn:
        row = conn.execute(f"DELETE FROM jobs WHERE id = %s AND {where} RETURNING id, contracts", [job_id, *args]).fetchone()
    if not row:
        return jsonify(error="This job does not exist any more."), 404
    record("Jobs", "Deleted the job", job_label(job_id, row["contracts"]))
    shutil.rmtree(folder(job_id), ignore_errors=True)
    return jsonify(ok=True)


@bp.put("/api/jobs/<int:job_id>/images/<key>")
def save_image(job_id, key):
    if not IMAGE_KEY.fullmatch(key):
        raise BadJob("That is not a screenshot of a job.")
    if (request.content_length or 0) > MAX_IMAGE:
        raise BadJob("The screenshot is too large.")
    data = request.get_data()
    if len(data) > MAX_IMAGE or not image_type(data):
        raise BadJob("That file is not a screenshot.")
    where, args = _scope()
    with connect() as conn:
        job = conn.execute(f"SELECT contracts FROM jobs WHERE id = %s AND {where}", [job_id, *args]).fetchone()
        if not job:
            return jsonify(error="This job does not exist any more."), 404
    path = folder(job_id)
    new_file = not (path / key).exists()
    path.mkdir(parents=True, exist_ok=True)
    part = path / f".{uuid.uuid4().hex}.part"   # written fully first, then put in place
    try:
        part.write_bytes(data)
        os.replace(part, path / key)
    finally:
        part.unlink(missing_ok=True)
    if new_file:
        record("Uploads", f"Uploaded a {SHOTS[key.split('-')[0]]} screenshot", job_label(job_id, job["contracts"]))
    return jsonify(ok=True)


@bp.get("/api/jobs/<int:job_id>/images/<key>")
def get_image(job_id, key):
    if not IMAGE_KEY.fullmatch(key):
        raise BadJob("That is not a screenshot of a job.")
    where, args = _scope()
    with connect() as conn:
        found = conn.execute(f"SELECT 1 FROM jobs WHERE id = %s AND {where}", [job_id, *args]).fetchone()
    path = folder(job_id) / key
    if not found or not path.is_file():
        return jsonify(error="This screenshot does not exist."), 404
    data = path.read_bytes()
    return Response(data, mimetype=image_type(data) or "application/octet-stream", headers={"X-Content-Type-Options": "nosniff"})
