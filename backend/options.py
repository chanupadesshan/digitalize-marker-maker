"""How checking works, set by an administrator on the Settings page and the same for everyone.

One row per setting in PostgreSQL; a setting with no row has its first choice. See knowledge/workflow.md.
"""
from db import connect

SCHEMA = """
CREATE TABLE IF NOT EXISTS app_options (
    name       TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
"""
# The first choice is the one in force until somebody changes it.
CHOICES = {
    "poCheck": ("manual", "auto"),   # the Check PO popup: confirm every PO, or tick the matching ones by themselves
    "bomCheck": ("on", "off"),       # a person approves the BOMs before going on
    "patCheck": ("on", "off"),       # the same for the pattern details
}


def init():
    with connect() as conn:
        conn.execute(SCHEMA)


def everything():
    with connect() as conn:
        saved = {r["name"]: r["value"] for r in conn.execute("SELECT name, value FROM app_options").fetchall()}
    return {name: saved[name] if saved.get(name) in choices else choices[0] for name, choices in CHOICES.items()}


def save(name, value, username):
    """True when it changed, False when it was that already, None when there is no such setting or choice."""
    if not isinstance(name, str) or name not in CHOICES or value not in CHOICES[name]:
        return None
    if everything()[name] == value:
        return False
    with connect() as conn:
        conn.execute(
            """INSERT INTO app_options (name, value, updated_by) VALUES (%s, %s, %s)
               ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()""",
            (name, value, username))
    return True
