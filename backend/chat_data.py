"""The chatbot's door to the database. It only reads. (Rules: knowledge/chatbot.md)

The AI cannot touch the database. It only asks one of the questions below (the tools in chat.py), and call()
answers it. Passwords are never read.

This file, from top to bottom:
    1. Small helpers
    2. Reading the database, and who may see what
    3. The questions about jobs, one function each
    3b. The questions only an administrator may ask: users, factories, settings, activity, AI spend
    4. call()
"""
import logging
import re

import spend
from db import connect


# ---------------------------------------------------------------- 1. small helpers

def to_number(value):
    """ "28" gives 28, "0.46" gives 0.46, and anything that is not a number gives 0."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0
    if number.is_integer():
        return int(number)
    return number


def one_line(value):
    """The BOM keeps two values of a cell on two lines: they become "R1832 / B-10325"."""
    lines = str(value or "").split("\n")
    return " / ".join(line.strip() for line in lines if line.strip())


def color_text(color):
    """{"code": "9900", "name": "Black"} gives "9900 Black"."""
    text = f"{color.get('code', '')} {color.get('name', '')}".strip()
    if text == "NOT USED NOT USED":
        return "NOT USED"
    return text


def size_order(code, name):
    """Puts sizes in the column order of the app, as the POs print them: C44 ... C64, D84 ... D124, C146 ... C156,
    and XS, S, M at the end."""
    number = to_number(code)
    is_word_size = number >= 900000                    # XS, S, M, XL ...
    letters = re.match("[A-Z]*", name).group()         # the letters in front: "C" of "C48"
    digits = re.search(r"\d+", name)
    if letters == "C" and digits and int(digits.group()) >= 100:
        letters = "D~"                                 # C146 and up come just after the D sizes
    return is_word_size, letters, number


# ---------------------------------------------------------------- 2. reading, and who may see what
#
#   Administrator      sees all jobs, and inside them
#   Marker creator     sees own jobs, and inside them
#   Dashboard viewer   sees the list of all jobs, but not inside

class NotAllowed(Exception):
    """The question cannot be answered. The message says why, and the person sees it."""


def read_database(sql, values):
    """Runs one question on the database and gives the rows."""
    with connect() as conn:
        conn.read_only = True   # the database itself refuses any change
        return conn.execute(sql, values).fetchall()


# The columns of one job, with the name and factory of the person who made it.
JOB_COLUMNS = """j.id, j.contracts, j.colors, j.model, j.pieces, j.stage, j.done, j.updated_at,
                 coalesce(u.name, '') AS made_by, coalesce(u.factory, '') AS factory"""
JOB_TABLES = "jobs j LEFT JOIN users u ON u.id = j.user_id"


def job_summary(job):
    """The short description of a job that every answer starts with."""
    return {
        "job": job["id"],
        "contracts": job["contracts"],
        "colors": job["colors"],
        "style": job["model"],
        "pieces": job["pieces"],
        "status": "Done" if job["done"] else job["stage"],
        "made_by": job["made_by"],
        "factory": job["factory"],
        "last_change": job["updated_at"].strftime("%Y-%m-%d %H:%M"),
    }


def open_job(user, job_id):
    """One job with all its data, but only if this person may open it."""
    if user["role"] not in ("Administrator", "Marker creator"):
        raise NotAllowed("Your role can see the list of jobs, but not what is inside a job.")

    number = to_number(job_id)
    if not isinstance(number, int) or not 0 < number < 2_000_000_000:
        raise NotAllowed("Give the job number.")

    rows = read_database(
        f"""SELECT {JOB_COLUMNS}, j.state, j.metrics FROM {JOB_TABLES}
            WHERE j.id = %(job)s AND (%(sees_all)s OR j.user_id = %(user)s)""",
        {"job": number, "sees_all": user["role"] == "Administrator", "user": user["id"]})

    if not rows:   # the same answer for someone else's job, so nobody learns that it exists
        raise NotAllowed(f"There is no job {number} that you can open.")
    return rows[0]


# ---------------------------------------------------------------- 3. the 5 questions

def list_jobs(user, search="", status="all"):
    """Which jobs are there? At most 20, the newest first."""
    values = {
        "sees_all": user["role"] in ("Administrator", "Dashboard viewer"),
        "user": user["id"],
        "search": str(search or "").strip()[:100],
        "done": {"done": True, "in progress": False}.get(status),   # None means both
    }
    # "found" is how many jobs match in total, also the ones after the first 20.
    rows = read_database(
        f"""SELECT {JOB_COLUMNS}, count(*) OVER () AS found FROM {JOB_TABLES}
            WHERE (%(sees_all)s OR j.user_id = %(user)s)
              AND (%(done)s::boolean IS NULL OR j.done = %(done)s)
              AND (%(search)s = '' OR strpos(lower(concat_ws(' | ',
                       j.contracts, j.colors, j.model, u.name, u.factory, j.id)), lower(%(search)s)) > 0)
            ORDER BY j.updated_at DESC LIMIT 20""",
        values)

    return {"jobs_found": rows[0]["found"] if rows else 0,
            "newest_first": [job_summary(row) for row in rows]}


def find_jobs(user, numbers):
    """The short description of each of these jobs, if this person may see it in the list. For the chat's cards."""
    numbers = [n for n in numbers if 0 < n < 2_000_000_000]
    if not numbers:
        return []
    rows = read_database(
        f"""SELECT {JOB_COLUMNS} FROM {JOB_TABLES}
            WHERE j.id = ANY(%(jobs)s) AND (%(sees_all)s OR j.user_id = %(user)s)""",
        {"jobs": numbers, "sees_all": user["role"] in ("Administrator", "Dashboard viewer"), "user": user["id"]})
    found = {row["id"]: job_summary(row) for row in rows}
    return [found[n] for n in numbers if n in found]   # in the order asked


def get_quantities(user, job_id):
    """How many pieces of every size?"""
    job = open_job(user, job_id)
    orders = []
    totals = {}   # size name -> pieces of all POs together
    codes = {}    # size name -> its code, to put the totals in order

    for po in job["state"].get("pos") or []:
        names = po.get("sizeNames") or {}           # {"48": "C48"}
        rows = []
        for code, value in (po.get("sizes") or {}).items():
            quantity = to_number(value)
            if quantity:
                rows.append((code, str(names.get(code) or code), quantity))
        rows.sort(key=lambda row: size_order(row[0], row[1]))

        sizes = {}
        for code, name, quantity in rows:
            sizes[name] = quantity
            codes[name] = code
            totals[name] = totals.get(name, 0) + quantity

        order = {"contract": po.get("contract"), "color": po.get("color"), "style": po.get("model"),
                 "fabric_quality": po.get("quality"), "sizes": sizes, "pieces": sum(sizes.values())}
        if po.get("statedTotal") and to_number(po["statedTotal"]) != order["pieces"]:
            order["total_printed_on_po"] = po["statedTotal"]
        if po.get("warnings"):
            order["warnings"] = po["warnings"]
        orders.append(order)

    names_in_order = sorted(totals, key=lambda name: size_order(codes[name], name))
    return {**job_summary(job),
            "po_table_approved": bool(job["state"].get("approval")),
            "purchase_orders": orders,
            "total_by_size": {name: totals[name] for name in names_in_order},
            "most_ordered_size": max(names_in_order, key=totals.get, default=None),
            "total_pieces": sum(totals.values())}


def get_fabrics(user, job_id):
    """Which fabrics does the BOM ask for?"""
    job = open_job(user, job_id)
    boms = []

    for bom in job["state"].get("boms") or []:
        garment_colors = [color_text(color) for color in bom.get("colors") or []]
        fabrics = []
        for section in bom.get("sections") or []:
            for line in section.get("rows") or []:
                fabric_colors = [color_text(cell) for cell in line.get("cells") or []]
                fabrics.append({
                    "section": section.get("name"),
                    "fabric": one_line(line.get("devNo")),
                    "placement": one_line(line.get("placement")),
                    "description": one_line(line.get("description")),
                    "quantity_per_piece": line.get("qty"),
                    # which fabric color goes with which garment color
                    "fabric_color_per_garment_color": dict(zip(garment_colors, fabric_colors)),
                })
        boms.append({"bom": bom.get("name"), "garment_colors": garment_colors, "fabrics": fabrics})

    return {**job_summary(job), "bom_approved": bool(job["state"].get("bomApproval")), "boms": boms}


def get_pattern_details(user, job_id):
    """Which pattern is cut from which fabric?"""
    job = open_job(user, job_id)
    sheets = []
    for sheet in job["state"].get("pats") or []:
        sheets.append({"name": sheet.get("name"), "columns": sheet.get("headers"), "rows": sheet.get("rows")})
    return {**job_summary(job), "pattern_details": sheets}


def get_marker_results(user, job_id):
    """What do the marker sheets cut? These numbers were saved with the job by the page."""
    job = open_job(user, job_id)
    if not job["metrics"]:
        return {**job_summary(job), "note": "The marker sheets of this job are not worked out yet. "
                                            "Finish the PO, BOM and pattern checks, then open the job."}
    fabrics = []
    for fabric in job["metrics"].get("fabrics") or []:
        cut = to_number(fabric.get("cut"))

        # Meters per piece is right only when every marker has its length typed.
        meters = "marker length not typed"
        if cut and to_number(fabric.get("usedCut")) == cut:
            meters = round(fabric["used"] / cut, 3)

        efficiency = "not typed"
        if fabric.get("effCut"):
            efficiency = fabric.get("eff")

        fabrics.append({
            "sheet": fabric.get("sheet"),
            "fabric": fabric.get("fabric"),
            "order_pieces": fabric.get("order"),
            "cut_pieces": cut,
            "markers": fabric.get("markers"),
            "plies": fabric.get("plies"),
            "pieces_not_planned": fabric.get("left"),
            "pieces_over_cut": fabric.get("over"),
            "bom_meters_per_piece": fabric.get("bom"),
            "marker_meters_per_piece": meters,
            "marker_efficiency_percent": efficiency,
        })

    return {**job_summary(job), "fabrics": fabrics, "problems": job["metrics"].get("issues") or []}


# ---------------------------------------------------------------- 3b. for an administrator

def admin_only(user):
    if user["role"] != "Administrator":
        raise NotAllowed("Only an administrator can see this.")


def get_users(user):
    """Who has an account in the app? (Not all the company's employees: the app does not know them.)"""
    admin_only(user)
    rows = read_database(
        """SELECT name, username, email, role, factory, country, active,
                  to_char(last_login, 'YYYY-MM-DD HH24:MI') AS last_sign_in
           FROM users ORDER BY lower(name)""", {})
    by_role = {}
    for row in rows:
        by_role[row["role"]] = by_role.get(row["role"], 0) + 1
    return {"accounts": len(rows), "by_role": by_role, "users": rows[:200]}


def get_company_setup(user):
    """Countries and factories, the saved table lengths and the checking settings."""
    admin_only(user)
    countries = {}
    for row in read_database("""SELECT c.name AS country, f.name AS factory
                                FROM countries c LEFT JOIN factories f ON f.country_id = c.id
                                ORDER BY c.name, f.name""", {}):
        factories = countries.setdefault(row["country"], [])
        if row["factory"]:
            factories.append(row["factory"])
    lengths = read_database("SELECT fabric, length::float AS meters FROM fabric_table_lengths ORDER BY fabric", {})
    settings = read_database("SELECT name, value FROM app_options ORDER BY name", {})
    return {"factories_by_country": countries, "table_lengths": lengths,
            "changed_settings": {row["name"]: row["value"] for row in settings}}


def get_activity(user, search=""):
    """Who did what, the newest first. At most 30 lines."""
    admin_only(user)
    rows = read_database(
        """SELECT to_char(created_at, 'YYYY-MM-DD HH24:MI') AS at, name, kind, action, job FROM activity_log
           WHERE %(search)s = '' OR strpos(lower(concat_ws(' | ', name, username, kind, action, job)),
                                           lower(%(search)s)) > 0
           ORDER BY created_at DESC, id DESC LIMIT 30""",
        {"search": str(search or "").strip()[:100]})
    return {"newest_first": rows}


def get_ai_spend(user, period="month"):
    """What the AI cost in US dollars, per user. period: month, last-month, 7, 30 or all."""
    admin_only(user)
    people = [{"name": p["name"], "total_usd": round(p["total"], 6), "po_usd": round(p["po"], 6),
               "bom_usd": round(p["bom"], 6), "pattern_usd": round(p["pattern"], 6), "chat_usd": round(p["chat"], 6),
               "screenshots": p["screenshots"], "chat_questions": p["chat_n"]}
              for p in spend.summary(period)["users"]]
    return {"period": period, "total_usd": round(sum(p["total_usd"] for p in people), 6), "users": people}


# ---------------------------------------------------------------- 4. answering

ONE_JOB_QUESTIONS = {
    "get_quantities": get_quantities,
    "get_fabrics": get_fabrics,
    "get_pattern_details": get_pattern_details,
    "get_marker_results": get_marker_results,
}


def call(user, name, arguments):
    """Answers one question. It never crashes: a problem comes back as {"error": "..."}.

    user       the signed-in person, taken from the sign-in and never from the chat
    name       the question, one of the tools in chat.py
    arguments  what the AI filled in, such as {"job_id": 27}
    """
    try:
        if name == "list_jobs":
            return list_jobs(user, arguments.get("search", ""), arguments.get("status", "all"))
        if name in ONE_JOB_QUESTIONS:
            return ONE_JOB_QUESTIONS[name](user, arguments.get("job_id"))
        if name == "get_users":
            return get_users(user)
        if name == "get_company_setup":
            return get_company_setup(user)
        if name == "get_activity":
            return get_activity(user, arguments.get("search", ""))
        if name == "get_ai_spend":
            return get_ai_spend(user, arguments.get("period", "month"))
        return {"error": "There is no such function."}

    except NotAllowed as error:
        return {"error": str(error)}
    except Exception:
        logging.getLogger(__name__).exception("chat data: %s failed", name)
        return {"error": "The data could not be read."}
