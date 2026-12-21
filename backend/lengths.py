"""The table length last used for each fabric-color, in PostgreSQL, so that a sheet can fill it in next time.

One row per fabric-color (for example 1811-3300), shared by all users. The last length typed wins, so a wrong
one is put right by typing the correct one. See knowledge/marker-making-process.md.
"""
import math
import re

from db import connect

SCHEMA = """
CREATE TABLE IF NOT EXISTS fabric_table_lengths (
    fabric     TEXT PRIMARY KEY,
    length     NUMERIC(7, 2) NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
"""
FABRIC = re.compile(r"[\w./ -]{1,40}")
LONGEST = 1000  # meters; anything longer is a typing mistake


def init():
    with connect() as conn:
        conn.execute(SCHEMA)


def everything():
    with connect() as conn:
        rows = conn.execute("SELECT fabric, length::float AS length FROM fabric_table_lengths").fetchall()
    return {r["fabric"]: r["length"] for r in rows}


def listing():
    """Every remembered length with who typed it last, for the Settings page."""
    with connect() as conn:
        rows = conn.execute(
            """SELECT t.fabric, t.length::float AS length, coalesce(u.name, t.updated_by) AS changed_by, t.updated_at
               FROM fabric_table_lengths t LEFT JOIN users u ON u.username = t.updated_by
               ORDER BY lower(t.fabric)""").fetchall()
    return [{**r, "updated_at": r["updated_at"].isoformat()} for r in rows]


def known(fabric):
    with connect() as conn:
        return conn.execute("SELECT 1 FROM fabric_table_lengths WHERE fabric = %s", (str(fabric or "").strip(),)).fetchone() is not None


def delete(fabric):
    """True when there was one to delete."""
    with connect() as conn:
        row = conn.execute("DELETE FROM fabric_table_lengths WHERE fabric = %s RETURNING fabric",
                           (str(fabric or "").strip(),)).fetchone()
    return row is not None


def save(fabric, length, username):
    """Remembers the length. True when it is new or different; None when what was sent cannot be used."""
    fabric = str(fabric or "").strip()
    try:
        length = round(float(length), 2)
    except (TypeError, ValueError):
        return None
    if not FABRIC.fullmatch(fabric) or not math.isfinite(length) or not 0 < length <= LONGEST:
        return None
    with connect() as conn:
        row = conn.execute(
            """INSERT INTO fabric_table_lengths (fabric, length, updated_by) VALUES (%s, %s, %s)
               ON CONFLICT (fabric) DO UPDATE SET length = EXCLUDED.length, updated_by = EXCLUDED.updated_by, updated_at = now()
               WHERE fabric_table_lengths.length <> EXCLUDED.length
               RETURNING fabric""", (fabric, length, username)).fetchone()
    return row is not None
