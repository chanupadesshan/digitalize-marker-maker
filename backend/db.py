"""PostgreSQL access for user accounts. DATABASE_URL in .env points at the database."""
import os
import re
import threading

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from werkzeug.security import check_password_hash, generate_password_hash

ROLES = ("Administrator", "Dashboard viewer", "Marker creator")
SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            SERIAL PRIMARY KEY,
    username      TEXT NOT NULL,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL DEFAULT '',
    role          TEXT NOT NULL DEFAULT 'Marker creator',
    password_hash TEXT NOT NULL,
    active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login    TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users (lower(username));
ALTER TABLE users ADD COLUMN IF NOT EXISTS factory TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT '';
-- Sessions that pressed Sign out. The sign-in is a cookie in the browser: without this list a copy of it would keep working.
CREATE TABLE IF NOT EXISTS signed_out (sid TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now());
"""
PUBLIC = "id, username, name, email, factory, country, role, active, created_at, last_login"


class BadUser(Exception):
    """The user data is not acceptable; the message says why (shown to the person)."""


MAX_CONNECTIONS = 10   # open at the same time; each is held only while its queries run
WAIT = 5               # seconds to wait for a connection before the database counts as not reachable
_pool = None
_pool_lock = threading.Lock()


def _reset(conn):
    """Run when a connection goes back to the pool: the next user gets it as new."""
    conn.read_only = None   # the chat sets it (chat_data.py)


def _get_pool():
    """The open connections, kept for reuse: making a new one for every query is slow. Made at the first use."""
    global _pool
    with _pool_lock:
        if _pool is None:
            _pool = ConnectionPool(
                os.environ["DATABASE_URL"], kwargs={"row_factory": dict_row, "connect_timeout": WAIT},
                min_size=1, max_size=MAX_CONNECTIONS, timeout=WAIT, open=True, reset=_reset,
                check=ConnectionPool.check_connection)   # one the database has dropped (a restart) is replaced
    return _pool


def connect():
    """`with connect() as conn:` lends a connection: committed at the end, rolled back after an error."""
    return _get_pool().connection()


def init(seed_username, seed_password):
    """Create the table, and the first administrator when there are no users yet."""
    with connect() as conn:
        conn.execute(SCHEMA)
        # Roles used to be Planner / Reviewer / Viewer.
        conn.execute("UPDATE users SET role = 'Marker creator' WHERE role = 'Planner'")
        conn.execute("UPDATE users SET role = 'Dashboard viewer' WHERE role IN ('Viewer', 'Reviewer')")
        if conn.execute("SELECT count(*) AS n FROM users").fetchone()["n"] == 0:
            # No default password: without APP_PASSWORD there would be an administrator anyone could guess.
            if not seed_password:
                print("WARNING: there are no users and APP_PASSWORD is not set, so no administrator was made. "
                      "Set APP_PASSWORD in backend/.env and start the app again.", flush=True)
                return
            conn.execute(
                "INSERT INTO users (username, name, email, role, password_hash) VALUES (%s, %s, '', 'Administrator', %s)",
                (seed_username, seed_username.title(), generate_password_hash(seed_password)))


# Checked for a name that does not exist, so that it takes as long as for one that does. Made once, at the start:
# making it at each try took as long again, and told the two apart.
_NO_USER_HASH = generate_password_hash("no such user")


def check_login(username, password):
    """The user row when the name and password are right and the account is active, else None."""
    with connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE lower(username) = lower(%s)", (username,)).fetchone()
        ok = check_password_hash(row["password_hash"] if row else _NO_USER_HASH, password)
        if not (row and ok and row["active"]):
            return None
        conn.execute("UPDATE users SET last_login = now() WHERE id = %s", (row["id"],))
        return row


def find_by_username(username):
    with connect() as conn:
        return conn.execute(f"SELECT {PUBLIC} FROM users WHERE lower(username) = lower(%s)", (username,)).fetchone()


def get_active(user_id, sid=None):
    """The user, unless deactivated, or the session `sid` has signed out."""
    with connect() as conn:
        # with the password hash, for app.signed_in_user to see that the password is still the same
        return conn.execute(f"SELECT {PUBLIC}, password_hash FROM users WHERE id = %s AND active"
                            " AND NOT EXISTS (SELECT 1 FROM signed_out WHERE sid = %s)", (user_id, sid)).fetchone()


def sign_out(sid):
    with connect() as conn:
        conn.execute("DELETE FROM signed_out WHERE at < now() - interval '31 days'")   # no cookie lives longer than 30
        conn.execute("INSERT INTO signed_out (sid) VALUES (%s) ON CONFLICT DO NOTHING", (sid,))


def list_users():
    with connect() as conn:
        return conn.execute(f"SELECT {PUBLIC} FROM users ORDER BY lower(username)").fetchall()


def factories():
    """Country -> the names of its factories, from the master tables (masters.py). What a user can belong to."""
    with connect() as conn:
        rows = conn.execute("""SELECT c.name AS country, f.name AS factory FROM countries c
                               LEFT JOIN factories f ON f.country_id = c.id ORDER BY c.id, f.id""").fetchall()
    out = {}
    for row in rows:
        out.setdefault(row["country"], [])
        if row["factory"]:
            out[row["country"]].append(row["factory"])
    return out


def _clean(data, creating):
    out = {}
    if creating or "username" in data:
        username = str(data.get("username", "")).strip()
        if not re.fullmatch(r"[A-Za-z0-9._-]{3,40}", username):
            raise BadUser("Username must be 3 to 40 letters, numbers, dots, dashes or underscores.")
        out["username"] = username
    if creating or "name" in data:
        name = str(data.get("name", "")).strip()
        if not 1 <= len(name) <= 80:
            raise BadUser("Enter the user's name (up to 80 characters).")
        out["name"] = name
    if "email" in data:
        email = str(data.get("email", "")).strip()
        if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise BadUser("That email address does not look right.")
        out["email"] = email
    # Required for a new user. Users made before these fields existed can still be edited with them empty.
    if creating or "factory" in data or "country" in data:
        country, factory = str(data.get("country") or ""), str(data.get("factory") or "")
        if creating or country or factory:
            known = factories()
            if country not in known:
                raise BadUser("Choose the user's country.")
            if factory not in known[country]:
                raise BadUser("Choose the user's factory.")
        out["country"], out["factory"] = country, factory
    if creating or "role" in data:
        if data.get("role") not in ROLES:
            raise BadUser("Choose a role: " + ", ".join(ROLES) + ".")
        out["role"] = data["role"]
    if "active" in data:
        out["active"] = bool(data["active"])
    password = data.get("password")
    if creating or password:
        if not isinstance(password, str) or len(password) < 8:
            raise BadUser("The password needs at least 8 characters.")
        out["password_hash"] = generate_password_hash(password)
    return out


def _admins_left(conn, excluding_id):
    return conn.execute("SELECT count(*) AS n FROM users WHERE role = 'Administrator' AND active AND id <> %s",
                        (excluding_id,)).fetchone()["n"]


def create_user(data):
    fields = _clean(data, True)
    try:
        with connect() as conn:
            cols = ", ".join(fields)
            return conn.execute(f"INSERT INTO users ({cols}) VALUES ({', '.join(['%s'] * len(fields))}) RETURNING {PUBLIC}",
                                list(fields.values())).fetchone()
    except psycopg.errors.UniqueViolation:
        raise BadUser("That username is already taken.") from None


def update_user(user_id, data, acting_id):
    fields = _clean(data, False)
    if not fields:
        raise BadUser("Nothing to change.")
    try:
        with connect() as conn:
            current = conn.execute("SELECT role, active FROM users WHERE id = %s", (user_id,)).fetchone()
            if not current:
                return None
            loses_admin = current["role"] == "Administrator" and current["active"] and (
                fields.get("role", "Administrator") != "Administrator" or fields.get("active", True) is False)
            if loses_admin and (user_id == acting_id or _admins_left(conn, user_id) == 0):
                raise BadUser("You cannot remove your own administrator access, and there must be one active administrator left.")
            sets = ", ".join(f"{k} = %s" for k in fields)
            return conn.execute(f"UPDATE users SET {sets} WHERE id = %s RETURNING {PUBLIC}", [*fields.values(), user_id]).fetchone()
    except psycopg.errors.UniqueViolation:
        raise BadUser("That username is already taken.") from None


def delete_user(user_id, acting_id):
    with connect() as conn:
        row = conn.execute("SELECT role, active FROM users WHERE id = %s", (user_id,)).fetchone()
        if not row:
            return False
        if user_id == acting_id:
            raise BadUser("You cannot delete your own account.")
        if row["role"] == "Administrator" and row["active"] and _admins_left(conn, user_id) == 0:
            raise BadUser("There must be one active administrator left.")
        conn.execute("DELETE FROM users WHERE id = %s", (user_id,))
        return True
