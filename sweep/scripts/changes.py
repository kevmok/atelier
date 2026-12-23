#!/usr/bin/env python3
"""Cheap check before a sweep: did anything change since the last one?

Prints one JSON object:
  {"run": bool, "full": bool, "why": [...], "since": ISO, "slack": [permalink],
   "threads": [id], "cards": [id], "meetings": [{"title", "start", "reason": "soon"|"ended"}],
   "errors": ["<source>: <what failed>"]}

"full" false means a short run: the lists hold everything new since "since", so read only those.
It is true for the first run of the day, the marks, a failed source and a cut Slack list.

Reads Slack (agent-slack, when settings name a Slack user), T3's database (read-only) and the local
queue. Changes nothing and never prints message text. Works on Python 3.8, which has no zoneinfo.
"""

import argparse
import concurrent.futures
import glob
import json
import os
import re
import shlex
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

import config

HOME = os.path.expanduser("~")
MARGIN = timedelta(minutes=2)
SEEN_SLACK = timedelta(minutes=4)  # a run may write its start a little early
NOTES_DELAY = timedelta(minutes=20)  # meeting notes often appear 15 to 30 minutes after a call
PREP = timedelta(minutes=25)  # the latest useful time before a call to change its prep
FIRST_PAGE, WIDE_PAGE = 8, 40  # agent-slack makes one request per result, about 0.25 s each
SLACK_TIMEOUT = 20
ACTIVE = ("queued", "preparing", "starting", "running", "waiting")


# --- time ---------------------------------------------------------------------------


def use_zone(zone):
    os.environ["TZ"] = zone
    time.tzset()


def parse_time(text):
    """ISO text to an aware UTC datetime. No offset means the user's time zone."""
    text = text.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    text = re.sub(r"\.(\d+)", lambda m: "." + (m.group(1) + "000000")[:6], text)
    return datetime.fromisoformat(text).astimezone(timezone.utc)


def iso(moment):
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def local(moment):
    return moment.astimezone()


def day_start(day):
    """Local midnight of a date, as UTC. Goes through mktime so DST is right."""
    return datetime.fromtimestamp(time.mktime(day.timetuple()), timezone.utc)


# --- decisions (no I/O) ---------------------------------------------------------------


def in_work_hours(now, cfg):
    """A run at the end of the day may start a few minutes late."""
    here = local(now)
    minutes = here.hour * 60 + here.minute
    return here.isoweekday() % 7 in cfg.days and cfg.start * 60 <= minutes < cfg.end * 60 + 15


def fixed_runs(now, last, marks):
    """Reasons for a full run whatever the sources say. `last` is the last full run."""
    if last is None:
        return ["no earlier full run"]
    here = local(now)
    if local(last).date() < here.date():
        return ["first run of the day"]
    due = []
    for mark in sorted(marks):
        hour, minute = mark.split(":")
        if local(last) < here.replace(hour=int(hour), minute=int(minute), second=0, microsecond=0) <= here:
            due.append(mark)
    return ["%s full run (every source)" % due[-1]] if due else []


def card_links(cards):
    """Slack channels and T3 threads that open cards point to."""
    channels, threads = set(), set()
    for card in cards:
        if card.get("thread_id"):
            threads.add(card["thread_id"])
        for link in card.get("source_links") or []:
            found = re.search(r"slack\.com/archives/([A-Z0-9]+)", link)
            if found:
                channels.add(found.group(1))
            if link.startswith("t3:"):
                threads.add(link[3:].split("#")[0])
    return channels, threads


def listed_before(path, last):
    """Messages the last run was given, if it finished. The search reaches back over its edge, so
    the same message can come twice."""
    try:
        seen = read_json(path)
        done = last is not None and last >= parse_time(seen["run_at"]) - SEEN_SLACK
        return set(seen["slack"]) if done else set()
    except (OSError, ValueError, KeyError, TypeError):
        return set()


def slack_changes(found, me, since, now, channels, before=frozenset()):
    """found: {search name: [message]}. Returns (reasons, permalinks)."""
    labels = {"to": "to the user", "name": "naming the user", "watch": "in watched channels", "from": "from the user where a card is open"}
    seen, links, why = set(), [], []
    for name in ("to", "name", "watch", "from"):
        count = 0
        for message in found.get(name) or []:
            author = message.get("author") or {}
            key = (message.get("channel_id"), message.get("ts"))
            sent = float(message.get("ts") or 0)
            if key in seen or not since.timestamp() < sent <= now.timestamp():
                continue
            if author.get("bot_id") or author.get("user_id") in (None, "USLACKBOT") or message.get("permalink") in before:
                continue
            mine = author["user_id"] == me
            if mine and name != "from":
                continue
            seen.add(key)
            if message.get("permalink"):
                links.append(message["permalink"])
            # The user's own message is always listed, because it can answer a card or hold a promise.
            # It starts a run only where it may close an open card.
            count += not mine or key[0] in channels
        if count:
            why.append("%d new Slack message%s %s" % (count, "" if count == 1 else "s", labels[name]))
    return why, links


def card_changes(cards, last, now):
    """Cards whose deadline arrived (its day began) or passed since the last run."""
    ids = []
    for card in cards:
        text = card.get("deadline")
        if not text:
            continue
        if re.match(r"^\d{4}-\d{2}-\d{2}$", text):
            day = datetime.strptime(text, "%Y-%m-%d").date()
            moments = [day_start(day), day_start(day + timedelta(days=1))]
        else:
            due = parse_time(text)
            moments = [day_start(local(due).date()), due]
        if any(last < moment <= now for moment in moments):
            ids.append(card["id"])
    return ids


def answered_cards(changed, since, now):
    """Cards the user said yes to or took up again on Home. Each may need its work prepared now."""
    return [change["card_id"] for change in changed
            if change.get("what") in ("agree", "resume") and not change.get("undone_at")
            and since < parse_time(change["created_at"]) <= now]


def meeting_changes(meetings, last, now, interval=15):
    """Lists each meeting twice: once just before it, and once when its notes should be ready."""
    early = PREP + timedelta(minutes=interval + 5)  # wide enough that one run always falls in it
    listed = []
    for meeting in meetings:
        start = parse_time(meeting["start"])
        reasons = []
        if start - early <= now <= start - PREP and last < start - early:
            reasons.append("soon")
        if meeting.get("end") and last < parse_time(meeting["end"]) + NOTES_DELAY <= now:
            reasons.append("ended")
        listed += [{"title": meeting.get("title"), "start": meeting["start"], "reason": reason} for reason in reasons]
    return listed


def meeting_reasons(listed):
    why = []
    for reason, text in (("soon", "starting soon"), ("ended", "ended, notes to read")):
        count = sum(meeting["reason"] == reason for meeting in listed)
        if count:
            why.append("%d meeting%s %s" % (count, "" if count == 1 else "s", text))
    return why


# --- sources --------------------------------------------------------------------------


def read_watchlist(path):
    """(watched channels, channels to leave out)"""
    with open(path, encoding="utf-8") as handle:
        text = re.sub(r"(?s)<!--.*?-->", "", handle.read())

    def section(title):
        found = re.search(r"(?ms)^## %s\s*$(.*?)(?=^## |\Z)" % title, text)
        return found.group(1) if found else ""

    watched = []
    for line in section("Watched channels").splitlines():
        found = re.match(r"\s*[-*]\s+.*?(#[\w-]+|\b[CG][A-Z0-9]{8,}\b)", line)
        if found:
            watched.append(found.group(1))
    noise = [name for line in section("Noise").splitlines() if "exclude" in line.lower() for name in re.findall(r"#[\w-]+", line)]
    return watched, noise


def slack_searches(me, name, watched, noise):
    minus = "".join(" -in:" + channel for channel in noise)
    keep = [channel for channel in watched if channel not in noise]
    spell = lambda channel: "in:" + channel if channel.startswith("#") else "in:<#%s>" % channel
    searches = {"to": "to:<@%s>%s" % (me, minus), "from": "from:<@%s>" % me}
    if name:
        searches["name"] = name + minus
    if keep:
        searches["watch"] = " ".join(map(spell, keep))  # several in: filters mean any of them
    return searches


def slack_command(given):
    """The agent-slack command, found even with the short PATH a background app gets."""
    if given:
        return shlex.split(given), None
    path = shutil.which("agent-slack")
    if not path:
        installed = sorted(glob.glob(HOME + "/.nvm/versions/node/*/bin/agent-slack"), key=os.path.getmtime)
        if not installed:
            raise RuntimeError("agent-slack is not installed")
        path = installed[-1]
    # Its first line is `env node`, so node's folder has to be on PATH too.
    return [path], os.path.dirname(path)


def slack_search(command, folder, query, after, limit):
    env = dict(os.environ, AGENT_SLACK_NO_UPDATE_CHECK="1")
    if folder:
        env["PATH"] = folder + os.pathsep + env.get("PATH", "/usr/bin:/bin")
    done = subprocess.run(
        command + ["search", "messages", query, "--after", after, "--limit", str(limit), "--max-content-chars", "1"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, env=env, timeout=SLACK_TIMEOUT,
    )
    if done.returncode:
        raise RuntimeError("agent-slack exit %d" % done.returncode)
    # An empty result prints {} with exit 0.
    return json.loads(done.stdout.decode("utf-8") or "{}").get("messages") or []


def read_slack(command, folder, queries, since, limit):
    """Every search at once, newest first. Returns ({name: messages}, names cut at the limit)."""
    after = str(local(since).date() - timedelta(days=1))  # after: excludes its own day
    if not queries:
        return {}, []
    with concurrent.futures.ThreadPoolExecutor(len(queries)) as pool:
        jobs = {name: pool.submit(slack_search, command, folder, query, after, limit) for name, query in queries.items()}
        found = {name: job.result() for name, job in jobs.items()}
    cut = [name for name, messages in found.items()
           if len(messages) >= limit and float(messages[-1].get("ts") or 0) > since.timestamp()]
    return found, cut


def read_threads(path, since, now, linked, skip=()):
    """Threads with a finished turn, or a message from the user where a card is open."""
    if not os.path.exists(path):
        raise FileNotFoundError("no T3 database")
    base = sqlite3.connect("file:%s?mode=ro" % urllib.request.pathname2url(path), uri=True, timeout=5)
    try:
        window = (since.strftime("%Y-%m-%dT%H:%M:%S.000Z"), now.strftime("%Y-%m-%dT%H:%M:%S.999Z"))
        ended = base.execute(
            """SELECT r.thread_id FROM orchestration_v2_projection_runs r
               JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
               LEFT JOIN orchestration_v2_projection_messages u
                 ON u.message_id = json_extract(r.payload_json, '$.userMessageId')
               WHERE r.completed_at > ? AND r.completed_at <= ? AND r.status IN ('completed', 'failed')
                 AND coalesce(json_extract(t.payload_json, '$.lineage.relationshipToParent'), '') <> 'subagent'
                 AND json_extract(u.payload_json, '$.scheduledTaskId') IS NULL
                 AND json_extract(u.payload_json, '$.idleCompaction') IS NULL
                 AND EXISTS (SELECT 1 FROM orchestration_v2_projection_messages a
                             WHERE a.run_id = r.run_id AND a.role = 'assistant')""", window)
        ended = {row[0] for row in ended}
        busy = base.execute(
            """SELECT thread_id FROM orchestration_v2_projection_runs
               WHERE requested_at <= ? AND (completed_at > ? OR (completed_at IS NULL AND status IN (%s)))"""
            % ",".join("?" * len(ACTIVE)), (window[1], window[1]) + ACTIVE)
        busy = {row[0] for row in busy}
        typed = base.execute(
            """SELECT DISTINCT thread_id FROM orchestration_v2_projection_messages
               WHERE created_at > ? AND created_at <= ? AND role = 'user'
                 AND json_extract(payload_json, '$.createdBy') = 'user'
                 AND json_extract(payload_json, '$.scheduledTaskId') IS NULL""", window)
        typed = {row[0] for row in typed}
    finally:
        base.close()
    # The sweep skips a running thread, so it counts when that turn ends, unless a card points to it.
    return sorted(((ended - busy) | ((ended | typed) & linked)) - set(skip))


def call_queue(url, path, body=None, method=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(url.rstrip("/") + path, data=data, headers={"content-type": "application/json"} if data else {}, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=5) as reply:
        return json.loads(reply.read().decode("utf-8"))


read_json = config.read_json


# --- the check ------------------------------------------------------------------------


def failure(error):
    """What failed, without output from the tool, which could hold message text."""
    if isinstance(error, subprocess.TimeoutExpired):
        return "timed out after %d s" % SLACK_TIMEOUT
    if isinstance(error, (RuntimeError, ValueError, FileNotFoundError)) and not isinstance(error, json.JSONDecodeError):
        return str(error)[:120]
    return type(error).__name__


def answer(**known):
    """The output, with every key always there."""
    out = {"run": False, "full": False, "why": [], "since": None, "slack": [], "threads": [], "cards": [], "meetings": [], "errors": []}
    out.update(known)
    return out


def check(args, now):
    cfg = args.cfg
    out = answer()
    try:
        state = read_json(args.last_run)
        last = parse_time(state["at"])
        last_full = parse_time(state.get("full_at") or state["at"])
    except Exception:
        last = last_full = None
    since = (last or now - timedelta(days=1)) - MARGIN
    out["since"] = iso(since)

    try:
        cards = call_queue(args.queue_url, "/cards?status=open&limit=200")["cards"]
    except Exception as error:
        out["why"].append("the queue is down, so a sweep cannot run")
        out["errors"].append("queue: " + failure(error))
        return out
    channels, linked = card_links(cards)

    why = fixed_runs(now, last_full, cfg.marks)  # a short run just before a mark must not use it up
    if args.full:
        why.insert(0, "the user asked for a full run")
    fixed = bool(why)
    if last is not None:
        out["cards"] = card_changes(cards, last, now)
        if out["cards"]:
            count = len(out["cards"])
            why.append("%d card deadline%s reached" % (count, "" if count == 1 else "s"))
        try:
            changed = call_queue(args.queue_url, "/card-changes?since=%s&limit=200" % iso(since))["changes"]
            answered = [card for card in dict.fromkeys(answered_cards(changed, since, now)) if card not in out["cards"]]
            out["cards"] += answered
            if answered:
                count = len(answered)
                why.append("%d card%s the user said yes to or took up again" % (count, "" if count == 1 else "s"))
        except Exception as error:
            out["errors"].append("card changes: " + failure(error))
            why.append("the user's card changes could not be read")
        try:
            out["meetings"] = meeting_changes(read_briefing(args).get("meetings") or [], last, now, cfg.interval)
            why += meeting_reasons(out["meetings"])
        except Exception as error:
            out["errors"].append("briefing: " + failure(error))
            why.append("the Home briefing could not be read")

    try:
        out["threads"] = read_threads(args.db, since, now, linked, cfg.skip_threads)
        if out["threads"]:
            count = len(out["threads"])
            why.append("%d T3 thread%s changed" % (count, "" if count == 1 else "s"))
    except Exception as error:
        out["errors"].append("t3: " + failure(error))
        why.append("T3 could not be read")

    cut = []
    if cfg.me:
        try:
            watched, noise = read_watchlist(cfg.file("watchlist.md"))
            command, folder = slack_command(args.slack_cmd)
            queries = slack_searches(cfg.me, cfg.search_name, watched, noise)
            found, cut = read_slack(command, folder, queries, since, FIRST_PAGE)
            if cut and not fixed and not out["errors"]:  # a short run needs the whole list, a full run does not
                wider, cut = read_slack(command, folder, {name: queries[name] for name in cut}, since, WIDE_PAGE)
                found.update(wider)
            reasons, out["slack"] = slack_changes(found, cfg.me, since, now, channels, listed_before(args.seen, last))
            why += reasons
            if cut:
                why.append("there are more Slack results, so the list is cut")
        except Exception as error:
            out["errors"].append("slack: " + failure(error))
            why.append("Slack could not be read")

    out["why"] = why
    out["run"] = bool(why)
    out["full"] = bool(fixed or cut or out["errors"])
    return out


def log_skipped(args, now):
    counts = dict.fromkeys(("created", "updated", "suppressed", "rejected", "resolved", "skipped_like_dismissed"), 0)
    call_queue(args.queue_url, "/sweep-runs", {"started_at": iso(now), "status": "ok", "counts": counts, "note": "no changes"})


def read_briefing(args):
    return call_queue(args.queue_url, "/briefing")


def keep_home_current(args):
    """Home calls a briefing old by its `at`, so a run that found nothing moves it. Sending one
    section back unchanged does that, and the queue keeps the times of the guide and the signals."""
    briefing = read_briefing(args)
    if briefing.get("at"):
        call_queue(args.queue_url, "/briefing", {"unavailable": briefing.get("unavailable") or []}, "PATCH")


def arguments(argv, cfg=None):
    cfg = cfg or config.load()
    env = os.environ.get
    parser = argparse.ArgumentParser(description="Did anything change since the last sweep?")
    parser.add_argument("--now", default=env("SWEEP_NOW"), help="ISO time to use as now")
    parser.add_argument("--last-run", default=os.path.join(cfg.state, "last-run.json"))
    parser.add_argument("--db", default=env("SWEEP_T3_DB", HOME + "/.t3/userdata/statev2.sqlite"))
    parser.add_argument("--queue-url", default=env("SWEEP_QUEUE_URL", cfg.queue_url))
    parser.add_argument("--slack-cmd", default=env("SWEEP_SLACK_CMD"), help="command to use for agent-slack")
    parser.add_argument("--full", action="store_true", help="a full run now, whatever changed and whatever the hour")
    args = parser.parse_args(argv)
    args.cfg = cfg
    args.seen = os.path.join(os.path.dirname(args.last_run), "seen.json")
    use_zone(cfg.zone)
    return args


def main(argv=None):
    args = arguments(argv)
    now = parse_time(args.now) if args.now else datetime.now(timezone.utc)
    print(json.dumps(check(args, now), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ValueError as error:
        print("Atelier sweep: %s" % error, file=sys.stderr)
        sys.exit(1)
