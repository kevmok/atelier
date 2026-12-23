#!/usr/bin/env python3
"""Keeps the user's Slack status on what they work on. `steps.py check` calls it on every run.

  slack_status.py            what it would set now, changing nothing
  slack_status.py set        sets it now, also over a status they typed themselves
  slack_status.py on | off   for the sweep's runs; off also clears one this script set

Rules: a status they typed stays. If they clear one of these, it stays away for the day. It changes
at most every 45 minutes, or at once for a meeting, and Slack clears it an hour after their last
message and at the end of the workday. No model and no message text: the phrases come from
slack-status.md in the private folder. macOS only: it uses agent-slack's sign-in from the keychain.
State: slack-status.json in the private state folder. Works on Python 3.8.
"""

import json
import os
import random
import re
import sqlite3
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

import changes

RECENT = timedelta(minutes=45)
KEEP = timedelta(minutes=45)
SAME_PHRASE = timedelta(hours=2)
AFTER_LAST = timedelta(minutes=60)
NOT_A_MEETING = re.compile(r"\b(hold|focus|block|lunch|ooo|out of office|commute|gym|personal|reminder)\b", re.I)


# --- Slack -----------------------------------------------------------------------------


def secret(account):
    done = subprocess.run(["security", "find-generic-password", "-s", "agent-slack", "-a", account, "-w"],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15)
    return done.stdout.decode().strip()


def connect(cfg):
    """A function for one Slack call with agent-slack's sign-in. curl reads it from stdin, so no
    process list shows it."""
    def slack(method, **params):
        token, cookie = secret("xoxc:" + cfg.workspace), secret("xoxd")
        if not token or not cookie:
            raise RuntimeError("agent-slack is not signed in")
        cookie = cookie if "%" in cookie else urllib.parse.quote(cookie, safe="")
        config = 'url = "%s/api/%s"\nheader = "Cookie: d=%s"\ndata = "%s"\nsilent\nmax-time = 15\n' % (
            cfg.workspace, method, cookie, urllib.parse.urlencode(dict(params, token=token)))
        done = subprocess.run(["curl", "-K", "-"], input=config.encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20)
        answer = json.loads(done.stdout.decode() or "{}")
        if not answer.get("ok"):
            raise RuntimeError("Slack: %s" % (answer.get("error") or "no answer"))
        return answer
    return slack


def current(call):
    profile = call("users.profile.get")["profile"]
    return {"text": profile.get("status_text") or "", "emoji": profile.get("status_emoji") or ""}


def put(call, text, emoji, until):
    call("users.profile.set", profile=json.dumps({"status_text": text, "status_emoji": emoji, "status_expiration": until}))


# --- what they work on ------------------------------------------------------------------


def read_phrases(path):
    """({group: [(emoji, text)]}, {project: group}, the group for the rest)"""
    phrases, projects, rest, group = {}, {}, None, None
    with open(path, encoding="utf-8") as handle:
        for line in re.sub(r"(?s)<!--.*?-->", "", handle.read()).splitlines():
            head = re.match(r"## (\w+)(?:: (.+))?$", line.strip())
            item = re.match(r"- (:[^\s:]+:) (.+)$", line.strip())
            if head:
                group = head.group(1)
                phrases[group] = []
                for name in filter(None, map(str.strip, (head.group(2) or "").split(","))):
                    if name == "*":
                        rest = group
                    else:
                        projects[name] = group
            elif item and group:
                phrases[group].append((item.group(1), item.group(2)))
    return phrases, projects, rest


def project_of(title, group_id, spaces):
    """The project for a chat: its thread group, else the project whose name or words are in the title."""
    for space in spaces:
        if group_id and space.get("group_id") == group_id:
            return space["id"]
    title = title.lower()
    for space in spaces:
        for word in [space.get("name") or ""] + (space.get("words") or []):
            if len(word) > 3 and re.search(r"\b%s\b" % re.escape(word.lower()), title):
                return space["id"]
    return None


def typed(path, since, now):
    """[(when, chat title, group id)] for the messages the user typed in T3."""
    base = sqlite3.connect("file:%s?mode=ro" % urllib.request.pathname2url(path), uri=True, timeout=5)
    stamp = "%Y-%m-%dT%H:%M:%S.000Z"
    try:
        rows = base.execute(
            """SELECT m.created_at, m.payload_json, t.payload_json FROM orchestration_v2_projection_messages m
               JOIN orchestration_v2_projection_threads t ON t.thread_id = m.thread_id
               WHERE m.role = 'user' AND m.created_at > ? AND m.created_at <= ? ORDER BY m.created_at""",
            (since.strftime(stamp), now.strftime(stamp))).fetchall()
    finally:
        base.close()
    found = []
    for at, message, thread in rows:
        message, thread = json.loads(message), json.loads(thread)
        if message.get("createdBy") == "user" and not (message.get("text") or "").startswith("Scheduled run"):
            found.append((changes.parse_time(at), thread.get("title") or "", (thread.get("group") or {}).get("id")))
    return found


def main_group(messages, spaces, projects, rest):
    """The group with the most five-minute slots. The latest one wins a tie. Chats that belong to
    no project count half, so side questions don't hide the real work."""
    slots, latest = {}, {}
    for at, title, group_id in messages:
        group = projects.get(project_of(title, group_id, spaces), rest)
        slots.setdefault(group, set()).add(int(at.timestamp() // 300))
        latest[group] = at
    return max(slots, key=lambda group: (len(slots[group]) * (1 if group != rest else 0.5), latest[group])) if slots else None


def meeting_end(briefing, now):
    """When the call they are in ends, or None."""
    ends = []
    for call in briefing.get("meetings") or []:
        try:
            start, end = changes.parse_time(call["start"]), changes.parse_time(call["end"])
        except (KeyError, TypeError, ValueError):
            continue
        skipped = (call.get("choice") or {}).get("go") is False
        if start - timedelta(minutes=2) <= now < end - timedelta(minutes=2) and not skipped and not NOT_A_MEETING.search(call.get("title") or ""):
            ends.append(end)
    return max(ends) if ends else None


# --- choosing --------------------------------------------------------------------------


def wanted(args, now):
    """(group, until) or (None, None) when there is nothing to show."""
    try:
        end = meeting_end(changes.read_briefing(args), now)
    except (OSError, ValueError):
        end = None
    if end:
        return "meeting", end
    messages = typed(args.db, now - RECENT, now)
    if not messages:
        return None, None
    _, projects, rest = read_phrases(args.cfg.file("slack-status.md"))
    spaces = changes.call_queue(args.queue_url, "/spaces")["spaces"]
    day_ends = changes.local(now).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(hours=args.cfg.end)
    return main_group(messages, spaces, projects, rest), min(messages[-1][0] + AFTER_LAST, day_ends)


def choose(phrases, state, group, now, pick=random.choice):
    """The phrase to show: the one there now while it is fresh, else another of the group."""
    lines = phrases[group]
    if state.get("group") == group and state.get("set_at") and now - changes.parse_time(state["set_at"]) < SAME_PHRASE:
        return state["emoji"], state["text"]
    return pick([line for line in lines if line[1] != state.get("text")] or lines)


def update(args, now, call=None, force=False):
    """Sets, keeps or leaves the status. Returns one line about what it did."""
    if not force and not args.cfg.slack_status:
        return "off"
    call = call or connect(args.cfg)
    path = os.path.join(os.path.dirname(args.last_run), "slack-status.json")
    try:
        state = changes.read_json(path)
    except (OSError, ValueError):
        state = {}
    today = changes.local(now).strftime("%Y-%m-%d")
    if not force and state.get("paused") == today:
        return "paused for today"
    shown = current(call)
    ours = bool(state.get("text")) and (shown["text"], shown["emoji"]) == (state["text"], state["emoji"])
    if not force:
        if (shown["text"] or shown["emoji"]) and not ours:
            return "their own status stays"
        if state.get("until") and not shown["text"] and not shown["emoji"] and now.timestamp() < state["until"] - 60:
            save(path, {"paused": today})
            return "they cleared it, paused for today"
    group, until = wanted(args, now)
    if group is None or until <= now:
        return "nothing to show"
    set_at = changes.parse_time(state["set_at"]) if ours else None
    if ours and group != state["group"] and "meeting" not in (group, state["group"]) and now - set_at < KEEP and not force:
        group = state["group"]  # too soon to change again
    emoji, text = choose(read_phrases(args.cfg.file("slack-status.md"))[0], state if ours else {"text": state.get("text")}, group, now)
    until = int(until.timestamp())
    same = ours and text == state["text"]
    if not (same and until == state.get("until")):
        put(call, text, emoji, until)
    save(path, {"group": group, "text": text, "emoji": emoji, "until": until,
                "set_at": state["set_at"] if same else changes.iso(now)})
    return "%s %s" % (emoji, text)


def save(path, state):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as handle:
        json.dump(state, handle, ensure_ascii=False, indent=1)
    os.replace(path + ".tmp", path)


def switch(args, on, call=None):
    """Changes `slackStatus` in settings.json, so it moves to a new computer with the rest."""
    path = os.path.join(os.path.dirname(args.last_run), "slack-status.json")
    state = changes.read_json(path) if os.path.exists(path) else {}
    if not on and state.get("text"):
        call = call or connect(args.cfg)
        shown = current(call)
        if (shown["text"], shown["emoji"]) == (state["text"], state["emoji"]):
            put(call, "", "", 0)
    settings = args.cfg.file("settings.json")
    save(settings, dict(changes.read_json(settings), slackStatus=on))
    save(path, {})
    return "on" if on else "off"


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    command = argv.pop(0) if argv and argv[0] in ("set", "on", "off") else "show"
    args = changes.arguments(argv)
    now = changes.parse_time(args.now) if args.now else datetime.now(timezone.utc)
    if command == "set":
        print(update(args, now, force=True))
    elif command in ("on", "off"):
        print(switch(args, command == "on"))
    else:
        group, until = wanted(args, now)
        print("nothing to show" if group is None else "%s until %s: %s" % (
            group, changes.local(until).strftime("%H:%M"), " / ".join(" ".join(line) for line in read_phrases(args.cfg.file("slack-status.md"))[0][group])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
