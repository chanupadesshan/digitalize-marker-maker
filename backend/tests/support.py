"""Loads the app for the tests, with no database and no AI key: nothing outside the test is read, written or sent."""
import os
import sys
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

ADMIN = {"id": 1, "username": "admin", "name": "Admin", "role": "Administrator"}
HOST = {"base_url": "http://localhost:3000"}   # the app answers only to this address


def load_app():
    """The app module. Starting it would make the database tables, so those steps are skipped."""
    import activity
    import db
    import jobs
    import lengths
    import masters
    import options
    import spend

    patches = [mock.patch.object(module, "init") for module in (db, masters, activity, spend, lengths, options, jobs)]
    for patch in patches:
        patch.start()
    try:
        import app
    finally:
        for patch in patches:
            patch.stop()
    os.environ.pop("OPENROUTER_API_KEY", None)   # a test must never call the AI with the real key
    return app
