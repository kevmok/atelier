"""Settings for the sweep: the Atelier profile and the private sweep folder beside it.

Everything personal lives in ~/.atelier (or $ATELIER_HOME), never in this checkout:
  profile.json          name, hours, time zone, apps, ports (node atelier.mjs setup)
  sweep/settings.json   what the sweep may do, and when (node atelier.mjs sweep)
  sweep/*.md            the watchlist, own rules, repeating updates and Slack status lines
  sweep/state/          logs and message text from recent runs. Never exported.
Works on Python 3.8.
"""

import json
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
GUIDE = os.path.join(ROOT, "sweep")
CLOCK = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
DEFAULTS = {
    "home": "ask",  # "auto": save cards and Home without asking
    "linear": "read",  # "own": also change the user's own issues, within projects.md's limits
    "slackStatus": False,
    "fullRuns": ["10:00", "13:00", "16:30"],
    "slack": {"userId": "", "workspace": "", "name": ""},
    "skipThreads": [],
}


class Config:
    def __init__(self, profile, settings, home):
        self.home_dir = home
        self.folder = os.path.join(home, "sweep")
        self.state = os.path.join(self.folder, "state")
        self.name = profile["displayName"]
        self.role = profile.get("role") or ""
        self.priorities = profile.get("priorities") or []
        self.ignore = profile.get("ignore") or []
        self.apps = profile.get("integrations") or []
        self.zone = profile.get("timeZone") or "UTC"
        self.days = profile.get("workdays") or [1, 2, 3, 4, 5]
        self.start, self.end = profile.get("workdayStart", 9), profile.get("workdayEnd", 17)
        self.interval = profile.get("sweepIntervalMinutes") or 15
        self.queue_url = "http://127.0.0.1:%d" % profile.get("queuePort", 4510)
        self.auto = settings["home"] == "auto"
        self.linear_own = settings["linear"] == "own"
        self.slack_status = settings["slackStatus"]
        self.marks = settings["fullRuns"]
        self.me = settings["slack"]["userId"]
        self.workspace = settings["slack"]["workspace"].rstrip("/")
        self.search_name = settings["slack"]["name"]
        self.skip_threads = settings["skipThreads"]

    def file(self, name):
        return os.path.join(self.folder, name)


def checked(given):
    """The settings with defaults filled in. A typo must not quietly allow more than was meant."""
    unknown = [key for key in given if key not in DEFAULTS and key != "version"]
    if unknown:
        raise ValueError("unknown setting: " + unknown[0])
    settings = dict(DEFAULTS, **given)
    settings["slack"] = dict(DEFAULTS["slack"], **(given.get("slack") or {}))
    if settings["home"] not in ("ask", "auto"):
        raise ValueError("`home` is ask or auto")
    if settings["linear"] not in ("read", "own"):
        raise ValueError("`linear` is read or own")
    if not isinstance(settings["slackStatus"], bool):
        raise ValueError("`slackStatus` is true or false")
    if not isinstance(settings["fullRuns"], list) or not all(isinstance(mark, str) and CLOCK.match(mark) for mark in settings["fullRuns"]):
        raise ValueError("`fullRuns` is a list of times such as 10:00")
    slack = settings["slack"]
    if slack["userId"] and not re.match(r"^[UW][A-Z0-9]{6,}$", slack["userId"]):
        raise ValueError("`slack.userId` starts with U or W")
    if slack["userId"] and not re.match(r"^https://[a-z0-9.-]+\.slack\.com/?$", slack["workspace"]):
        raise ValueError("`slack.workspace` looks like https://example.slack.com")
    return settings


def read_json(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def home_dir():
    return os.path.abspath(os.environ.get("ATELIER_HOME") or os.path.join(os.path.expanduser("~"), ".atelier"))


def load():
    home = home_dir()
    try:
        profile = read_json(os.path.join(home, "profile.json"))
    except FileNotFoundError:
        raise ValueError("no profile. Run node atelier.mjs setup")
    try:
        settings = read_json(os.path.join(home, "sweep", "settings.json"))
    except FileNotFoundError:
        raise ValueError("no sweep settings. Run node atelier.mjs sweep")
    return Config(profile, checked(settings), home)
