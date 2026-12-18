"""The master tables: countries and their factories, in PostgreSQL. An administrator changes them on the Settings page.

A user row keeps the names of its country and factory, so a rename here is carried over to the users,
and a country or factory that is still in use cannot be deleted. See knowledge/factories.md.
"""
import psycopg

from db import connect

# What the tables hold the first time they are made. After that the database is the only list.
FIRST = {
    "Sri Lanka": ["CAL - Concord Apparel", "MGL - MG Apparel", "CML - Concord Manufacturing Pvt Ltd", "GLL - Guston Lanka Pvt Ltd"],
    "Bangladesh": ["Gava Pvt Ltd"],
    "Myanmar": ["GAN - Guston Amava Pvt Ltd", "Amava Pvt Ltd"],
}
SCHEMA = """
CREATE TABLE countries (
    id   SERIAL PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE UNIQUE INDEX countries_name_lower ON countries (lower(name));
CREATE TABLE factories (
    id         SERIAL PRIMARY KEY,
    country_id INTEGER NOT NULL REFERENCES countries(id) ON DELETE RESTRICT,
    name       TEXT NOT NULL
);
CREATE UNIQUE INDEX factories_name_lower ON factories (country_id, lower(name));
"""


class BadMaster(Exception):
    """The change is not acceptable; the message says why (shown to the person)."""


def init():
    """Make and fill the tables, once. Deleted rows do not come back on the next start."""
    with connect() as conn:
        if conn.execute("SELECT to_regclass('countries') AS t").fetchone()["t"]:
            return
        conn.execute(SCHEMA)
        for country, names in FIRST.items():
            cid = conn.execute("INSERT INTO countries (name) VALUES (%s) RETURNING id", (country,)).fetchone()["id"]
            for name in names:
                conn.execute("INSERT INTO factories (country_id, name) VALUES (%s, %s)", (cid, name))


def tree():
    """Every country with its factories, and how many users each one has."""
    with connect() as conn:
        countries = conn.execute(
            """SELECT c.id, c.name, (SELECT count(*) FROM users u WHERE u.country = c.name) AS users
               FROM countries c ORDER BY c.id""").fetchall()
        factories = conn.execute(
            """SELECT f.id, f.country_id, f.name,
                      (SELECT count(*) FROM users u WHERE u.factory = f.name AND u.country = c.name) AS users
               FROM factories f JOIN countries c ON c.id = f.country_id ORDER BY f.id""").fetchall()
    return [{**c, "factories": [f for f in factories if f["country_id"] == c["id"]]} for c in countries]


def describe(before, after):
    """What changed between two tree() results, in words, for the activity log."""
    def flat(tree):
        out = {}
        for c in tree:
            out["country", c["id"]] = c["name"]
            for f in c["factories"]:
                out["factory", f["id"]] = f["name"]
        return out
    old, new = flat(before), flat(after)
    lines = [f"Added {key[0]} {name}" for key, name in new.items() if key not in old]
    lines += [f"Deleted {key[0]} {name}" for key, name in old.items() if key not in new]
    lines += [f"Renamed {key[0]} {old[key]} to {name}" for key, name in new.items() if key in old and old[key] != name]
    return lines


def _name(data, what):
    name = " ".join(str(data.get("name") or "").replace("\x00", "").split())
    if not 1 <= len(name) <= 80:
        raise BadMaster(f"Enter the name of the {what} (up to 80 characters).")
    return name


def add_country(data):
    name = _name(data, "country")
    try:
        with connect() as conn:
            conn.execute("INSERT INTO countries (name) VALUES (%s)", (name,))
    except psycopg.errors.UniqueViolation:
        raise BadMaster(f"{name} is already in the list.") from None


def rename_country(country_id, data):
    name = _name(data, "country")
    try:
        with connect() as conn:
            old = conn.execute("SELECT name FROM countries WHERE id = %s FOR UPDATE", (country_id,)).fetchone()
            if not old:
                raise BadMaster("That country does not exist any more.")
            conn.execute("UPDATE countries SET name = %s WHERE id = %s", (name, country_id))
            conn.execute("UPDATE users SET country = %s WHERE country = %s", (name, old["name"]))
    except psycopg.errors.UniqueViolation:
        raise BadMaster(f"{name} is already in the list.") from None


def delete_country(country_id):
    with connect() as conn:
        row = conn.execute("SELECT name FROM countries WHERE id = %s FOR UPDATE", (country_id,)).fetchone()
        if not row:
            raise BadMaster("That country does not exist any more.")
        if conn.execute("SELECT 1 FROM factories WHERE country_id = %s", (country_id,)).fetchone():
            raise BadMaster(f"{row['name']} still has factories. Delete its factories first.")
        if conn.execute("SELECT 1 FROM users WHERE country = %s", (row["name"],)).fetchone():
            raise BadMaster(f"{row['name']} still has users. Move them in User management first.")
        conn.execute("DELETE FROM countries WHERE id = %s", (country_id,))


def add_factory(data):
    name = _name(data, "factory")
    try:
        with connect() as conn:
            conn.execute("INSERT INTO factories (country_id, name) VALUES (%s, %s)", (int(data.get("country_id")), name))
    except psycopg.errors.UniqueViolation:
        raise BadMaster(f"{name} is already in this country.") from None
    except (TypeError, ValueError, psycopg.errors.ForeignKeyViolation, psycopg.errors.NumericValueOutOfRange):
        raise BadMaster("That country does not exist any more.") from None


def _factory(conn, factory_id):
    row = conn.execute(
        """SELECT f.name, c.name AS country FROM factories f JOIN countries c ON c.id = f.country_id
           WHERE f.id = %s FOR UPDATE OF f""", (factory_id,)).fetchone()
    if not row:
        raise BadMaster("That factory does not exist any more.")
    return row


def rename_factory(factory_id, data):
    name = _name(data, "factory")
    try:
        with connect() as conn:
            old = _factory(conn, factory_id)
            conn.execute("UPDATE factories SET name = %s WHERE id = %s", (name, factory_id))
            conn.execute("UPDATE users SET factory = %s WHERE factory = %s AND country = %s", (name, old["name"], old["country"]))
    except psycopg.errors.UniqueViolation:
        raise BadMaster(f"{name} is already in this country.") from None


def delete_factory(factory_id):
    with connect() as conn:
        row = _factory(conn, factory_id)
        n = conn.execute("SELECT count(*) AS n FROM users WHERE factory = %s AND country = %s", (row["name"], row["country"])).fetchone()["n"]
        if n:
            who = "1 user is" if n == 1 else f"{n} users are"
            raise BadMaster(f"{who} in {row['name']}. Move them to another factory in User management first.")
        conn.execute("DELETE FROM factories WHERE id = %s", (factory_id,))
