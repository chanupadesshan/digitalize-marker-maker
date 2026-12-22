"""Local web server for the marker making tool.  Run: python app.py"""
import os
import tempfile
import time
from functools import wraps
import uuid
from pathlib import Path

import psycopg
from flask import Flask, Response, abort, g, jsonify, redirect, request, send_from_directory, session

HERE = Path(__file__).parent
FRONTEND = HERE.parent / "frontend" / "dist"   # built by: cd frontend && npm run build


def load_env(path):
    """Read KEY=VALUE lines from .env (real environment variables win)."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


load_env(HERE / ".env")

from export_xlsx import build_workbook, layout  # noqa: E402
from sheets_xlsx import BadSheets, build_sheets  # noqa: E402
from nesting import nest, sample_pieces  # noqa: E402
from ocr_engines import read_image  # noqa: E402
from bom_vlm import extract_bom  # noqa: E402
from pattern_vlm import extract_pattern  # noqa: E402
from openrouter_vlm import check_po, configured, extract_po  # noqa: E402
from parse_po import parse_po  # noqa: E402
import activity  # noqa: E402
import chat  # noqa: E402
import db  # noqa: E402
import jobs  # noqa: E402
import lengths  # noqa: E402
import masters  # noqa: E402
import options  # noqa: E402
import spend  # noqa: E402
from marker_planner import plan_markers  # noqa: E402

PORT = int(os.environ.get("PORT", 3000))
# How many screenshots are read at the same time. The AI reader waits on the network, so 8 is fine;
# the offline OCR uses this computer's processor, so it is kept lower.
WORKERS = max(1, int(os.environ.get("WORKERS") or 8))
OCR_WORKERS = min(WORKERS, 2)

app = Flask(__name__)
# Sign-in. The cookie is signed with SECRET_KEY; without one, a new key is made at each start (everyone signs in again).
app.secret_key = os.environ.get("SECRET_KEY") or os.urandom(32)
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax", PERMANENT_SESSION_LIFETIME=30 * 24 * 3600)
# The first administrator is made from APP_USER / APP_PASSWORD when the users table is empty; after that
# users live in PostgreSQL (DATABASE_URL) and are managed on the User management page.
FAILED = {}   # ip -> (count, time of the last failure): 5 wrong tries lock that address for a minute
# One screenshot is at most about 10 MB; the Excel download of all sheets sends every screenshot at once.
app.config["MAX_CONTENT_LENGTH"] = 96 * 1024 * 1024


@app.before_request
def only_this_computer():
    """Only pages served from this computer may use the tool."""
    hosts = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
    origin = request.headers.get("Origin")
    if request.host not in hosts or (origin and origin.replace("http://", "") not in hosts):
        abort(403)


PUBLIC = ("/login", "/api/login", "/assets/")
# Roles: Administrator does everything; Marker creator makes jobs and markers; Dashboard viewer only looks at the dashboard.
JOB_ROLES = ("Administrator", "Marker creator")
# /api/users and /api/chat are checked by admin_only
ANY_ROLE_API = ("/api/me", "/api/logout", "/api/status", "/api/guide/", "/api/users", "/api/chat")


@app.before_request
def require_sign_in():
    if request.path.startswith(PUBLIC):
        return None
    uid = session.get("uid")
    if uid:
        try:
            g.user = db.get_active(uid)   # a deactivated or deleted user is signed out at once
        except psycopg.Error:
            return jsonify(error="The user database is not reachable."), 503
        if g.user:
            needs_jobs = request.path == "/nesting" or (request.path.startswith("/api/") and not request.path.startswith(ANY_ROLE_API))
            if request.method == "GET" and request.path in ("/api/jobs", "/api/jobs/stats"):   # read-only, for the Dashboard: every role
                needs_jobs = False
            if needs_jobs and g.user["role"] not in JOB_ROLES:
                if request.path.startswith("/api/"):
                    return jsonify(error="Your role cannot create jobs or markers."), 403
                return redirect("/")
            return None
        session.clear()
    if request.path.startswith("/api/"):
        return jsonify(error="Please sign in."), 401
    return redirect("/login")


app.register_blueprint(jobs.bp)   # saved jobs: /api/jobs


def admin_only(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if g.user["role"] != "Administrator":
            return jsonify(error="Only an administrator can do this."), 403
        return view(*args, **kwargs)
    return wrapped


def public_user(row):
    return {**row, "created_at": row["created_at"].isoformat(),
            "last_login": row["last_login"].isoformat() if row["last_login"] else None}


@app.post("/api/login")
def login():
    count, last = FAILED.get(request.remote_addr, (0, 0))
    if count >= 5 and time.time() - last < 60:
        return jsonify(error="Too many tries. Wait a minute and try again."), 429
    data = request.get_json(force=True, silent=True) or {}
    try:
        row = db.check_login(str(data.get("username", "")).strip(), str(data.get("password", "")))
    except psycopg.Error:
        return jsonify(error="The user database is not reachable."), 503
    if not row:
        activity.record("Sign in", "Tried to sign in with a wrong password",
                        user=db.find_by_username(str(data.get("username", "")).strip()))
        FAILED[request.remote_addr] = (count + 1 if time.time() - last < 60 else 1, time.time())
        return jsonify(error="Wrong username or password."), 401
    FAILED.pop(request.remote_addr, None)
    session.clear()
    session["uid"] = row["id"]
    session.permanent = bool(data.get("remember"))
    activity.record("Sign in", "Signed in", user=row)
    return jsonify(ok=True)


@app.get("/api/me")
def me():
    u = g.user
    return jsonify(user=u["username"], name=u["name"], role=u["role"], id=u["id"])


@app.get("/api/users")
@admin_only
def users_list():
    return jsonify(users=[public_user(u) for u in db.list_users()], roles=list(db.ROLES), factories=db.factories())


@app.post("/api/users")
@admin_only
def users_create():
    try:
        row = db.create_user(request.get_json(force=True, silent=True) or {})
    except db.BadUser as error:
        return jsonify(error=str(error)), 400
    activity.record("Users", f"Added user {row['name']} ({row['username']}) as {row['role']}")
    return jsonify(user=public_user(row)), 201


@app.patch("/api/users/<int:user_id>")
@admin_only
def users_update(user_id):
    data = body()
    before = next((u for u in db.list_users() if u["id"] == user_id), None)
    try:
        row = db.update_user(user_id, data, g.user["id"])
    except db.BadUser as error:
        return jsonify(error=str(error)), 400
    if row and before:
        changes = [f"{key} to {row[key] or 'empty'}" for key in ("username", "name", "email", "country", "factory", "role")
                   if row[key] != before[key]]
        if row["active"] != before["active"]:
            changes.append("activated" if row["active"] else "deactivated")
        if data.get("password"):
            changes.append("new password")
        if changes:
            activity.record("Users", f"Changed user {before['name']} ({before['username']}): {', '.join(changes)}")
    return (jsonify(user=public_user(row)) if row else (jsonify(error="No such user."), 404))


@app.delete("/api/users/<int:user_id>")
@admin_only
def users_delete(user_id):
    before = next((u for u in db.list_users() if u["id"] == user_id), None)
    try:
        found = db.delete_user(user_id, g.user["id"])
    except db.BadUser as error:
        return jsonify(error=str(error)), 400
    if found and before:
        activity.record("Users", f"Deleted user {before['name']} ({before['username']})")
    return (jsonify(ok=True) if found else (jsonify(error="No such user."), 404))


# Countries and factories (the Settings page). Every change answers with the whole list.
def masters_change(change, *args):
    before = masters.tree()
    try:
        change(*args)
    except masters.BadMaster as error:
        return jsonify(error=str(error)), 400
    after = masters.tree()
    for line in masters.describe(before, after):
        activity.record("Settings", line)
    return jsonify(countries=after)


def body():
    data = request.get_json(force=True, silent=True)
    return data if isinstance(data, dict) else {}


@app.get("/api/logs")
@admin_only
def logs_list():
    return jsonify(activity.page(request.args))


@app.get("/api/spend")
@admin_only
def spend_summary():
    return jsonify(spend.summary(request.args.get("period", "month")))


@app.get("/api/masters")
@admin_only
def masters_list():
    return jsonify(countries=masters.tree())


@app.post("/api/masters/countries")
@admin_only
def countries_create():
    return masters_change(masters.add_country, body())


@app.patch("/api/masters/countries/<int:country_id>")
@admin_only
def countries_update(country_id):
    return masters_change(masters.rename_country, country_id, body())


@app.delete("/api/masters/countries/<int:country_id>")
@admin_only
def countries_delete(country_id):
    return masters_change(masters.delete_country, country_id)


@app.post("/api/masters/factories")
@admin_only
def factories_create():
    return masters_change(masters.add_factory, body())


@app.patch("/api/masters/factories/<int:factory_id>")
@admin_only
def factories_update(factory_id):
    return masters_change(masters.rename_factory, factory_id, body())


@app.delete("/api/masters/factories/<int:factory_id>")
@admin_only
def factories_delete(factory_id):
    return masters_change(masters.delete_factory, factory_id)


@app.get("/api/masters/table-lengths")
@admin_only
def lengths_list():
    return jsonify(rows=lengths.listing())


@app.patch("/api/masters/table-lengths")
@admin_only
def lengths_update():
    data = body()
    fabric = str(data.get("fabric") or "").strip()
    if not lengths.known(fabric):
        return jsonify(error="That fabric is no longer in the list."), 404
    changed = lengths.save(fabric, data.get("length"), g.user["username"])
    if changed is None:
        return jsonify(error="Type the length in meters, a number above 0."), 400
    if changed:
        activity.record("Settings", f"Changed the table length of fabric {fabric} to {float(data['length']):g} m")
    return jsonify(rows=lengths.listing())


@app.delete("/api/masters/table-lengths")
@admin_only
def lengths_delete():
    fabric = str(body().get("fabric") or "").strip()
    if lengths.delete(fabric):
        activity.record("Settings", f"Deleted the saved table length of fabric {fabric}")
    return jsonify(rows=lengths.listing())


@app.post("/api/logout")
def logout():
    activity.record("Sign in", "Signed out")
    session.clear()
    return jsonify(ok=True)


@app.get("/login")
def login_page():
    try:
        if session.get("uid") and db.get_active(session["uid"]):
            return redirect("/")
    except psycopg.Error:
        pass
    return Response((FRONTEND / "login.html").read_bytes(), mimetype="text/html")


@app.after_request
def no_cache(response):
    response.headers["Cache-Control"] = "no-store"
    return response


def image_extension(data):
    if data[1:4] == b"PNG":
        return ".png"
    if data[:2] == b"\xff\xd8":
        return ".jpg"
    if data[:2] == b"BM":
        return ".bmp"
    return None


@app.get("/sheet.html")
def sheet_page():
    return Response((FRONTEND / "sheet.html").read_bytes(), mimetype="text/html")


@app.get("/")
def index():
    return Response((FRONTEND / "index.html").read_bytes(), mimetype="text/html")


@app.get("/assets/<path:name>")
def assets(name):
    return send_from_directory(FRONTEND / "assets", name)


@app.get("/api/guide/<name>")
def guide_image(name):
    """The screenshots of the User guide. Under /api, so only signed-in people see them: they show real POs."""
    return send_from_directory(HERE / "guide", name)


@app.get("/nesting")
def nesting_page():
    return Response((FRONTEND / "nesting.html").read_bytes(), mimetype="text/html")


@app.post("/api/nest")
def nest_marker():
    data = request.get_json(force=True)
    try:
        width = float(data["width"])
        spacing = float(data.get("spacing", 1))
        sizes = sorted({int(s) for s in data["sizes"]})
        rotations = (0, 180) if data.get("rotate180", True) else (0,)
        if not 50 <= width <= 400 or not 0 <= spacing <= 10:
            raise ValueError("Fabric width must be 50 to 400 cm and spacing 0 to 10 cm.")
        if not 1 <= len(sizes) <= 12 or not all(30 <= s <= 99 for s in sizes):
            raise ValueError("Choose 1 to 12 sizes.")
        return jsonify(nest(sample_pieces(sizes), width, spacing, rotations))
    except (KeyError, TypeError, ValueError, TimeoutError) as error:
        return jsonify(error=str(error) or "Invalid request."), 400


@app.get("/api/check-settings")
def check_settings():
    return jsonify(options.everything())


@app.patch("/api/masters/check-settings")
@admin_only
def check_settings_update():
    data = body()
    changed = options.save(data.get("name"), data.get("value"), g.user["username"])
    if changed is None:
        return jsonify(error="That is not a setting."), 400
    if changed:
        what = {"poCheck": "the PO check", "bomCheck": "BOM checking", "patCheck": "pattern details checking"}[data["name"]]
        activity.record("Settings", f"Set {what} to {data['value'].title()}")
    return jsonify(options.everything())


@app.get("/api/table-lengths")
def table_lengths():
    return jsonify(lengths=lengths.everything())


@app.post("/api/table-lengths")
def save_table_length():
    data = request.get_json(silent=True) or {}
    changed = lengths.save(data.get("fabric"), data.get("length"), g.user["username"])
    if changed is None:
        return jsonify(error="That is not a fabric and a length."), 400
    if changed:
        activity.record("Jobs", f"Set the table length of fabric {str(data['fabric']).strip()} to {float(data['length']):g} m")
    return jsonify(ok=True)


@app.post("/api/plan")
def auto_plan():
    """Creates the marker plan: ratios and plies for the fewest markers (see marker_planner.py)."""
    data = request.get_json(force=True)
    try:
        orders = [[int(q) for q in row] for row in data["orders"]]
        max_pcs = int(data["max_pcs"])
        seconds = float(data.get("seconds", 10))
        if not 1 <= len(orders) <= 12 or not all(1 <= len(row) <= 30 and len(row) == len(orders[0]) for row in orders):
            raise ValueError("Give 1 to 12 fabric-colors with the same sizes.")
        if not all(0 <= q <= 1_000_000 for row in orders for q in row):
            raise ValueError("Quantities must be 0 to 1,000,000.")
        if not 1 <= max_pcs <= 200 or not 1 <= seconds <= 60:
            raise ValueError("PCS per marker must be 1 to 200 and the time 1 to 60 seconds.")
        method = str(data.get("method", "order"))
        markers, finished, info = plan_markers(orders, max_pcs, seconds, method, split=data.get("split") is True)
        return jsonify(markers=markers, finished=finished, **info)
    except (KeyError, TypeError, ValueError) as error:
        return jsonify(error=str(error) or "Invalid request."), 400


def read_with_ai(kind, extract):
    """Saves the uploaded screenshot, reads it with the AI model and returns the result as JSON."""
    if not configured():
        what = {"BOM": "Reading a BOM", "PO check": "The second check"}.get(kind, "Reading pattern details")
        return jsonify(error=f"{what} needs the OpenRouter key in .env."), 400
    data = request.get_data()
    extension = image_extension(data)
    if not extension:
        return jsonify(error="Not a PNG, JPG or BMP image."), 400
    path = Path(tempfile.gettempdir()) / f"upload-{uuid.uuid4()}{extension}"
    path.write_bytes(data)
    try:
        with spend.reading(kind, g.user):
            return jsonify(extract(path))
    except Exception as error:
        return jsonify(error=str(error)), 400
    finally:
        path.unlink(missing_ok=True)


@app.post("/api/bom")
def read_bom():
    return read_with_ai("BOM", extract_bom)


@app.post("/api/pattern")
def read_pattern():
    return read_with_ai("Pattern details", extract_pattern)


@app.post("/api/check-po")
def check_po_again():
    """A PO screenshot read a second time, by another model, for the Check PO screen to compare line by line."""
    return read_with_ai("PO check", lambda path: {"orders": check_po(path)})


@app.get("/api/chat")
@admin_only
def chat_quota():
    return jsonify(chat.quota(g.user))


@app.post("/api/chat")
@admin_only
def chat_question():
    """One question to the chat. The messages so far come from the browser; the person comes from the sign-in."""
    if not configured():
        return jsonify(error="The chat needs the OpenRouter key in .env."), 400
    data = request.get_json(silent=True) or {}
    try:
        with spend.reading("Chat", g.user):
            return jsonify(chat.answer(g.user, data.get("messages"), data.get("job")))
    except chat.ChatError as error:
        return jsonify(error=str(error)), 400


@app.get("/api/status")
def status():
    return jsonify(reader="openrouter" if configured() else "ocr", workers=WORKERS if configured() else OCR_WORKERS)


@app.post("/api/read")
def read_po():
    data = request.get_data()
    extension = image_extension(data)
    if not extension:
        return jsonify(error="Not a PNG, JPG or BMP image."), 400
    path = Path(tempfile.gettempdir()) / f"po-{uuid.uuid4()}{extension}"
    path.write_bytes(data)
    try:
        # With an OpenRouter key the vision model reads the PO; otherwise the offline OCR does.
        with spend.reading("PO", g.user):
            return jsonify(extract_po(path) if configured() else parse_po(read_image(path)))
    except Exception as error:
        return jsonify(error=str(error)), 400
    finally:
        path.unlink(missing_ok=True)


@app.post("/api/preview")
def preview():
    data = request.get_json(force=True)
    return jsonify(rows=layout(data["groups"], data.get("approval")))


@app.post("/api/export")
def export():
    data = request.get_json(force=True)
    if not data.get("approval"):
        return jsonify(error="The table has not been approved."), 403
    activity.record("Downloads", "Downloaded the PO Excel file")
    return Response(build_workbook(data["groups"], data["approval"]),
                    mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="po-summary.xlsx"'})


@app.post("/api/sheets-xlsx")
def sheets_xlsx():
    """The sheet tabs as an Excel file: one worksheet per sheet sent."""
    data = request.get_json(force=True, silent=True) or {}
    try:
        body = build_sheets(data.get("sheets"))
    except BadSheets as error:
        return jsonify(error=str(error)), 400
    activity.record("Downloads", "Downloaded a marker sheets Excel file")
    return Response(body, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="sheets.xlsx"'})


def init_database():
    """Make the users and jobs tables; the database may still be starting, so try for a while."""
    for attempt in range(15):
        try:
            db.init(os.environ.get("APP_USER", "admin"), os.environ.get("APP_PASSWORD", ""))
            masters.init()
            activity.init()
            spend.init()
            lengths.init()
            options.init()
            return jobs.init()
        except (psycopg.Error, KeyError) as error:
            print(f"Waiting for the user database ({error.__class__.__name__}) ...")
            time.sleep(2)
    print("WARNING: the user database is not reachable; nobody can sign in until it is.")


init_database()

if __name__ == "__main__":
    print("Reading POs with:", "OpenRouter vision model (images are sent to OpenRouter)" if configured()
          else "offline OCR (no OPENROUTER_API_KEY in .env)")
    app.run(host=os.environ.get("HOST", "127.0.0.1"), port=PORT, threaded=True)
