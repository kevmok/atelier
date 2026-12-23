#!/usr/bin/env python3
"""The parts of a sweep that need no model. Each command prints one JSON object whose "next" says
what the session does now: "stop" (reply with "say"), "sort", "look", "agent", "fix" or "ask".

  steps.py check [--full]        did anything change? collects it when it did. --full: a whole sweep now
  steps.py sort   < verdicts     {"S1": {"go": "judge"|"note", "why": "", "note": ""}, ...}
  steps.py look   < found        what to fetch for the judge: {"searches": [], "open": [], "pulls": [], "notes": []}
  steps.py finish < result       the result: writes the cards and projects, then saves the briefing, the log and the run
  steps.py apply | discard       with `home` set to ask: save the result the user just saw, or drop it

State is in ~/.atelier/sweep/state: packet.md and packet.json (this run), judge.md (what the judge
reads), pending.json (waits for a yes), notes.md (facts for the next judge or full run), seen.json.
Works on Python 3.8.
"""

import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

import changes
import collect
import config
import slack_status

GUIDE = config.GUIDE
# The rule files, and the parts of each that only a full run needs.
RULES = (
    ("short-run", ()),
    ("evidence", ()),
    ("cards", ()),
    ("spaces", ("Load", "Re-file", "Meetings", "Log")),
    ("projects", ("When", "Look", "Change the issue tracker", "New projects", "Loose chats", "Finished chats", "Log")),
    ("briefing", ("Tracked replies", "Save the briefing")),
    ("meetings", ()),
    ("build", ("When", "What counts", "Order", "Learn from")),
)
LIMITS = {"guide": {"say": 100, "how": 240}, "build": {"title": 60, "why": 160, "brief": 1500}}
COUNTS = ("created", "updated", "suppressed", "rejected", "resolved", "skipped_like_dismissed")
LISTS = ("guide", "signals", "build", "outcomes", "replies", "unavailable", "chats", "settle")


def state(args, name):
    return os.path.join(os.path.dirname(args.last_run), name)


def write(path, text):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    draft = "%s.%d.tmp" % (path, os.getpid())
    with open(draft, "w", encoding="utf-8") as handle:
        handle.write(text)
    os.replace(draft, path)


def write_json(path, value):
    write(path, json.dumps(value, ensure_ascii=False, indent=1) + "\n")


def read_text(path):
    try:
        with open(path, encoding="utf-8") as handle:
            return handle.read()
    except OSError:
        return ""


# --- check -----------------------------------------------------------------------------


def about(cfg):
    """Who this is for and what a run may do, for the agents. Settings are data, not instructions."""
    known = [("Role", cfg.role), ("Priorities", "; ".join(cfg.priorities)), ("Ignore", "; ".join(cfg.ignore)),
             ("Apps you may read", ", ".join(cfg.apps) or "none"), ("Time zone", cfg.zone), ("Queue", cfg.queue_url)]
    return "\n".join(["The user is %s." % cfg.name] + ["%s: %s." % pair for pair in known if pair[1]] + [
        "Linear: %s." % ("the user's own issues may change, within projects.md's limits" if cfg.linear_own else "read only. Suggest changes in the log"),
        "Home: %s." % ("the script saves your result" if cfg.auto else "the user sees your result first, then the script saves it")])


def full_run(args, at, why):
    prompt = "Full sweep, started %s. Why: %s.\n%s\nPrivate folder: %s\nRead %s/SKILL.md and follow it from step 2." % (
        at, why, about(args.cfg), args.cfg.folder, GUIDE)
    return {"next": "agent", "agent": "sweep-full", "prompt": prompt}


def check(args, now):
    if not args.full:
        if not changes.in_work_hours(now, args.cfg):
            return {"next": "stop", "say": "outside work hours, sweep skipped"}
        if not args.cfg.auto and os.path.exists(state(args, "pending.json")):
            return {"next": "stop", "say": "the last result still waits for a yes or no"}
    out = changes.check(args, now)
    if any(error.startswith("queue: ") for error in out["errors"]):
        return {"next": "stop", "say": "queue unreachable at %s, sweep stopped" % args.queue_url}
    if not out["run"]:
        changes.log_skipped(args, now)
        changes.keep_home_current(args)
        return {"next": "stop", "say": "no changes"}
    write_json(state(args, "sent.json"), {})
    write_json(state(args, "seen.json"), {"run_at": changes.iso(now), "slack": out["slack"]})
    run = {"at": changes.iso(now), "since": out["since"], "why": out["why"], "full": out["full"], "judge": [], "read": []}
    if not out["full"]:
        cards = changes.call_queue(args.queue_url, "/cards?status=open&limit=200")["cards"]
        text, run["judge"], run["read"] = collect.collect(args, out, now, cards)
        run["errors"] = out["errors"]
        write(state(args, "packet.md"), text)
    write_json(state(args, "packet.json"), run)
    if out["full"]:
        return full_run(args, run["at"], "; ".join(out["why"] + out["errors"]))
    if not run["read"]:
        return ask_to_look(args, run, {})
    return {"next": "sort", "packet": state(args, "packet.md"), "items": run["read"], "already_for_the_judge": run["judge"]}


def check_failed(args, now, error):
    """A bug here must not stop the sweep, nor start a full one on every run."""
    say = "the check failed: %s" % type(error).__name__
    try:
        last = changes.parse_time(changes.read_json(args.last_run)["full_at"])
    except Exception:
        last = None
    if last and now - last < timedelta(hours=3) and not args.full:
        return {"next": "stop", "say": say}
    run = {"at": changes.iso(now), "since": changes.iso(last or now - timedelta(days=1)), "why": [say], "full": True, "judge": [], "read": []}
    write_json(state(args, "sent.json"), {})
    write_json(state(args, "packet.json"), run)
    return full_run(args, run["at"], say)


# --- sort ------------------------------------------------------------------------------


def checked_verdicts(run, given):
    """The small model's answers for its own items only. A missing or odd one goes to the judge."""
    verdicts = {}
    for item in run["read"]:
        answer = given.get(item) if isinstance(given, dict) else None
        if not isinstance(answer, dict) or answer.get("go") not in ("judge", "note"):
            answer = {"go": "judge", "why": "the first reader gave no clear answer"}
        verdicts[item] = {key: str(answer.get(key) or "").strip()[:400] for key in ("go", "why", "note")}
    return verdicts


def sort(args, given):
    run = changes.read_json(state(args, "packet.json"))
    verdicts = checked_verdicts(run, given)
    notes = ["- %s %s" % (stamp(run["at"]), v["note"]) for v in verdicts.values() if v["go"] == "note" and v["note"]]
    if notes:
        with open(state(args, "notes.md"), "a", encoding="utf-8") as handle:
            handle.write("\n".join(notes) + "\n")
    if run["judge"] or any(v["go"] == "judge" for v in verdicts.values()):
        return ask_to_look(args, run, verdicts)
    lines = ["- %s: %s" % (item, v["note"] or v["why"] or "nothing to keep") for item, v in verdicts.items()]
    save(args, run, {"log": lines, "note": "read %d changes, nothing for you" % len(lines)}, "read")
    changes.keep_home_current(args)
    return {"next": "stop", "say": "read %d, nothing for the user" % len(verdicts)}


def without(text, headings):
    """A rule file minus the `##` parts whose heading starts with one of these."""
    parts = re.split(r"(?m)^(?=## )", text)
    return "".join(part for part in parts if not any(part.startswith("## " + heading) for heading in headings))


def for_the_judge(run, verdicts):
    return run["judge"] + ["%s: %s" % (item, v["why"]) for item, v in verdicts.items() if v["go"] == "judge"]


def ask_to_look(args, run, verdicts):
    write_json(state(args, "packet.json"), dict(run, verdicts=verdicts))
    return {"next": "look", "packet": state(args, "packet.md"), "look_at": for_the_judge(run, verdicts)}


def look(args, given):
    """The judge starts whatever comes back. It can still open a source itself."""
    run = changes.read_json(state(args, "packet.json"))
    found = collect.fetch(args, given if isinstance(given, dict) else {}, changes.parse_time(run["at"]))
    return start_judge(args, run, run.get("verdicts") or {}, found)


def earlier_lines(args, run):
    """What today's earlier runs logged about the same conversations, chats and cards."""
    packet = read_text(state(args, "packet.md"))
    marks = set(re.findall(r"(?m)^## S\d+ Slack .*? ([A-Z0-9]{8,}), ", packet)) | set(re.findall(r"(?m)^## T\d+ .*\(t3:([^)]+)\)$", packet))
    marks |= {match for match in re.findall(r"(?m)^- ([0-9a-f-]{36}) \| .*\n.*\n  whole body:", packet)}
    day = changes.local(changes.parse_time(run["at"])).strftime("%Y-%m-%d")
    head, lines = "", []
    for line in read_text(state(args, day + ".md")).splitlines():
        if line.startswith("## "):
            head = line[3:8]
        elif any(mark in line for mark in marks):
            lines.append("- %s %s" % (head, line.lstrip("- ")[:500]))
    return "\n".join(lines[-12:]) or "nothing"


def start_judge(args, run, verdicts, found=()):
    asked = for_the_judge(run, verdicts)
    cleared = [item for item, v in verdicts.items() if v["go"] == "note"]
    parts = ["# Who this is for\n\n" + about(args.cfg), "# This run\n\nStarted %s. Changed: %s.\n\nLook at these:\n%s\n\nThe first reader cleared these and left them out below: %s" % (
        run["at"], "; ".join(run["why"]), "\n".join("- " + line for line in asked), "; ".join("%s (%s)" % (item, verdicts[item]["note"] or verdicts[item]["why"] or "nothing in it") for item in cleared) or "nothing")]
    for name, skipped in RULES:
        calls = any(line.startswith("M") for line in run["judge"])
        if name == "meetings" and not calls:
            continue
        if calls:
            skipped = tuple(heading for heading in skipped if heading != "Meetings")
        parts.append(without(read_text("%s/references/%s.md" % (GUIDE, name)), skipped))
    parts += [private_text(args, name) for name in ("watchlist.md", "rules.md")]
    parts.append("# Facts the first reader kept\n\n" + (read_text(state(args, "notes.md")) or "none"))
    parts.append("# The Home briefing now\n\n```json\n%s\n```" % json.dumps(changes.read_briefing(args), ensure_ascii=False))
    packet = re.split(r"(?m)^(?=## )", read_text(state(args, "packet.md")))
    parts.append("".join(part for part in packet if part.split(" ")[1] not in cleared))
    parts.append(the_users_words(args, run))
    parts.append("# What today's earlier runs logged about these\n\n" + earlier_lines(args, run))
    parts.append("# Looked up for you\n\n" + ("\n\n".join(found) or "nothing"))
    path = state(args, "judge.md")
    write(path, "\n\n---\n\n".join(part.strip() for part in parts) + "\n")
    return {"next": "agent", "agent": "sweep-judge", "prompt": "Read %s and do what it says." % path}


def private_text(args, name):
    """One of the user's own files, without its comments for people."""
    return re.sub(r"(?s)<!--.*?-->\n*", "", read_text(args.cfg.file(name)))


def the_users_words(args, run):
    """What they dismissed, and what they said or clicked on Home since the last run."""
    try:
        gone = changes.call_queue(args.queue_url, "/dismissals")
        gone = next((rows for rows in gone.values() if isinstance(rows, list)), [])
        said = changes.call_queue(args.queue_url, "/card-changes?since=%s&limit=50" % run["since"]).get("changes") or []
    except Exception as error:
        return "# Dismissed cards and changes on Home\n\nNot read (%s). Get `/dismissals` and `/card-changes?since=%s` yourself." % (type(error).__name__, run["since"])
    lines = ["- %s (%s): %s | %s" % (card.get("title"), card.get("kind"), card.get("note") or card.get("reason") or "no reason", " ".join(card.get("source_links") or []))
             for card in gone]
    told = ["- %s, %s: \"%s\"%s" % (row.get("title"), row.get("what"), row.get("said") or "", " (undone)" if row.get("undone_at") else "") for row in said]
    return "# Cards the user dismissed\n\n%s\n\n# What the user said or clicked on Home since the last run\n\n%s" % ("\n".join(lines) or "none", "\n".join(told) or "nothing")


# --- finish ----------------------------------------------------------------------------


def stamp(at):
    return collect.clock(changes.parse_time(at))


def problems(result):
    """What the judge must fix before anything is written."""
    found = []
    if not isinstance(result, dict) or not isinstance(result.get("log"), list):
        return ["the result needs a `log` list"]
    for number, card in enumerate(result.get("cards") or [], 1):
        if card.get("do") not in ("create", "update", "close"):
            found.append("card %d: `do` is create, update or close" % number)
        elif card["do"] != "create" and not card.get("id"):
            found.append("card %d: `id` is missing" % number)
        elif card["do"] == "close" and not card.get("note"):
            found.append("card %d: `note` must say how you know" % number)
    for project in result.get("projects") or []:
        if not project.get("id"):
            found.append("a project has no `id`")
    for name, limits in LIMITS.items():
        for entry in (result.get("briefing") or {}).get(name) or []:
            for field, limit in limits.items():
                if len(entry.get(field) or "") > limit:
                    found.append("%s %s: `%s` has %d characters, the limit is %d" % (name, entry.get("id"), field, len(entry[field]), limit))
    return found


def send(args, method, path, body):
    """One write to the queue. (answer, None) or (None, reason)."""
    request = urllib.request.Request(args.queue_url.rstrip("/") + path, json.dumps(body).encode(), {"content-type": "application/json"}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=20) as answer:
            return json.loads(answer.read().decode() or "{}"), None
    except urllib.error.HTTPError as error:
        text = error.read().decode("utf-8", "replace")
        try:
            answer = json.loads(text)
        except ValueError:
            answer = {}
        if answer.get("result") == "rejected":
            return answer, None  # below the keep bar: an answer, not a failure
        if error.code == 409 and path == "/spaces":
            return {"result": "conflict"}, None  # they have this project or said no to it
        return None, "%s %s: %d %s" % (method, path, error.code, text[:300])


def write_all(args, result):
    """Cards, then projects and meeting notes. A write that worked is remembered in sent.json, so
    sending the result again after a fix never does it twice. Returns (answers of the cards, log lines, failures)."""
    path = state(args, "sent.json")
    try:
        sent = changes.read_json(path)
    except (OSError, ValueError):
        sent = {}
    failures, lines, cards = [], [], []

    def once(method, where, body):
        key = hashlib.sha1(json.dumps([method, where, body], sort_keys=True).encode()).hexdigest()
        if key not in sent:
            answer, failure = send(args, method, where, body)
            if failure:
                failures.append(failure)
                return None
            card = answer.get("card") or {}
            sent[key] = {"result": answer.get("result"), "id": card.get("id"), "title": card.get("title"), "kept": answer.get("kept"), "kept_open": answer.get("kept_open")}
            write_json(path, sent)
        return sent[key]

    for card in result.get("cards") or []:
        fields = {key: value for key, value in card.items() if key not in ("do", "id", "minutes", "why")}
        if card["do"] == "create":
            answer = once("POST", "/cards", fields)
        elif card["do"] == "update":
            answer = once("PATCH", "/cards/" + card["id"], fields)
        else:
            answer = once("POST", "/cards/%s/resolve" % card["id"], fields)
        cards.append(answer)
        if answer:
            done = {"create": answer["result"] or "created", "update": "updated", "close": "kept open, the user reopened it" if answer["kept_open"] else "resolved"}[card["do"]]
            detail = ", ".join(str(card[key]) for key in ("kind", "confidence") if card.get(key))
            lines.append("- %s: %s%s: %s %s" % (done, answer["title"] or card.get("title") or card.get("id"), " (%s)" % detail if detail else "",
                                                card.get("why") or card.get("note") or "", " ".join(card.get("source_links") or [])))
    for project in result.get("projects") or []:
        answer = once("PATCH", "/spaces/" + project["id"], dict({key: value for key, value in project.items() if key not in ("id", "why")}, by="agent"))
        if answer:
            kept = "; the user's own, kept: " + ", ".join(answer["kept"]) if answer.get("kept") else ""
            lines.append("- project %s: %s%s" % (project["id"], project.get("why") or "checked", kept))
    for project in result.get("new_projects") or []:
        answer = once("POST", "/spaces", dict({key: value for key, value in project.items() if key != "why"}, by="agent"))
        if answer:
            lines.append("- %s project: %s" % ("already known" if answer["result"] == "conflict" else "suggested", project.get("name")))
    for meeting in result.get("meeting_notes") or []:
        where = "/spaces/%s/meetings" % meeting.get("project")
        if once("POST", where, {key: value for key, value in meeting.items() if key != "project"}):
            lines.append("- meeting %s: %s %s" % (meeting.get("project"), meeting.get("title"), meeting.get("link") or ""))
    return cards, lines, failures


def counted(cards, asked):
    counts = dict.fromkeys(COUNTS, 0)
    for answer, card in zip(cards, asked):
        name = {"create": answer["result"] or "created", "update": "updated", "close": "resolved"}[card["do"]]
        if name in counts and not answer["kept_open"]:
            counts[name] += 1
    return counts


def merged_list(old, given, key):
    """The given order. An entry with only its key stays as it was, one with more fields is changed
    (null removes a field), one left out goes."""
    before = {entry.get(key): entry for entry in old or []}
    merged = [dict(before.get(entry.get(key)) or {}, **entry) for entry in given]
    return [{field: value for field, value in entry.items() if value is not None} for entry in merged]


def merged_meetings(old, given):
    """Changes calls by title and start. {"gone": true} takes one out; a new one is added."""
    calls = {(call.get("title"), call.get("start")): call for call in old}
    for call in given:
        key = (call.get("title"), call.get("start"))
        if call.get("gone"):
            calls.pop(key, None)
        else:
            calls[key] = {field: value for field, value in dict(calls.get(key) or {}, **call).items() if value is not None}
    return sorted(calls.values(), key=lambda call: changes.parse_time(call["start"]))


def briefing_patch(old, given):
    """The sections to send. The queue keeps the others, and sets the times."""
    patch = {}
    for key in LISTS:
        if isinstance(given.get(key), list):
            by = {"guide": "id", "build": "id", "signals": "card"}.get(key)
            patch[key] = merged_list(old.get(key), given[key], by) if by else given[key]
    if isinstance(given.get("minutes"), dict):
        minutes = dict(old.get("minutes") or {}, **given["minutes"])
        patch["minutes"] = {card: count for card, count in minutes.items() if count}
    if isinstance(given.get("meetings"), list):
        patch["meetings"] = merged_meetings(old.get("meetings") or [], given["meetings"])
    if isinstance(given.get("calendarUnavailable"), bool):
        patch["calendarUnavailable"] = given["calendarUnavailable"]
    return patch or {"unavailable": old.get("unavailable") or []}


def save(args, run, result, kind):
    """The log and the queue first. `last-run.json` goes last: without it the next run starts over."""
    counts = {name: int((result.get("counts") or {}).get(name) or 0) for name in COUNTS}
    lines = [line if re.match(r"\s*- |filed |projects ", line) else "- " + line for line in map(str, result.get("log") or [])]
    head = "## %s, %s, window from %s" % (stamp(run["at"])[6:], kind, stamp(run["since"]))
    totals = ", ".join("%s %d" % (name.replace("skipped_like_dismissed", "skipped as like-dismissed"), count) for name, count in counts.items())
    day = changes.local(changes.parse_time(run["at"])).strftime("%Y-%m-%d")
    log = state(args, day + ".md")
    before = read_text(log) or "# Queue sweep %s\n" % day
    write(log, before.rstrip("\n") + "\n\n" + "\n".join([head, "why: " + "; ".join(run["why"]), totals] + lines) + "\n")
    changes.call_queue(args.queue_url, "/sweep-runs", {"started_at": run["at"], "status": "ok", "counts": counts, "note": str(result.get("note") or "")[:200]})
    if kind in ("judged", "full"):
        write(state(args, "notes.md"), "")
    try:
        last = changes.read_json(args.last_run)
    except (OSError, ValueError):
        last = {}
    full_at = run["at"] if kind == "full" else last.get("full_at") or last.get("at") or run["at"]
    write_json(args.last_run, {"at": run["at"], "full_at": full_at, "not_read": result.get("not_read", last.get("not_read") or [])})


def preview(result):
    """The result in words, for a user who wants to see it first."""
    verbs = {"create": "Add", "update": "Change", "close": "Close"}
    lines = ["%s card: %s%s" % (verbs[card["do"]], card.get("title") or card["id"], " (%s)" % card["note"] if card.get("note") else "") for card in result.get("cards") or []]
    lines += ["Project %s: %s" % (project["id"], project.get("next_step") or project.get("why") or "checked") for project in result.get("projects") or []]
    lines += ["Suggest project: %s" % project.get("name") for project in result.get("new_projects") or []]
    lines += ["Meeting notes: %s" % meeting.get("title") for meeting in result.get("meeting_notes") or []]
    given = result.get("briefing") or {}
    lines += ["Do next: %s" % (item.get("say") or item.get("id")) for item in given.get("guide") or []]
    lines += ["Build: %s" % (item.get("title") or item.get("id")) for item in given.get("build") or []]
    lines += ["Settle chat: %s" % (item.get("why") or item.get("thread_id")) for item in given.get("settle") or []]
    others = [name for name in given if name not in ("guide", "build", "settle")]
    return lines + (["Also on Home: " + ", ".join(others)] if others else [])


def answer_pending(args, command):
    path = state(args, "pending.json")
    if not os.path.exists(path):
        return {"next": "stop", "say": "nothing waits for an answer"}
    pending = changes.read_json(path)
    if command == "discard":
        save(args, pending["run"], {"log": ["the user said no to this result"], "note": "not saved"}, "discarded")
        done = {"next": "stop", "say": "dropped, nothing was saved to Home"}
    else:
        done = write_result(args, pending["run"], pending["result"])
    if done["next"] == "stop":
        os.remove(path)
    return done


def finish(args, result):
    wrong = problems(result)
    if wrong:
        return {"next": "fix", "say": "Nothing was written. Fix this and send the whole result again.", "problems": wrong}
    run = changes.read_json(state(args, "packet.json"))
    if args.cfg.auto:
        return write_result(args, run, result)
    write_json(state(args, "pending.json"), {"run": run, "result": result})
    return {"next": "ask", "say": "Nothing is saved yet. Show the user this list and ask whether to save it.", "changes": preview(result),
            "yes": "steps.py apply", "no": "steps.py discard"}


def write_result(args, run, result):
    cards, lines, failures = write_all(args, result)
    if failures:
        return {"next": "fix", "say": "These writes failed, the others are done and won't be repeated. Fix them and send the whole result again.", "problems": failures}
    asked = result.get("cards") or []
    briefing = dict(result.get("briefing") or {})
    minutes = dict(briefing.get("minutes") or {})
    ids = {}  # "#1" is the first card in `cards`: a new one has no id yet
    for number, (answer, card) in enumerate(zip(cards, asked), 1):
        ids["#%d" % number] = answer["id"] or card.get("id")
        if card["do"] == "close":
            minutes[card["id"]] = None
        elif card.get("minutes") and answer["id"]:
            minutes[answer["id"]] = card["minutes"]
    for name in ("guide", "signals", "build"):
        if isinstance(briefing.get(name), list):
            refused = {mark for mark, card in ids.items() if not card}
            briefing[name] = [dict(entry, card=ids.get(entry["card"], entry["card"])) if entry.get("card") else entry
                              for entry in briefing[name] if entry.get("card") not in refused]
    if minutes:
        briefing["minutes"] = minutes
    _, failure = send(args, "PATCH", "/briefing", briefing_patch(changes.read_briefing(args), briefing))
    if failure:
        return {"next": "fix", "say": "The cards are saved, the Home briefing is not. Fix it and send the whole result again.", "problems": [failure]}
    counts = counted(cards, asked)
    counts["skipped_like_dismissed"] = int((result.get("counts") or {}).get("skipped_like_dismissed") or 0)
    result = dict(result, counts=counts, log=lines + list(result["log"]))
    save(args, run, result, "full" if run["full"] else "judged")
    said = ", ".join("%s %d" % item for item in counts.items() if item[1])
    return {"next": "stop", "say": "saved: " + (said or "no card changes")}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] not in ("check", "sort", "look", "finish", "apply", "discard"):
        print(__doc__)
        return 2
    try:
        args = changes.arguments(argv[1:])
    except ValueError as error:
        print(json.dumps({"next": "stop", "say": "the sweep is not set up: %s" % error}))
        return 0
    now = changes.parse_time(args.now) if args.now else datetime.now(timezone.utc)
    if argv[0] == "check":
        try:
            answer = check(args, now)
        except Exception as error:
            answer = check_failed(args, now, error)
        try:
            slack_status.update(args, now)  # does nothing until the user turned it on
        except Exception:
            pass  # a status is never worth a failed sweep
    elif argv[0] in ("apply", "discard"):
        answer = answer_pending(args, argv[0])
    else:
        try:
            given = json.load(sys.stdin)
        except ValueError as error:
            print("Not JSON: %s. Send it again." % error)
            return 1
        answer = {"sort": sort, "look": look, "finish": finish}[argv[0]](args, given)
    print(json.dumps(answer, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
