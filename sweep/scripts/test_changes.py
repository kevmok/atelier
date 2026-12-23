"""Tests for changes.py and config.py. Invented data, no network: a fake agent-slack, a temporary
database and a fake queue on a random local port.

  python3 -m unittest test_changes        (from this folder)
"""

import contextlib
import http.server
import io
import json
import os
import shlex
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import timedelta
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import changes  # noqa: E402

ME, ROBIN, SECRET = "U0ALEX000", "U0ROBIN00", "never-print-this"
NOW, LAST = "2030-01-08T17:20:00Z", "2030-01-08T17:05:00Z"  # Tuesday 11:20 and 11:05 Central
SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "changes.py")

WATCHLIST = """# Watchlist

<!-- - #not-a-channel is only an example -->

## Watched channels

- #garden-club
- `C0SEEDS0000` seed swap

## Noise

- Channels to exclude from searches: #robot-alerts
- Daily feed notifications
"""

# Answers a search from a JSON file keyed by the query's first word, and logs its arguments.
FAKE_SLACK = """import json, sys
folder, args = sys.argv[1], sys.argv[2:]
with open(folder + "/calls.jsonl", "a") as log: log.write(json.dumps(args) + "\\n")
data = json.load(open(folder + "/slack.json"))
if data == "fail": sys.stderr.write("never-print-this"); sys.exit(1)
query, limit = args[2], int(args[args.index("--limit") + 1])
name = "to" if query.startswith("to:") else "from" if query.startswith("from:") else "watch" if query.startswith("in:") else "name"
found = data.get(name, [])[:limit]
print(json.dumps({"messages": found} if found else {}))
"""


def at(text):
    return changes.parse_time(text)


def message(moment, user=ROBIN, channel="D0ROBIN000", bot=None):
    stamp = "%.6f" % at(moment).timestamp()
    author = {"user_id": user}
    if bot:
        author["bot_id"] = bot
    link = "https://example.slack.com/archives/%s/p%s" % (channel, stamp.replace(".", ""))
    return {"channel_id": channel, "ts": stamp, "author": author, "content": SECRET, "permalink": link}


class Queue(http.server.BaseHTTPRequestHandler):
    def reply(self, status, body):
        self.send_response(status)
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    def do_GET(self):
        self.server.seen.append(("GET", self.path, self.headers.get("Origin"), None))
        if self.path == "/briefing":
            return self.reply(200, self.server.briefing) if self.server.briefing else self.reply(500, {})
        if self.path == "/spaces":
            return self.reply(200, {"spaces": self.server.spaces})
        self.reply(200, {"changes": self.server.changes} if self.path.startswith("/card-changes") else {"cards": self.server.cards})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])).decode())
        self.server.seen.append((self.command, self.path, self.headers.get("Origin"), body))
        parts = self.path.strip("/").split("/")
        if body.get("title") == "bad":
            return self.reply(400, {"error": "bad title"})
        if parts[0] == "briefing":
            if any(not item.get("say") for item in body.get("guide") or []):
                return self.reply(400, {"error": "say is missing"})
            self.server.briefing = dict(self.server.briefing, **dict(body, at=NOW, **({"guideAt": NOW} if "guide" in body else {})))
            return self.reply(200, self.server.briefing)
        if body.get("name") == "Known":
            return self.reply(409, {"error": "conflict"})
        if parts[0] != "cards":
            return self.reply(201, {"run": {"id": 1}, "space": {"id": parts[-1]}, "kept": ["due"] if body.get("due") else []})
        card = dict(body, id=parts[1] if len(parts) > 1 else "new-1", title=body.get("title") or "Card " + parts[-1])
        self.reply(200, {"result": "created" if len(parts) == 1 else None, "card": card})

    do_PATCH = do_POST

    def log_message(self, *args):
        pass


class Case(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.folder = holder.name
        os.makedirs(self.path("home/sweep"))
        self.set_env("ATELIER_HOME", self.path("home"))
        self.save("home/profile.json", {"displayName": "Alex", "timeZone": "America/Chicago", "workdays": [1, 2, 3, 4, 5],
                                        "workdayStart": 8, "workdayEnd": 18, "sweepIntervalMinutes": 15, "queuePort": 1})
        self.settings()
        self.write("home/sweep/watchlist.md", WATCHLIST)
        self.write("fake_slack.py", FAKE_SLACK)
        self.save("last-run.json", {"at": LAST, "not_read": []})
        self.save("slack.json", {})
        self.make_db()
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Queue)
        self.server.cards, self.server.changes, self.server.seen, self.server.spaces = [], [], [], []
        self.server.briefing = {"at": LAST, "meetings": []}
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def set_env(self, key, value):
        patched = mock.patch.dict(os.environ, {key: value})
        patched.start()
        self.addCleanup(patched.stop)

    def settings(self, **more):
        self.save("home/sweep/settings.json", dict({"home": "auto", "fullRuns": ["10:00", "13:00", "16:30"], "slack": {
            "userId": ME, "workspace": "https://example.slack.com", "name": "alex"}}, **more))

    def path(self, name):
        return os.path.join(self.folder, name)

    def write(self, name, text):
        with open(self.path(name), "w") as handle:
            handle.write(text)

    def save(self, name, data):
        self.write(name, json.dumps(data))

    def make_db(self):
        base = sqlite3.connect(self.path("state.sqlite"))
        base.executescript("""
            CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT);
            CREATE TABLE orchestration_v2_projection_runs (run_id TEXT, thread_id TEXT, status TEXT,
              requested_at TEXT, completed_at TEXT, payload_json TEXT);
            CREATE TABLE orchestration_v2_projection_messages (message_id TEXT, thread_id TEXT, run_id TEXT,
              role TEXT, created_at TEXT, payload_json TEXT);""")
        base.commit()
        base.close()

    def turn(self, thread, ended="2030-01-08T17:10:00.000Z", status="completed", created_by="user", parent=None,
             asked="2030-01-08T17:01:00.000Z", **extra):
        """One turn: a prompt, an answer and its run."""
        base = sqlite3.connect(self.path("state.sqlite"))
        count = base.execute("SELECT count(*) FROM orchestration_v2_projection_runs").fetchone()[0]
        run, prompt = "run-%d" % count, "prompt-%d" % count
        lineage = {"lineage": {"relationshipToParent": parent}}
        base.execute("INSERT INTO orchestration_v2_projection_threads SELECT ?, ? WHERE NOT EXISTS "
                     "(SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id = ?)", (thread, json.dumps(lineage), thread))
        base.execute("INSERT INTO orchestration_v2_projection_runs VALUES (?,?,?,?,?,?)",
                     (run, thread, status, asked, ended, json.dumps({"userMessageId": prompt})))
        for key, role, when, payload in (
            (prompt, "user", asked, dict(extra, createdBy=created_by, text=SECRET)),
            ("answer-%d" % count, "assistant", ended or asked, {"createdBy": "agent", "text": SECRET}),
        ):
            base.execute("INSERT INTO orchestration_v2_projection_messages VALUES (?,?,?,?,?,?)",
                         (key, thread, run, role, when, json.dumps(payload)))
        base.commit()
        base.close()

    def flags(self, *more):
        command = "%s %s %s" % tuple(map(shlex.quote, (sys.executable, self.path("fake_slack.py"), self.folder)))
        return ["--now", NOW, "--last-run", self.path("last-run.json"), "--db", self.path("state.sqlite"),
                "--queue-url", "http://127.0.0.1:%d" % self.server.server_port, "--slack-cmd", command] + list(more)

    def check(self, *more):
        printed = io.StringIO()
        with contextlib.redirect_stdout(printed):
            self.code = changes.main(self.flags(*more))
        self.assertNotIn(SECRET, printed.getvalue())
        self.assertEqual(printed.getvalue().count("\n"), 1)
        return json.loads(printed.getvalue())

    def calls(self):
        with open(self.path("calls.jsonl")) as handle:
            return [json.loads(line) for line in handle]


class Output(Case):
    def test_nothing_new_skips(self):
        out = self.check()
        self.assertEqual(out, {"run": False, "why": [], "since": "2030-01-08T17:03:00Z", "slack": [], "threads": [], "cards": [], "meetings": [], "errors": [], "full": False})
        self.assertEqual(self.code, 0)

    def test_queue_gets_no_origin_header(self):
        self.check()
        self.assertEqual(self.server.seen, [("GET", "/cards?status=open&limit=200", None, None),
                                            ("GET", "/card-changes?since=2030-01-08T17:03:00Z&limit=200", None, None), ("GET", "/briefing", None, None)])

    def test_state_files_are_left_alone(self):
        files = ("last-run.json", "state.sqlite")

        def contents():
            for name in files:
                with open(self.path(name), "rb") as handle:
                    yield handle.read()

        before = list(contents())
        self.check()
        self.assertEqual(before, list(contents()))


class FixedRuns(Case):
    def fixed(self, now, last, **more):
        changes.use_zone("America/Chicago")
        return changes.fixed_runs(at(now), at(last), **dict({"marks": ["10:00", "13:00", "16:30"]}, **more))

    def test_first_run_of_the_day(self):
        self.assertEqual(self.fixed("2030-01-08T14:00:05Z", "2030-01-08T00:00:00Z"), ["first run of the day"])

    def test_day_changes_at_local_midnight(self):
        self.assertEqual(self.fixed("2030-01-09T00:15:00Z", "2030-01-09T00:00:00Z"), [])  # 18:15 and 18:00

    def test_each_mark_counts_once(self):
        self.assertEqual(len(self.fixed("2030-01-08T16:00:05Z", "2030-01-08T15:45:00Z")), 1)
        self.assertEqual(self.fixed("2030-01-08T16:15:00Z", "2030-01-08T16:00:05Z"), [])

    def test_a_missed_mark_stays_due(self):
        self.assertIn("13:00", self.fixed("2030-01-08T19:45:00Z", "2030-01-08T17:00:00Z")[0])

    def test_marks_can_be_set(self):
        now, last = "2030-01-08T22:30:05Z", "2030-01-08T22:15:00Z"  # 16:30 and 16:15
        self.assertIn("16:30", self.fixed(now, last)[0])
        self.assertEqual(self.fixed(now, last, marks=["10:00", "16:00"]), [])

    def test_a_short_run_just_before_a_mark_does_not_use_it_up(self):
        self.save("last-run.json", {"at": "2030-01-08T15:59:00Z", "full_at": "2030-01-08T14:00:00Z"})  # 09:59 and 08:00
        out = self.check("--now", "2030-01-08T16:00:05Z")
        self.assertEqual((out["full"], out["since"]), (True, "2030-01-08T15:57:00Z"))
        self.save("last-run.json", {"at": "2030-01-08T16:15:00Z", "full_at": "2030-01-08T16:00:05Z"})
        self.assertFalse(self.check("--now", "2030-01-08T16:30:00Z")["run"])

    def test_a_short_run_is_not_the_first_full_run_of_the_day(self):
        self.save("last-run.json", {"at": "2030-01-08T14:00:00Z", "full_at": "2030-01-07T22:30:00Z"})
        self.assertEqual(self.check("--now", "2030-01-08T14:15:00Z")["why"], ["first run of the day"])

    def test_an_unreadable_full_at_makes_the_run_full(self):
        self.save("last-run.json", {"at": LAST, "full_at": "yesterday"})
        self.assertTrue(self.check()["full"])

    def test_no_last_run_file_runs(self):
        os.remove(self.path("last-run.json"))
        out = self.check()
        self.assertEqual((out["run"], out["full"]), (True, True))


class ShortRuns(Case):
    def test_a_change_between_marks_is_a_short_run(self):
        self.save("slack.json", {"to": [message("2030-01-08T17:10:00Z")]})
        out = self.check()
        self.assertEqual((out["run"], out["full"]), (True, False))

    def test_a_fixed_run_is_full_even_with_nothing_new(self):
        self.settings(fullRuns=["11:15"])
        out = self.check()
        self.assertEqual((out["run"], out["full"]), (True, True))

    def test_any_failed_source_makes_the_run_full(self):
        self.save("slack.json", "fail")
        self.assertTrue(self.check()["full"])
        self.save("slack.json", {})
        self.assertTrue(self.check("--db", self.path("none.sqlite"))["full"])
        self.server.briefing = None
        self.assertTrue(self.check()["full"])

    def test_the_queue_down_is_neither(self):
        out = self.check("--queue-url", "http://127.0.0.1:1")
        self.assertEqual((out["run"], out["full"]), (False, False))


class Slack(Case):
    def test_a_message_to_the_user_counts(self):
        self.save("slack.json", {"to": [message("2030-01-08T17:10:00Z")]})
        out = self.check()
        self.assertTrue(out["run"])
        self.assertEqual(out["why"], ["1 new Slack message to the user"])
        self.assertEqual(len(out["slack"]), 1)

    def test_name_and_watched_channels_count(self):
        for name in ("name", "watch"):
            self.save("slack.json", {name: [message("2030-01-08T17:10:00Z", channel="C0GARDEN00")]})
            self.assertTrue(self.check()["run"], name)

    def test_one_message_in_two_searches_counts_once(self):
        same = message("2030-01-08T17:10:00Z")
        self.save("slack.json", {"to": [same], "name": [same], "watch": [same]})
        self.assertEqual(len(self.check()["slack"]), 1)

    def test_bots_and_old_messages_do_not_count(self):
        self.save("slack.json", {"to": [
            message("2030-01-08T17:10:00Z", bot="B0ROBOT"), message("2030-01-08T17:10:01Z", user="USLACKBOT"), message("2030-01-08T17:02:59Z")]})
        self.assertFalse(self.check()["run"])

    def test_two_minutes_before_the_last_run_still_count(self):
        self.save("slack.json", {"to": [message("2030-01-08T17:03:30Z")]})
        self.assertTrue(self.check()["run"])

    def test_the_users_own_message_starts_a_run_only_where_a_card_is_open(self):
        own = message("2030-01-08T17:10:00Z", user=ME)
        self.save("slack.json", {"from": [own], "watch": [own]})
        self.assertFalse(self.check()["run"])
        self.server.cards = [{"id": "c1", "source_links": ["https://example.slack.com/archives/D0ROBIN000/p1893000000000000"]}]
        out = self.check()
        self.assertTrue(out["run"])
        self.assertEqual(out["slack"], [own["permalink"]])

    def test_the_users_own_message_is_listed_when_something_else_starts_a_run(self):
        own = message("2030-01-08T17:09:00Z", user=ME, channel="G0PICNIC00")
        self.save("slack.json", {"from": [own], "to": [message("2030-01-08T17:10:00Z")]})
        out = self.check()
        self.assertIn(own["permalink"], out["slack"])
        self.assertEqual(out["why"], ["1 new Slack message to the user"])

    def test_searches(self):
        self.check()
        queries = sorted(call[2] for call in self.calls())
        self.assertEqual(queries, ["alex -in:#robot-alerts", "from:<@U0ALEX000>", "in:#garden-club in:<#C0SEEDS0000>", "to:<@U0ALEX000> -in:#robot-alerts"])
        self.assertTrue(all(call[call.index("--after") + 1] == "2030-01-07" for call in self.calls()))

    def many(self, count, **more):
        """Messages one second apart, newest first, all in the window."""
        start = changes.parse_time("2030-01-08T17:15:00Z")
        return [message(changes.iso(start - timedelta(seconds=i)), **more) for i in range(count)]

    def test_a_short_run_gets_the_whole_list(self):
        self.save("slack.json", {"to": self.many(20)})
        out = self.check()
        self.assertEqual((len(out["slack"]), out["full"]), (20, False))
        self.assertEqual(len(self.calls()), 5)

    def test_a_message_behind_a_page_of_robots_is_found(self):
        self.save("slack.json", {"to": self.many(20, bot="B0ROBOT") + [message("2030-01-08T17:10:00Z")]})
        self.assertEqual(self.check()["why"], ["1 new Slack message to the user"])

    def test_a_list_that_stays_cut_makes_the_run_full(self):
        self.save("slack.json", {"to": self.many(60, bot="B0ROBOT")})
        out = self.check()
        self.assertEqual((out["run"], out["full"]), (True, True))
        self.assertEqual(out["why"], ["there are more Slack results, so the list is cut"])

    def test_a_fixed_run_does_not_read_wider(self):
        self.save("slack.json", {"to": self.many(20)})
        self.settings(fullRuns=["11:15"])
        self.assertTrue(self.check()["full"])
        self.assertEqual(len(self.calls()), 4)

    def test_failure_runs_and_hides_the_output(self):
        self.save("slack.json", "fail")
        out = self.check()
        self.assertTrue(out["run"])
        self.assertEqual(out["errors"], ["slack: agent-slack exit 1"])

    def test_slow_or_missing_slack_runs(self):
        with mock.patch.object(changes.subprocess, "run", side_effect=subprocess.TimeoutExpired([SECRET], 1)):
            self.assertIn("timed out", self.check()["errors"][0])
        out = self.check("--slack-cmd", "/no/such/agent-slack")
        self.assertTrue(out["run"] and out["errors"])

    def test_an_empty_watchlist_still_searches_for_the_user(self):
        self.write("home/sweep/watchlist.md", "# Watchlist\n")
        self.assertFalse(self.check()["run"])
        self.assertEqual(sorted(call[2] for call in self.calls()), ["alex", "from:<@U0ALEX000>", "to:<@U0ALEX000>"])

    def test_no_slack_user_means_no_slack_and_no_gap(self):
        self.settings(slack={})
        self.save("slack.json", {"to": [message("2030-01-08T17:10:00Z")]})
        out = self.check()
        self.assertEqual((out["run"], out["errors"]), (False, []))
        self.assertFalse(os.path.exists(self.path("calls.jsonl")))


class Threads(Case):
    def test_a_finished_turn_counts(self):
        self.turn("t-garden")
        self.assertEqual(self.check()["threads"], ["t-garden"])

    def test_a_turn_an_agent_asked_for_counts_when_it_ends(self):
        self.turn("t-garden", created_by="agent")
        self.assertEqual(self.check()["threads"], ["t-garden"])

    def test_ignored_turns(self):
        self.settings(skipThreads=["t-upkeep"])
        self.turn("t-upkeep")
        self.turn("t-child", parent="subagent")
        self.turn("t-timer", scheduledTaskId="task-1")
        self.turn("t-compact", idleCompaction=True)
        self.turn("t-stopped", status="cancelled")
        self.turn("t-old", ended="2030-01-08T17:02:00.000Z")
        self.assertFalse(self.check()["run"])

    def test_a_running_thread_waits_for_its_end(self):
        self.turn("t-garden")
        self.turn("t-garden", ended=None, status="running", asked="2030-01-08T17:12:00.000Z")
        self.assertFalse(self.check()["run"])

    def test_the_users_message_counts_where_a_card_points(self):
        self.turn("t-garden", ended=None, status="running", asked="2030-01-08T17:12:00.000Z")
        self.server.cards = [{"id": "c1", "source_links": ["t3:t-garden#turn-2"]}]
        self.assertEqual(self.check()["threads"], ["t-garden"])
        self.server.cards = [{"id": "c1", "source_links": [], "thread_id": "t-garden"}]
        self.assertEqual(self.check()["threads"], ["t-garden"])

    def test_an_agents_message_does_not_count(self):
        self.turn("t-garden", ended=None, status="running", asked="2030-01-08T17:12:00.000Z", created_by="agent")
        self.server.cards = [{"id": "c1", "source_links": ["t3:t-garden"]}]
        self.assertFalse(self.check()["run"])

    def test_missing_or_broken_database_runs_and_creates_nothing(self):
        out = self.check("--db", self.path("none.sqlite"))
        self.assertTrue(out["run"])
        self.assertEqual(out["errors"], ["t3: no T3 database"])
        self.assertFalse(os.path.exists(self.path("none.sqlite")))
        self.write("broken.sqlite", "not a database")
        self.assertTrue(self.check("--db", self.path("broken.sqlite"))["run"])


class Cards(Case):
    def due(self, deadline, now=NOW, last=LAST):
        return changes.use_zone("America/Chicago") or changes.card_changes([{"id": "c1", "deadline": deadline}], at(last), at(now))

    def test_a_time_that_just_passed(self):
        self.server.cards = [{"id": "c1", "deadline": "2030-01-08T11:15:00-06:00", "source_links": []}, {"id": "c2", "deadline": None}]
        out = self.check()
        self.assertEqual((out["run"], out["cards"]), (True, ["c1"]))

    def test_not_yet_or_already_seen(self):
        for deadline in ("2030-01-08T11:30:00-06:00", "2030-01-08T11:00:00-06:00", "2030-01-08", "2030-01-07", "2030-01-09", None):
            self.assertEqual(self.due(deadline), [], deadline)

    def test_became_today_or_passed_overnight(self):
        night = dict(now="2030-01-08T14:00:00Z", last="2030-01-08T00:00:00Z")
        for deadline in ("2030-01-08", "2030-01-08T16:00:00-06:00", "2030-01-07"):
            self.assertEqual(self.due(deadline, **night), ["c1"], deadline)


class Answers(Case):
    def change(self, card, what, created="2030-01-08T17:10:00.000Z", undone=None):
        return {"id": 1, "card_id": card, "what": what, "title": SECRET, "said": SECRET, "created_at": created, "undone_at": undone}

    def test_a_yes_or_a_card_taken_up_again_counts_once(self):
        self.server.changes = [self.change("c1", "agree"), self.change("c2", "resume"), self.change("c2", "resume")]
        out = self.check()
        self.assertEqual((out["run"], out["full"], out["cards"]), (True, False, ["c1", "c2"]))
        self.assertEqual(out["why"], ["2 cards the user said yes to or took up again"])

    def test_other_undone_and_old_changes_do_not_count(self):
        self.server.changes = [self.change("c1", "hold"), self.change("c2", "agree", undone="2030-01-08T17:11:00.000Z"),
                               self.change("c3", "agree", created="2030-01-08T16:00:00.000Z")]
        self.assertFalse(self.check()["run"])

    def test_a_queue_without_them_makes_the_run_full(self):
        self.server.changes = None
        out = self.check()
        self.assertEqual((out["run"], out["full"], out["errors"]), (True, True, ["card changes: TypeError"]))


class Meetings(Case):
    def test_prep_window_counts_once(self):
        call = [{"title": "Tomatoes", "start": "2030-01-08T12:00:00-06:00", "end": "2030-01-08T12:30:00-06:00"}]  # in 40 minutes
        self.server.briefing = {"at": LAST, "meetings": call}
        out = self.check()
        self.assertEqual(out["why"], ["1 meeting starting soon"])
        self.assertEqual(out["meetings"], [{"title": "Tomatoes", "start": "2030-01-08T12:00:00-06:00", "reason": "soon"}])
        self.assertEqual(changes.meeting_changes(call, at("2030-01-08T17:20:00Z"), at("2030-01-08T17:35:00Z")), [])

    def test_a_tick_always_falls_in_the_prep_window(self):
        for every, minute in ((every, minute) for every in (5, 15, 30, 60) for minute in range(60)):
            start = at("2030-01-08T18:00:00Z") + timedelta(minutes=minute)
            hits, last = 0, at("2030-01-08T16:00:00Z")
            for tick in range(1, 240 // every):
                now = at("2030-01-08T16:00:00Z") + timedelta(minutes=every * tick)
                if changes.meeting_changes([{"start": changes.iso(start)}], last, now, every):
                    hits, last = hits + 1, now
            self.assertEqual(hits, 1, (every, minute))

    def test_notes_are_read_once_after_the_call(self):
        call = [{"start": "2030-01-08T10:00:00-06:00", "end": "2030-01-08T10:55:00-06:00"}]
        listed = changes.meeting_changes(call, at(LAST), at(NOW))
        self.assertEqual([meeting["reason"] for meeting in listed], ["ended"])
        self.assertEqual(changes.meeting_reasons(listed), ["1 meeting ended, notes to read"])
        self.assertEqual(changes.meeting_changes(call, at(NOW), at("2030-01-08T17:35:00Z")), [])

    def test_unreadable_briefing_runs(self):
        self.server.briefing = None
        self.assertTrue(self.check()["run"])


class Settings(Case):
    def bad(self, **more):
        self.settings(**more)
        with self.assertRaises(ValueError):
            changes.arguments([])

    def test_a_typo_is_an_error_not_a_permission(self):
        for more in ({"home": "always"}, {"linear": "yes"}, {"slackStatus": "true"}, {"fullRuns": ["10am"]}, {"hoem": "ask"},
                     {"slack": {"userId": "alex"}}, {"slack": {"userId": ME, "workspace": "https://evil.test"}}):
            self.bad(**more)

    def test_the_defaults_change_nothing_alone(self):
        self.save("home/sweep/settings.json", {})
        cfg = changes.arguments([]).cfg
        self.assertEqual((cfg.auto, cfg.linear_own, cfg.slack_status, cfg.me), (False, False, False, ""))

    def test_work_hours_follow_the_profile(self):
        cfg = changes.arguments([]).cfg
        hours = lambda text: changes.in_work_hours(at(text), cfg)
        self.assertTrue(hours("2030-01-08T14:00:00Z") and hours("2030-01-09T00:05:00Z"))  # 08:00 and 18:05
        self.assertFalse(hours("2030-01-08T13:59:00Z") or hours("2030-01-09T00:15:00Z") or hours("2030-01-12T17:00:00Z"))
        cfg.days = [6]
        self.assertTrue(hours("2030-01-12T17:00:00Z"))  # Saturday

    def test_a_full_run_can_be_asked_for(self):
        out = self.check("--full")
        self.assertEqual((out["run"], out["full"], out["why"]), (True, True, ["the user asked for a full run"]))


class QueueDown(Case):
    def test_queue_down_never_runs(self):
        self.save("slack.json", {"to": [message("2030-01-08T17:10:00Z")]})
        out = self.check("--queue-url", "http://127.0.0.1:1")
        self.assertFalse(out["run"])
        self.assertTrue(out["errors"][0].startswith("queue: "))


if __name__ == "__main__":
    unittest.main()
