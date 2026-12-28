"""Sign-in, chat, AI reading and bad requests."""
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

import support

app = support.load_app()

import activity  # noqa: E402
import chat  # noqa: E402
import chat_data  # noqa: E402
import db  # noqa: E402
import lengths  # noqa: E402
import masters  # noqa: E402
import openrouter_vlm  # noqa: E402


class SignInLock(unittest.TestCase):
    def setUp(self):
        app.FAILED.clear()
        for patch in (mock.patch.object(db, "check_login", lambda name, password: {"id": 2} if password == "right" else None),
                      mock.patch.object(db, "find_by_username", lambda name: None),
                      mock.patch.object(activity, "record"),
                      mock.patch.dict("os.environ", {"TRUST_PROXY": "1"})):
            patch.start()
            self.addCleanup(patch.stop)

    def sign_in(self, name, password="wrong", address="10.0.0.5"):
        return app.app.test_client().post("/api/login", json={"username": name, "password": password},
                                          headers={"X-Real-IP": address}, **support.HOST).status_code

    def test_five_wrong_tries_lock_that_name(self):
        self.assertEqual([self.sign_in("nimal") for _ in range(5)], [401] * 5)
        self.assertEqual(self.sign_in("nimal", "right"), 429)
        self.assertEqual(self.sign_in("NIMAL", "right"), 429)

    def test_one_persons_mistakes_do_not_lock_others_at_the_same_address(self):
        for _ in range(6):
            self.sign_in("nimal")
        self.assertEqual(self.sign_in("kamala", "right"), 200)

    def test_one_address_cannot_try_name_after_name(self):
        for n in range(app.TRIES_PER_ADDRESS):
            self.sign_in(f"name{n}")
        self.assertEqual(self.sign_in("kamala", "right"), 429)
        self.assertEqual(self.sign_in("kamala", "right", address="10.0.0.6"), 200)

    def test_the_lock_ends_after_a_minute(self):
        for _ in range(5):
            self.sign_in("nimal")
        later = time.time() + app.LOCK_SECONDS + 1
        with mock.patch("app.time.time", return_value=later):
            self.assertEqual(self.sign_in("nimal", "right"), 200)

    def test_the_address_header_is_ignored_without_a_proxy(self):
        with mock.patch.dict("os.environ", {"TRUST_PROXY": ""}):
            for n in range(5):
                self.sign_in("nimal", address=f"10.0.1.{n}")   # a made-up new address each time
            self.assertEqual(self.sign_in("nimal", address="10.0.1.99"), 429)


class UnknownName(unittest.TestCase):
    def test_no_password_hash_is_made_during_the_check(self):
        """Making one took as long as checking it, so an unknown name took twice as long as a known one."""
        conn = mock.MagicMock()
        conn.__enter__.return_value.execute.return_value.fetchone.return_value = None
        with mock.patch.object(db, "connect", return_value=conn), \
                mock.patch.object(db, "generate_password_hash", side_effect=AssertionError("made a new hash")):
            self.assertIsNone(db.check_login("nobody", "password"))


class ChatSendsOnlyWhatWasAskedFor(unittest.TestCase):
    def sent(self, question):
        with mock.patch.object(chat_data, "call", return_value={}) as call:
            chat.facts(support.ADMIN, None, question)
        return {c.args[1] for c in call.call_args_list} - {"list_jobs"}

    def test_words_inside_other_words_ask_for_nothing(self):
        for question in ("how much elastic does job 3 need", "how many steam tunnel pieces",
                         "what is the whole quantity", "which fabric lasts longest", "show the costume pattern"):
            with self.subTest(question):
                self.assertEqual(self.sent(question), set())

    def test_the_words_themselves_still_do(self):
        for question, wanted in (("how many users are there", "get_users"), ("who made job 3", "get_users"),
                                 ("is anyone signed in", "get_users"), ("list the factories", "get_company_setup"),
                                 ("what are the table lengths", "get_company_setup"), ("show the logs", "get_activity"),
                                 ("what happened yesterday", "get_activity"), ("how much did we spend", "get_ai_spend"),
                                 ("what is it costing", "get_ai_spend")):
            with self.subTest(question):
                self.assertIn(wanted, self.sent(question))


class SlowAI(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.picture = Path(folder.name, "po.png")
        self.picture.write_bytes(b"\x89PNG")
        for patch in (mock.patch.dict("os.environ", {"OPENROUTER_API_KEY": "test-not-a-key"}),
                      mock.patch.object(openrouter_vlm.time, "sleep")):
            patch.start()
            self.addCleanup(patch.stop)

    def read(self, *answers):
        with mock.patch.object(urllib.request, "urlopen", side_effect=answers) as urlopen:
            try:
                return openrouter_vlm.call_model(self.picture), urlopen.call_count
            except RuntimeError as error:
                return str(error), urlopen.call_count

    def test_a_timeout_is_tried_once_more(self):
        reply = mock.MagicMock()
        reply.__enter__.return_value.read.return_value = b'{"choices": [{"message": {"content": "read"}}]}'
        self.assertEqual(self.read(TimeoutError("timed out"), reply), ("read", 2))

    def test_two_timeouts_give_up_with_a_clear_message(self):
        message, tries = self.read(*[TimeoutError("timed out")] * 4)
        self.assertEqual(tries, 2)
        self.assertIn("too long", message)

    def test_a_cut_connection_is_tried_four_times(self):
        message, tries = self.read(*[ConnectionResetError("reset")] * 4)
        self.assertEqual(tries, 4)
        self.assertIn("Could not reach OpenRouter", message)


class BadRequests(unittest.TestCase):
    """What is not the expected data gets an answer that says so, never a server error."""

    def setUp(self):
        app.FAILED.clear()
        empty = mock.MagicMock()   # an empty database, for the requests that get as far as asking it
        empty.__enter__.return_value.execute.return_value.fetchone.return_value = None
        for patch in (mock.patch.object(db, "connect", return_value=empty),
                      mock.patch.object(db, "get_active", return_value=support.ADMIN),
                      mock.patch.object(db, "check_login", return_value=None),
                      mock.patch.object(db, "find_by_username", return_value=None),
                      mock.patch.object(db, "list_users", return_value=[]),
                      mock.patch.object(masters, "tree", return_value=[]),
                      mock.patch.object(lengths, "known", return_value=False),
                      mock.patch.object(lengths, "delete", return_value=False),
                      mock.patch.object(lengths, "listing", return_value=[]),
                      mock.patch.object(activity, "record")):
            patch.start()
            self.addCleanup(patch.stop)
        self.client = app.app.test_client()
        with self.client.session_transaction(**support.HOST) as session:
            session["uid"] = 1
            session["sid"] = "a-session"
            session["stamp"] = app.password_stamp("")

    def test_no_server_errors(self):
        skipped = {"/api/read", "/api/bom", "/api/pattern", "/api/check-po", "/api/logout"}   # these take no JSON
        bodies = ({}, [1], "text", {"name": [], "value": []}, {"groups": 5, "approval": "yes"},
                  {"groups": [{}], "approval": {"at": "today"}})
        for rule in app.app.url_map.iter_rules():
            url = rule.rule.replace("<int:user_id>", "1").replace("<int:country_id>", "1") \
                .replace("<int:factory_id>", "1").replace("<int:job_id>", "1").replace("<key>", "po-1")
            for method in sorted(rule.methods & {"POST", "PUT", "PATCH"}):
                if url in skipped:
                    continue
                for body in bodies:
                    with self.subTest(method=method, url=url, body=body):
                        reply = self.client.open(url, method=method, json=body, **support.HOST)
                        self.assertLess(reply.status_code, 500)

    def test_a_good_po_table_is_still_accepted(self):
        groups = [{"caption": "PO", "sizes": [48, 50], "rows": [{"contract": "355800", "color": "8699", "sizes": {"48": 10}}]}]
        self.assertEqual(self.client.post("/api/preview", json={"groups": groups}, **support.HOST).status_code, 200)
        reply = self.client.post("/api/export", json={"groups": groups, "approval": {"at": "today"}}, **support.HOST)
        self.assertEqual(reply.status_code, 200)


class NewPassword(unittest.TestCase):
    def test_a_new_password_signs_out_other_sessions(self):
        app.FAILED.clear()
        stored = {"hash": "first"}
        user = dict(support.ADMIN)
        with mock.patch.object(db, "check_login", lambda name, password: {**user, "password_hash": stored["hash"]}), \
                mock.patch.object(db, "get_active", lambda uid, sid=None: {**user, "password_hash": stored["hash"]}), \
                mock.patch.object(activity, "record"):
            client = app.app.test_client()
            client.post("/api/login", json={"username": "admin", "password": "x"}, **support.HOST)
            self.assertEqual(client.get("/api/me", **support.HOST).status_code, 200)
            self.assertNotIn("password_hash", client.get("/api/me", **support.HOST).get_json())
            stored["hash"] = "second"
            self.assertEqual(client.get("/api/me", **support.HOST).status_code, 401)


class SignOut(unittest.TestCase):
    def test_a_copy_of_the_cookie_stops_working(self):
        app.FAILED.clear()
        ended = set()
        user = {**support.ADMIN, "password_hash": "h"}
        with mock.patch.object(db, "check_login", lambda name, password: dict(user)), \
                mock.patch.object(db, "get_active", lambda uid, sid=None: None if sid in ended else dict(user)), \
                mock.patch.object(db, "sign_out", ended.add), \
                mock.patch.object(activity, "record"):
            here, elsewhere, thief = (app.app.test_client() for _ in range(3))
            for client in (here, elsewhere):
                client.post("/api/login", json={"username": "admin", "password": "x"}, **support.HOST)
            thief.set_cookie("session", here.get_cookie("session").value)
            self.assertEqual(thief.get("/api/me", **support.HOST).status_code, 200)
            here.post("/api/logout", **support.HOST)
            self.assertEqual(thief.get("/api/me", **support.HOST).status_code, 401)
            self.assertEqual(elsewhere.get("/api/me", **support.HOST).status_code, 200)


class SignInSize(unittest.TestCase):
    def test_a_huge_sign_in_is_refused_before_it_is_read(self):
        app.FAILED.clear()
        with mock.patch.object(db, "check_login") as check:
            reply = app.app.test_client().post("/api/login", json={"username": "a", "password": "x" * 5000}, **support.HOST)
        self.assertEqual(reply.status_code, 413)
        check.assert_not_called()


if __name__ == "__main__":
    unittest.main()
