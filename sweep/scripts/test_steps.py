"""Tests for steps.py and collect.py. Invented data, no network: the fakes come from test_changes.

  python3 -m unittest test_steps        (from this folder)
"""

import contextlib
import io
import json
import os
import sys
import types
import unittest
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import changes  # noqa: E402
import collect  # noqa: E402
import steps  # noqa: E402

ME, ROBIN = "U0ALEX000", "U0ROBIN00"
T0 = 1893518400  # 2030-01-01T17:20:00Z
CFG = types.SimpleNamespace(me=ME, workspace="https://example.slack.com")


def message(minute, who, text, **extra):
    return dict({"ts": "%d.000000" % (T0 + minute * 60), "author": {"user_id": who}, "content": text}, **extra)


class MustJudge(unittest.TestCase):
    def why(self, key, messages, new, carded=()):
        return collect.must_judge(key, messages, {messages[i]["ts"] for i in new}, ME, dict(carded))

    def test_a_direct_message_waits_until_the_user_answers(self):
        asked = [message(0, ROBIN, "got a minute?")]
        self.assertIn("waits", self.why(("D01", None), asked, [0]))
        self.assertIsNone(self.why(("D01", None), asked + [message(1, ME, "sure")], [0, 1]))
        self.assertIsNone(self.why(("C01", None), asked, [0]))

    def test_a_mention_counts_until_the_user_answers(self):
        named = [message(0, ROBIN, "@%s can you look?" % ME)]
        self.assertIn("names the user", self.why(("C01", None), named, [0]))
        self.assertIsNone(self.why(("C01", None), named + [message(1, ME, "yep")], [0, 1]))
        self.assertIsNone(self.why(("C01", None), named + [message(1, ROBIN, "bump")], [1]))

    def test_the_source_of_a_card_always_goes_on(self):
        cards = [{"title": "Reply to Robin", "source_links": [
            "https://x.slack.com/archives/C01/p%d000000?thread_ts=%d.000000" % (T0, T0 - 60), "https://x.slack.com/archives/D01/p%d000000" % T0]}]
        carded = collect.carded_conversations(cards)
        done = [message(0, ME, "sent")]
        self.assertIn("Reply to Robin", self.why(("C01", "%d.000000" % (T0 - 60)), done, [0], carded))
        self.assertIn("Reply to Robin", self.why(("D01", None), done, [0], carded))
        self.assertIsNone(self.why(("C01", None), done, [0], carded), "another thread in the same channel")

    def test_an_unread_conversation_goes_on(self):
        self.assertIn("could not be read", collect.must_judge(("C01", None), [], set(), ME, {}))


class Packet(unittest.TestCase):
    def test_links_are_grouped_by_conversation(self):
        base = "https://x.slack.com/archives/C01/p1893518400000100"
        groups = collect.group_links([base, base + "?thread_ts=1893510000.000100", "https://x.slack.com/archives/C01/p1893518460000100", "junk"])
        self.assertEqual(groups, {("C01", None): ["1893518400.000100", "1893518460.000100"], ("C01", "1893510000.000100"): ["1893518400.000100"]})

    def test_new_lines_are_marked_and_names_filled_in(self):
        changes.use_zone("America/Chicago")
        messages = [message(0, ME, "hi"), message(1, ROBIN, "@%s look" % ME)]
        text = collect.conversation_text(("C01", None), messages, {ME: "Alex Doe", ROBIN: "Robin"}, {messages[1]["ts"]}, CFG)
        self.assertIn("    01-01 11:20 Alex Doe (USER): hi", text)
        self.assertIn("NEW 01-01 11:21 Robin: @Alex Doe look", text)
        self.assertIn("https://example.slack.com/archives/C01/p%d000000" % (T0 + 60), text)


class Verdicts(unittest.TestCase):
    def test_a_missing_or_odd_answer_goes_to_the_judge(self):
        run = {"read": ["S1", "S2", "S3"]}
        got = steps.checked_verdicts(run, {"S1": {"go": "note", "note": "x"}, "S2": {"go": "maybe"}, "S9": {"go": "judge"}})
        self.assertEqual({k: v["go"] for k, v in got.items()}, {"S1": "note", "S2": "judge", "S3": "judge"})
        self.assertEqual({v["go"] for v in steps.checked_verdicts(run, ["note"]).values()}, {"judge"})


class Briefing(unittest.TestCase):
    OLD = {"at": "2030-01-01T16:00:00Z", "guide": [{"id": "a"}], "signals": [], "minutes": {"x": 5, "y": 60},
           "meetings": [{"title": "Sync", "start": "2030-01-01T12:00:00-06:00", "prep": "old", "url": "u"}]}

    def test_only_what_was_sent_changes(self):
        self.assertEqual(steps.briefing_patch(self.OLD, {"minutes": {"x": None, "z": 10}}), {"minutes": {"y": 60, "z": 10}})
        self.assertEqual(steps.briefing_patch(self.OLD, {"guide": []}), {"guide": []})
        self.assertEqual(steps.briefing_patch(self.OLD, {}), {"unavailable": []}, "Home still sees that a run finished")
        self.assertEqual(steps.briefing_patch(self.OLD, {"at": "x", "waiting": []}), {"unavailable": []}, "never the user's own list")

    def test_calls_are_changed_added_and_removed(self):
        start = self.OLD["meetings"][0]["start"]
        got = steps.merged_meetings(self.OLD["meetings"], [{"title": "Sync", "start": start, "prep": "new"}, {"title": "Early", "start": "2030-01-01T09:00:00-06:00"}])
        self.assertEqual([(c["title"], c.get("prep"), c.get("url")) for c in got], [("Early", None, None), ("Sync", "new", "u")])
        self.assertEqual(steps.merged_meetings(self.OLD["meetings"], [{"title": "Sync", "start": start, "gone": True}]), [])


import test_changes  # noqa: E402  (its fakes: Slack, T3 and the queue)

FAKE_LIST = """
if args[:2] == ["search", "messages"] and "--resolve-users" in args:
    if args[2] == "broken": sys.exit(1)
    hit = {"ts": "1893000000.000000", "channel_name": "seeds", "author": {"user_id": "U0ROBIN00"}, "content": "exact words", "permalink": "https://link"}
    print(json.dumps({"messages": [hit] if args[2] == "seeds" else [], "referenced_users": {"U0ROBIN00": {"real_name": "Robin"}}})); sys.exit()
if args[:2] == ["message", "list"]:
    found = json.load(open(folder + "/talk.json")).get(args[2], [])
    if "--thread-ts" in args: found = [m for m in found if args[args.index("--thread-ts") + 1] in (m["ts"], m.get("thread_ts"))]
    print(json.dumps({"messages": found, "referenced_users": {"U0ROBIN00": {"real_name": "Robin"}}})); sys.exit()
"""


class Run(test_changes.Case):
    """Whole runs against the fakes."""

    def setUp(self):
        super().setUp()
        head, rest = test_changes.FAKE_SLACK.split("data = ", 1)
        self.write("fake_slack.py", head + FAKE_LIST + "data = " + rest)
        self.save("last-run.json", {"at": test_changes.LAST, "full_at": "2030-01-08T16:05:00Z", "not_read": []})
        self.server.briefing = {"at": test_changes.LAST, "guide": [{"id": "g", "say": "Water it."}], "guideAt": test_changes.LAST, "signals": [], "meetings": []}
        self.save("talk.json", {})

    def step(self, name, given=None, code=0, more=()):
        out = io.StringIO()
        flags = self.flags(*more)
        with contextlib.redirect_stdout(out), mock.patch("sys.stdin", io.StringIO(given if isinstance(given, str) else json.dumps(given))):
            self.assertEqual(steps.main([name] + flags), code)
        return json.loads(out.getvalue()) if code == 0 else out.getvalue()

    def judge(self, answer, found=()):
        """From "look" to the judge's prompt."""
        self.assertEqual(answer["next"], "look", answer)
        started = self.step("look", {"notes": list(found)})
        self.assertEqual((started["next"], started["agent"]), ("agent", "sweep-judge"))
        return self.read("judge.md")

    def written(self):
        return [(method, path, body) for method, path, _, body in self.server.seen if method != "GET" and path not in ("/sweep-runs", "/briefing")]

    def talk(self, *messages):
        """New messages that the searches and the conversation both show."""
        self.save("slack.json", {"to": list(messages)})
        self.save("talk.json", {messages[0]["channel_id"]: list(messages)})

    def read(self, name):
        with open(self.path(name), encoding="utf-8") as handle:
            return handle.read()

    def posted(self):
        return [body for method, path, _, body in self.server.seen if (method, path) == ("POST", "/sweep-runs")]

    def test_nothing_new_stops_and_is_logged(self):
        self.assertEqual(self.step("check"), {"next": "stop", "say": "no changes"})
        self.assertEqual([body["note"] for body in self.posted()], ["no changes"])
        self.assertEqual(json.loads(self.read("last-run.json"))["at"], test_changes.LAST)

    def test_a_question_goes_straight_to_the_judge(self):
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        answer = self.step("check")
        self.assertEqual(answer["look_at"], ["S1: a direct message waits for the user"])
        judge = self.judge(answer, ["S1, search: nothing found"])
        self.assertIn("S1, search: nothing found", judge)
        self.assertIn("S1: a direct message waits for the user", judge)
        self.assertIn("NEW 01-08 11:12 Robin: " + test_changes.SECRET, judge)
        self.assertNotIn(test_changes.SECRET, json.dumps(answer))
        self.assertEqual(self.posted(), [])

    def test_group_talk_can_be_cleared_without_the_judge(self):
        self.talk(test_changes.message("2030-01-08T17:12:00Z", channel="C0SEEDS0000"))
        answer = self.step("check")
        self.assertEqual((answer["next"], answer["items"], answer["already_for_the_judge"]), ("sort", ["S1"], []))
        done = self.step("sort", {"S1": {"go": "note", "note": "Robin has tomato seeds."}})
        self.assertEqual(done, {"next": "stop", "say": "read 1, nothing for the user"})
        self.assertIn("Robin has tomato seeds.", self.read("notes.md"))
        self.assertIn("read, window from", self.read("2030-01-08.md"))
        last = json.loads(self.read("last-run.json"))
        self.assertEqual((last["at"], last["full_at"]), (test_changes.NOW, "2030-01-08T16:05:00Z"))
        self.assertEqual((self.server.briefing["at"], self.server.briefing["guideAt"]), (test_changes.NOW, test_changes.LAST))
        self.assertEqual([body["status"] for body in self.posted()], ["ok"])

    def test_the_judges_result_is_saved_and_empties_the_notes(self):
        self.write("notes.md", "- old fact\n")
        self.talk(test_changes.message("2030-01-08T17:12:00Z", channel="C0SEEDS0000"))
        self.step("check")
        judge = self.judge(self.step("sort", {"S1": {"go": "judge", "why": "asks for seeds"}}))
        self.assertIn("- old fact", judge)
        self.assertIn("S1: asks for seeds", judge)
        self.assertEqual(json.loads(self.read("last-run.json"))["at"], test_changes.LAST, "not done yet")
        result = {"note": "Reply to Robin", "log": ["no card: the weather"], "briefing": {"guide": [{"id": "g"}, {"id": "robin", "card": "#1", "say": "Reply to Robin."}]},
                  "cards": [{"do": "create", "title": "Reply to Robin", "kind": "unsent_draft", "confidence": 0.8, "minutes": 5, "why": "nobody answered", "source_links": ["https://x"]},
                            {"do": "close", "id": "c9", "note": "he answered"}, {"do": "update", "id": "c8", "body": "new", "minutes": 15}],
                  "projects": [{"id": "garden", "due": "2030-02-01", "why": "date moved"}]}
        self.assertEqual(self.step("finish", result), {"next": "stop", "say": "saved: created 1, updated 1, resolved 1"})
        self.assertEqual(self.written(), [
            ("POST", "/cards", {"title": "Reply to Robin", "kind": "unsent_draft", "confidence": 0.8, "source_links": ["https://x"]}),
            ("POST", "/cards/c9/resolve", {"note": "he answered"}), ("PATCH", "/cards/c8", {"body": "new"}), ("PATCH", "/spaces/garden", {"due": "2030-02-01", "by": "agent"})])
        self.assertEqual(self.read("notes.md"), "")
        log = self.read("2030-01-08.md")
        self.assertIn("created 1, updated 1", log)
        self.assertIn("- created: Reply to Robin (unsent_draft, 0.8): nobody answered https://x", log)
        self.assertIn("- project garden: date moved; the user's own, kept: due", log)
        self.assertIn("- no card: the weather", log)
        briefing = self.server.briefing
        self.assertEqual(briefing["minutes"], {"new-1": 5, "c8": 15})
        self.assertEqual(briefing["guide"], [{"id": "g", "say": "Water it."}, {"id": "robin", "card": "new-1", "say": "Reply to Robin."}])
        self.assertEqual((self.posted()[0]["counts"]["created"], self.posted()[0]["note"]), (1, "Reply to Robin"))
        self.assertEqual(json.loads(self.read("last-run.json"))["at"], test_changes.NOW)

    def test_with_ask_nothing_is_saved_before_a_yes(self):
        self.settings(home="ask")
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        self.assertIn("the user sees your result first", self.judge(self.step("check")))
        result = {"log": [], "cards": [{"do": "create", "title": "Reply to Robin"}], "briefing": {"guide": [{"id": "r", "card": "#1", "say": "Reply."}]}}
        answer = self.step("finish", result)
        self.assertEqual((answer["next"], answer["changes"]), ("ask", ["Add card: Reply to Robin", "Do next: Reply."]))
        self.assertEqual((self.written(), self.posted(), self.server.briefing["at"]), ([], [], test_changes.LAST))
        self.assertIn("still waits", self.step("check")["say"])
        self.assertEqual(self.step("apply")["say"], "saved: created 1")
        self.assertEqual(self.server.briefing["guide"], [{"id": "r", "card": "new-1", "say": "Reply."}])
        self.assertEqual(self.step("apply")["say"], "nothing waits for an answer")
        self.assertEqual(json.loads(self.read("last-run.json"))["at"], test_changes.NOW)

    def test_a_no_saves_nothing_and_does_not_come_back(self):
        self.settings(home="ask")
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        self.judge(self.step("check"))
        self.step("finish", {"log": [], "cards": [{"do": "create", "title": "Reply to Robin"}]})
        self.step("discard")
        self.assertEqual(self.written(), [])
        with mock.patch.object(test_changes, "NOW", "2030-01-08T17:35:00Z"):
            self.assertEqual(self.step("check")["say"], "no changes")

    def test_a_full_run_saves_the_same_way_and_moves_full_at(self):
        os.remove(self.path("last-run.json"))
        answer = self.step("check", more=["--full"])
        self.assertEqual(answer["agent"], "sweep-full")
        self.assertIn("The user is Alex.", answer["prompt"])
        self.assertIn("Linear: read only", answer["prompt"])
        result = {"log": [], "counts": {"skipped_like_dismissed": 2}, "not_read": ["https://x"],
                  "new_projects": [{"name": "Orchard"}, {"name": "Known"}], "briefing": {"settle": [{"thread_id": "t", "at": test_changes.NOW}]}}
        self.assertEqual(self.step("finish", result)["say"], "saved: skipped_like_dismissed 2")
        self.assertEqual(json.loads(self.read("last-run.json")), {"at": test_changes.NOW, "full_at": test_changes.NOW, "not_read": ["https://x"]})
        self.assertIn("- suggested project: Orchard\n- already known project: Known", self.read("2030-01-08.md"))
        self.assertEqual(self.server.briefing["settle"][0]["thread_id"], "t")

    def test_a_bad_briefing_is_fixed_without_doing_the_cards_twice(self):
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        self.judge(self.step("check"))
        result = {"log": [], "cards": [{"do": "create", "title": "good"}], "briefing": {"guide": [{"id": "new"}]}}
        self.assertIn("briefing is not", self.step("finish", result)["say"])
        result["briefing"]["guide"][0]["say"] = "Do it."
        self.assertEqual(self.step("finish", result)["next"], "stop")
        self.assertEqual(len(self.written()), 1)

    def test_no_setup_stops_with_the_reason(self):
        os.remove(self.path("home/sweep/settings.json"))
        self.assertIn("node atelier.mjs sweep", self.step("check")["say"])

    def test_outside_work_hours_only_an_asked_run_starts(self):
        with mock.patch.object(test_changes, "NOW", "2030-01-12T17:20:00Z"):
            self.assertIn("outside work hours", self.step("check")["say"])
            self.assertEqual(self.step("check", more=["--full"])["next"], "agent")

    def test_the_next_run_does_not_get_the_same_message_again(self):
        self.talk(test_changes.message("2030-01-08T17:19:00Z", channel="C0SEEDS0000"))
        self.step("check")
        self.step("sort", {"S1": {"go": "note"}})
        with mock.patch.object(test_changes, "NOW", "2030-01-08T17:35:00Z"):
            self.assertEqual(self.step("check"), {"next": "stop", "say": "no changes"})

    def test_a_run_that_did_not_finish_starts_over(self):
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        self.step("check")
        with mock.patch.object(test_changes, "NOW", "2030-01-08T17:35:00Z"):
            self.assertEqual(self.step("check")["next"], "look")

    def test_a_full_run_gets_the_full_agent(self):
        self.save("last-run.json", {"at": test_changes.LAST, "full_at": "2030-01-07T22:35:00Z", "not_read": []})
        answer = self.step("check")
        self.assertEqual((answer["next"], answer["agent"]), ("agent", "sweep-full"))
        self.assertIn("SKILL.md and follow it from step 2", answer["prompt"])

    def test_a_chat_linked_to_a_card_goes_to_the_judge(self):
        base = steps.collect.sqlite3.connect(self.path("state.sqlite"))
        base.execute("ALTER TABLE orchestration_v2_projection_threads ADD COLUMN title TEXT")
        base.execute("ALTER TABLE orchestration_v2_projection_messages ADD COLUMN search_text TEXT")
        base.commit()
        base.close()
        self.chat("thread-a")
        self.assertEqual(self.step("check")["next"], "sort")
        self.server.cards = [{"id": "c1", "title": "Plan", "kind": "ask", "status": "open", "source_links": ["t3:thread-a"]}]
        self.assertIn("T1: an open card links here", self.judge(self.step("check")))

    def chat(self, thread):
        base = steps.collect.sqlite3.connect(self.path("state.sqlite"))
        asked, ended = "2030-01-08T17:06:00.000Z", "2030-01-08T17:10:00.000Z"
        base.execute("INSERT INTO orchestration_v2_projection_threads VALUES (?,?,?)", (thread, json.dumps({"lineage": {"relationshipToParent": None}}), "Seeds"))
        base.execute("INSERT INTO orchestration_v2_projection_runs VALUES (?,?,?,?,?,?)", ("r", thread, "completed", asked, ended, json.dumps({"userMessageId": "p"})))
        for key, role, when, who in (("p", "user", asked, "user"), ("a", "assistant", ended, "agent")):
            base.execute("INSERT INTO orchestration_v2_projection_messages VALUES (?,?,?,?,?,?,?)",
                         (key, thread, "r", role, when, json.dumps({"createdBy": who, "text": "tomatoes"}), "tomatoes"))
        base.commit()
        base.close()

    def test_the_judge_gets_the_whole_card_and_what_the_user_said(self):
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        long = "start " + "x" * 2000 + " end"
        base = {"kind": "ask", "status": "open", "body": long, "draft": "my draft"}
        self.server.cards = [dict(base, id="c1", title="Touched", source_links=["https://example.slack.com/archives/D0ROBIN000/p1893000000000000"]),
                             dict(base, id="c2", title="Other", source_links=["t3:other#1"])]
        self.server.changes = [{"card_id": "c2", "title": "Other", "what": "hold", "said": "not now", "created_at": "2030-01-08T17:01:00Z"}]
        judge = self.judge(self.step("check"))
        self.assertEqual((judge.count(long), judge.count("draft:\nmy draft")), (1, 1))
        self.assertIn('- Other, hold: "not now"', judge)

    def test_a_chat_shows_what_the_user_answered(self):
        base = steps.collect.sqlite3.connect(self.path("state.sqlite"))
        base.execute("ALTER TABLE orchestration_v2_projection_threads ADD COLUMN title TEXT")
        base.execute("ALTER TABLE orchestration_v2_projection_messages ADD COLUMN search_text TEXT")
        for minute, role, text in ((1, "user", "older"), (2, "assistant", "old answer"), (3, "user", "before"), (4, "assistant", "which one?"),
                                   (11, "user", "the red one"), (12, "assistant", "working"), (13, "assistant", "painted"), (30, "user", "later")):
            base.execute("INSERT INTO orchestration_v2_projection_messages VALUES (?, 't', 'r', ?, ?, '{}', ?)", (str(minute), role, "2030-01-08T17:%02d:00.000Z" % minute, text))
        base.commit()
        base.close()
        _, turns = steps.collect.read_turns(self.path("state.sqlite"), "t", changes.parse_time(test_changes.LAST), changes.parse_time(test_changes.NOW))
        self.assertEqual([turn[2] for turn in turns], ["before", "which one?", "the red one", "painted"])

    def test_the_queue_must_answer(self):
        self.server.shutdown()
        self.server.server_close()
        self.assertEqual(self.step("check")["next"], "stop")
        self.assertEqual(json.loads(self.read("last-run.json"))["at"], test_changes.LAST)

    def test_a_bug_stops_the_run_but_not_the_day(self):
        with mock.patch.object(changes, "check", side_effect=KeyError("x")):
            self.assertEqual(self.step("check"), {"next": "stop", "say": "the check failed: KeyError"})
            self.save("last-run.json", {"at": test_changes.LAST, "full_at": "2030-01-08T14:00:00Z"})
            self.assertEqual(self.step("check")["agent"], "sweep-full")

    def test_a_bad_result_saves_nothing(self):
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        self.step("check")
        self.assertIn("Send it again", self.step("finish", "{oops", code=1))
        self.assertEqual(self.step("finish", {"cards": []})["next"], "fix")
        long = {"log": [], "cards": [{"do": "create", "title": "x"}], "briefing": {"guide": [{"id": "g", "say": "x" * 101}]}}
        self.assertIn("`say` has 101 characters, the limit is 100", self.step("finish", long)["problems"][0])
        self.assertEqual((self.posted(), self.written()), ([], []))

    def test_a_failed_write_is_fixed_without_doing_the_others_twice(self):
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        self.judge(self.step("check"))
        result = {"log": [], "cards": [{"do": "create", "title": "good"}, {"do": "update", "id": "c2", "title": "bad"}]}
        answer = self.step("finish", result)
        self.assertEqual(answer["next"], "fix")
        self.assertIn("400", answer["problems"][0])
        self.assertEqual((self.posted(), json.loads(self.read("last-run.json"))["at"]), ([], test_changes.LAST))
        result["cards"][1]["title"] = "better"
        self.assertEqual(self.step("finish", result)["say"], "saved: created 1, updated 1")
        self.assertEqual([body["title"] for _, _, body in self.written()], ["good", "bad", "better"])

    def test_the_script_fetches_what_was_asked(self):
        self.write("2030-01-08.md", "# x\n\n## 09:00 , full\n- created: Reply (D0ROBIN000)\n- other line\n")
        self.talk(test_changes.message("2030-01-08T17:12:00Z"))
        self.step("check")
        self.step("look", {"searches": ["seeds", "none", "broken"], "open": ["junk"], "pulls": ["bad name"], "notes": "wrong type"})
        judge = self.read("judge.md")
        self.assertIn("## Slack search: seeds\n- 12-26 17:20 Robin in seeds: exact words\n  https://link".split("\n")[0], judge)
        self.assertIn("Robin in seeds: exact words\n  https://link", judge)
        self.assertIn("## Slack search: none\nnothing found", judge)
        self.assertIn("## broken\nnot read", judge)
        self.assertIn("not a Slack link", judge)
        self.assertIn("not owner/repo#number", judge)
        self.assertIn("- 09:00 created: Reply (D0ROBIN000)", judge)
        self.assertNotIn("other line", judge)

    def test_cleared_items_stay_out_of_the_judges_packet(self):
        self.save("slack.json", {"to": [test_changes.message("2030-01-08T17:12:00Z", channel=name) for name in ("C0SEEDS0000", "C0GARDEN000")]})
        self.save("talk.json", {"C0SEEDS0000": [dict(test_changes.message("2030-01-08T17:12:00Z", channel="C0SEEDS0000"), content="blue seeds")],
                                "C0GARDEN000": [dict(test_changes.message("2030-01-08T17:12:00Z", channel="C0GARDEN000"), content="red roses")]})
        items = self.step("check")["items"]
        packet = self.read("packet.md")
        blue = "S1" if packet.index("blue seeds") < packet.index("red roses") else "S2"
        judge = self.judge(self.step("sort", {item: {"go": "note", "note": "seeds are blue"} if item == blue else {"go": "judge", "why": "roses"} for item in items}))
        self.assertIn("%s (seeds are blue)" % blue, judge)
        self.assertIn("red roses", judge)
        self.assertNotIn("blue seeds", judge)
        self.assertIn("## Open cards", judge)

    def test_the_rules_leave_out_what_only_a_full_run_needs(self):
        for name, skipped in steps.RULES:
            text = steps.read_text("%s/references/%s.md" % (steps.GUIDE, name))
            self.assertTrue(text, name)
            for heading in skipped:
                self.assertIn("\n## " + heading, text, name)
                self.assertNotIn("\n## " + heading, steps.without(text, skipped))


if __name__ == "__main__":
    unittest.main()
