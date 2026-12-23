"""Tests for slack_status.py. Invented data, a fake Slack, no network and no keychain.

  python3 -m unittest test_slack_status        (from this folder)
"""

import json
import os
import sys
import unittest
from datetime import timedelta

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import changes  # noqa: E402
import slack_status as status  # noqa: E402
import test_changes  # noqa: E402

NOW = changes.parse_time("2030-01-08T17:20:00Z")  # Tuesday 11:20 Central
SPACES = [{"id": "orchard", "name": "Orchard", "group_id": "g1", "words": ["apples"]}, {"id": "atelier", "name": "Atelier", "words": []}]


class Slack:
    """Remembers the status like Slack does, and what was set."""

    def __init__(self, text="", emoji=""):
        self.text, self.emoji, self.until, self.sets = text, emoji, 0, 0

    def __call__(self, method, **params):
        if method == "users.profile.get":
            return {"ok": True, "profile": {"status_text": self.text, "status_emoji": self.emoji}}
        new = json.loads(params["profile"])
        self.text, self.emoji, self.until, self.sets = new["status_text"], new["status_emoji"], new["status_expiration"], self.sets + 1
        return {"ok": True}


TEMPLATE = os.path.join(changes.config.GUIDE, "templates", "slack-status.md")
PHRASES = """# Lines
## demos: orchard
- :apple: picking apples
- :pear: picking pears
## internal: atelier
- :hammer: building tools
- :wrench: fixing tools
## general: *
- :eyes: thinking
- :brain: thinking more
## meeting
- :calendar: in a call
- :phone: on a call
"""


class Phrases(unittest.TestCase):
    def test_the_template_is_usable(self):
        phrases, projects, rest = status.read_phrases(TEMPLATE)
        self.assertEqual((rest, projects), ("general", {}))
        self.assertIn("meeting", phrases)
        for group, lines in phrases.items():
            self.assertGreater(len(lines), 1, group)
            for emoji, text in lines:
                self.assertRegex(emoji, r"^:[a-z0-9_+-]+:$")
                self.assertLessEqual(len(text), 80)
                self.assertNotRegex(text, r"[<>&]")  # Slack rewrites these, so it would look like his own


class Work(unittest.TestCase):
    def group(self, *chats):
        messages = [(NOW - timedelta(minutes=ago), title, group) for ago, title, group in chats]
        return status.main_group(sorted(messages), SPACES, {"orchard": "demos", "atelier": "internal"}, "general")

    def test_thread_group_then_words_in_the_title(self):
        self.assertEqual(status.project_of("Anything", "g1", SPACES), "orchard")
        self.assertEqual(status.project_of("Count the apples", None, SPACES), "orchard")
        self.assertIsNone(status.project_of("Pineapples", None, SPACES))

    def test_most_time_wins_not_most_messages(self):
        self.assertEqual(self.group((40, "x", "g1"), (30, "x", "g1"), (2, "Atelier", None), (2, "Atelier", None), (1, "Atelier", None)), "demos")

    def test_side_questions_count_half(self):
        self.assertEqual(self.group((30, "x", "g1"), (1, "What is Rune?", None)), "demos")
        self.assertEqual(self.group((30, "a", None), (20, "b", None), (10, "c", None), (40, "x", "g1")), "general")
        self.assertIsNone(self.group())

    def test_meetings(self):
        def end(title="Weekly", start="2030-01-08T11:15:00-06:00", **extra):
            return status.meeting_end({"meetings": [dict({"title": title, "start": start, "end": "2030-01-08T11:45:00-06:00"}, **extra)]}, NOW)
        self.assertEqual(changes.iso(end()), "2030-01-08T17:45:00Z")
        self.assertIsNone(end(start="2030-01-08T11:30:00-06:00"))
        self.assertIsNone(end(title="Focus block"))
        self.assertIsNone(end(choice={"go": False}))


class Update(test_changes.Case):
    def setUp(self):
        super().setUp()
        self.settings(slackStatus=True)
        self.write("home/sweep/slack-status.md", PHRASES)
        self.phrases = status.read_phrases(self.path("home/sweep/slack-status.md"))[0]
        self.args = changes.arguments(self.flags())
        base = status.sqlite3.connect(self.path("state.sqlite"))
        base.execute("INSERT INTO orchestration_v2_projection_threads VALUES ('t', ?)", (json.dumps({"title": "Atelier page"}),))
        base.commit()
        base.close()
        self.server.spaces = SPACES
        self.typed("2030-01-08T17:15:00.000Z")

    def typed(self, at, thread="t"):
        base = status.sqlite3.connect(self.path("state.sqlite"))
        base.execute("INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, 'r', 'user', ?, ?)",
                     (at + thread, thread, at, json.dumps({"createdBy": "user", "text": "hi"})))
        base.commit()
        base.close()

    def run_at(self, slack, minutes=0, **more):
        return status.update(self.args, NOW + timedelta(minutes=minutes), call=slack, **more)

    def test_sets_it_with_an_end(self):
        slack = Slack()
        self.run_at(slack)
        self.assertIn((slack.emoji, slack.text), self.phrases["internal"])
        self.assertEqual(slack.until, int(changes.parse_time("2030-01-08T18:15:00Z").timestamp()))

    def test_off_touches_nothing(self):
        self.settings(slackStatus=False)
        self.args = changes.arguments(self.flags())
        slack = Slack()
        self.assertEqual((self.run_at(slack), slack.sets), ("off", 0))

    def test_their_own_status_stays(self):
        slack = Slack("Out today", ":palm_tree:")
        self.assertEqual((self.run_at(slack), slack.sets), ("their own status stays", 0))
        self.run_at(slack, force=True)
        self.assertEqual(slack.sets, 1)

    def test_they_clear_one_and_it_stays_away_for_the_day(self):
        slack = Slack()
        self.run_at(slack)
        slack.text = slack.emoji = ""
        self.assertIn("paused", self.run_at(slack, 15))
        self.assertIn("paused", self.run_at(slack, 30))
        self.assertEqual(slack.sets, 1)
        self.typed("2030-01-09T17:15:00.000Z")
        self.run_at(slack, 24 * 60)
        self.assertEqual(slack.sets, 2)

    def test_the_same_work_keeps_its_phrase_and_moves_the_end(self):
        slack = Slack()
        self.run_at(slack)
        text, until = slack.text, slack.until
        self.run_at(slack, 15)
        self.assertEqual(slack.sets, 1, "nothing changed, so no call")
        self.typed("2030-01-08T17:40:00.000Z")
        self.run_at(slack, 30)
        self.assertEqual((slack.text, slack.until), (text, until + 25 * 60))

    def test_other_work_waits_and_a_meeting_does_not(self):
        slack = Slack()
        self.run_at(slack)
        first = slack.text
        base = status.sqlite3.connect(self.path("state.sqlite"))
        base.execute("INSERT INTO orchestration_v2_projection_threads VALUES ('d', ?)", (json.dumps({"title": "Demo", "group": {"id": "g1"}}),))
        base.commit()
        base.close()
        for minute in ("21", "27", "33", "39", "45", "51", "57"):
            self.typed("2030-01-08T17:%s:00.000Z" % minute, "d")
        self.run_at(slack, 30)
        self.assertEqual(slack.text, first)
        self.run_at(slack, 46)
        self.assertIn((slack.emoji, slack.text), self.phrases["demos"])
        self.server.briefing = dict({"at": "x"}, **{"meetings": [{"title": "Weekly", "start": "2030-01-08T18:15:00Z", "end": "2030-01-08T18:45:00Z"}]})
        self.run_at(slack, 56)
        self.assertIn((slack.emoji, slack.text), self.phrases["meeting"])
        self.assertEqual(slack.until, int(changes.parse_time("2030-01-08T18:45:00Z").timestamp()))

    def test_switching_off_clears_only_its_own(self):
        slack = Slack()
        self.run_at(slack)
        status.switch(self.args, False, call=slack)
        self.assertEqual((slack.text, slack.emoji), ("", ""))
        self.assertIs(changes.arguments(self.flags()).cfg.slack_status, False)
        self.save("slack-status.json", {"text": "x", "emoji": ":x:"})
        mine = Slack("Out today", ":palm_tree:")
        status.switch(self.args, False, call=mine)
        self.assertEqual(mine.text, "Out today")


if __name__ == "__main__":
    unittest.main()
