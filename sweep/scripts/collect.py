#!/usr/bin/env python3
"""Reads everything changes.py listed into one text, the packet, so no model has to look it up.

`steps.py` uses it. "judge" items must reach the bigger model, whatever a small one thinks. "read"
items a small model may clear. The packet holds message text, so it stays in the private state folder.
Works on Python 3.8.
"""

import concurrent.futures
import json
import os
import re
import sqlite3
import subprocess
import urllib.request
from datetime import datetime, timedelta, timezone

import changes

LINK = re.compile(r"slack\.com/archives/([A-Z0-9]+)/p(\d{10})(\d{6})(?:\?.*?thread_ts=([\d.]+))?")
BEFORE = 10  # messages of context before the first new one
CONTEXT = 20  # and in a thread, after its first message
LONGEST = 60
MESSAGE_CHARS = 1500
TURN_CHARS = 3500


def parse_link(link):
    """(channel, ts, thread ts or None)"""
    found = LINK.search(link)
    if not found:
        return None
    return found.group(1), found.group(2) + "." + found.group(3), found.group(4)


def clock(moment):
    return changes.local(moment).strftime("%m-%d %H:%M")


def from_ts(ts):
    return datetime.fromtimestamp(float(ts), timezone.utc)


# --- Slack -----------------------------------------------------------------------------


def slack_list(command, folder, target, extra):
    env = dict(os.environ, AGENT_SLACK_NO_UPDATE_CHECK="1")
    if folder:
        env["PATH"] = folder + os.pathsep + env.get("PATH", "/usr/bin:/bin")
    done = subprocess.run(
        command + ["message", "list", target, "--resolve-users", "--max-body-chars", str(MESSAGE_CHARS)] + extra,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, env=env, timeout=changes.SLACK_TIMEOUT,
    )
    if done.returncode:
        raise RuntimeError("agent-slack exit %d" % done.returncode)
    return json.loads(done.stdout.decode("utf-8") or "{}")


def group_links(links):
    """New messages by conversation: {(channel, thread or None): [ts]}"""
    groups = {}
    for link in links:
        found = parse_link(link)
        if found:
            groups.setdefault((found[0], found[2]), []).append(found[1])
    return groups


def read_conversation(command, folder, key, new, now):
    """The whole thread, or the channel from a few messages before the first new one."""
    channel, thread = key
    stop = "%.6f" % (now.timestamp() + 1)
    if thread:
        parts = [slack_list(command, folder, channel, ["--thread-ts", thread])]
    else:
        parts = [slack_list(command, folder, channel, ["--latest", stop, "--limit", str(min(LONGEST, BEFORE + len(new)))])]
        for message in parts[0].get("messages") or []:
            if message.get("thread_ts") == message["ts"] and message["ts"] in new:  # a new message with replies
                parts.append(slack_list(command, folder, channel, ["--thread-ts", message["ts"]]))
    people, messages = {}, {}
    for part in parts:
        for person, about in (part.get("referenced_users") or {}).items():
            people[person] = about.get("real_name") or about.get("name") or person
        for message in part.get("messages") or []:
            if float(message["ts"]) <= now.timestamp():
                messages[message["ts"]] = message
    ordered = [messages[ts] for ts in sorted(messages, key=float)]
    first = next((number for number, message in enumerate(ordered) if message["ts"] in new), len(ordered))
    start = max(first - CONTEXT, len(ordered) - LONGEST, 1)
    return ordered[:1] + ordered[start:], people


def conversation_text(key, messages, people, new, cfg):
    channel, thread = key
    lines = []
    for message in messages:
        author = message.get("author") or {}
        name = people.get(author.get("user_id")) or author.get("name") or "bot"
        words = re.sub(r"@([UW][A-Z0-9]{6,})", lambda m: "@" + people.get(m.group(1), m.group(1)), message.get("content") or "")
        if message.get("files"):
            words += " [file: %s]" % ", ".join(str(f.get("name")) for f in message["files"])
        mark = "NEW " if message["ts"] in new else "    "
        lines.append("%s%s %s%s: %s" % (mark, clock(from_ts(message["ts"])), name, " (USER)" if author.get("user_id") == cfg.me else "", words.strip()))
        if message["ts"] in new:
            link = "%s/archives/%s/p%s" % (cfg.workspace, channel, message["ts"].replace(".", ""))
            lines.append("      " + link + ("?thread_ts=" + thread if thread else ""))
    return "\n".join(lines)


def carded_conversations(cards):
    """{(channel, thread or None): [card title]}. A direct message is one conversation, threads or not."""
    found = {}
    for card in cards:
        for link in card.get("source_links") or []:
            place = parse_link(link)
            if place:
                channel, ts, thread = place
                found.setdefault((channel, None if channel.startswith("D") else thread or ts), []).append(card["title"])
    return found


def must_judge(key, messages, new, me, carded):
    """Why the judge must see this conversation, or None when a small model may clear it."""
    title = carded.get((key[0], None if key[0].startswith("D") else key[1]))
    if title:
        return "it is the source of the open card \"%s\"" % title[0]
    if not messages:
        return "could not be read"
    last = messages[-1]
    theirs = (last.get("author") or {}).get("user_id") != me
    if key[0].startswith("D") and theirs and last["ts"] in new:
        return "a direct message waits for the user"
    fresh = [m for m in messages if m["ts"] in new and (m.get("author") or {}).get("user_id") != me]
    named = [m for m in fresh if "@" + me in (m.get("content") or "")]
    if named and not any((m.get("author") or {}).get("user_id") == me and float(m["ts"]) > float(named[-1]["ts"]) for m in messages):
        return "names the user, who has not answered"
    return None


# --- T3 and the queue ------------------------------------------------------------------


def read_turns(path, thread, since, now):
    """Title, and what the user and the agent wrote since the window opened, with a little before it."""
    base = sqlite3.connect("file:%s?mode=ro" % urllib.request.pathname2url(path), uri=True, timeout=5)
    try:
        row = base.execute("SELECT title FROM orchestration_v2_projection_threads WHERE thread_id = ?", (thread,)).fetchone()
        rows = base.execute(
            """SELECT role, created_at, search_text, payload_json FROM orchestration_v2_projection_messages
               WHERE thread_id = ? AND created_at <= ? AND role IN ('user', 'assistant')
               ORDER BY created_at DESC LIMIT 40""", (thread, now.strftime("%Y-%m-%dT%H:%M:%S.999Z"))).fetchall()
    finally:
        base.close()
    turns = []
    for role, at, text, payload in rows:
        text = (text or json.loads(payload).get("text") or "").strip()
        if text:
            turns.append((role, changes.parse_time(at), text))
    said = [turn for turn in turns if turn[0] == "user"]
    said = [turn for turn in said if turn[1] > since][:8] or said[:1]
    before = [turn for turn in turns if turn[0] == "user" and turn[1] < said[-1][1]][:1] if said else []
    # The agent's last message before each of the user's is what they answered; the last of all is the result.
    marks = [turn[1] for turn in said] + [now]
    answers = []
    for mark in marks:
        earlier = [turn for turn in turns if turn[0] == "assistant" and turn[1] <= mark][:1]
        answers += [turn for turn in earlier if turn not in answers]
    return (row or ["?"])[0], sorted(before + said + answers, key=lambda turn: turn[1])


def cut(text, limit):
    return text if len(text) <= limit else text[: limit // 3] + "\n[...]\n" + text[-2 * limit // 3:]


def touched_cards(cards, groups, threads):
    """Ids of the open cards whose source is one of the changed conversations or chats."""
    slack = {(channel, None if channel.startswith("D") else thread) for channel, thread in groups}
    found = set()
    for card in cards:
        for link in card.get("source_links") or []:
            place = parse_link(link)
            if place and (place[0], None if place[0].startswith("D") else place[2] or place[1]) in slack or link.startswith("t3:") and link[3:].split("#")[0] in threads:
                found.add(card["id"])
    return found


def card_text(card, whole=False):
    about = [card["kind"], "from " + card["from_person"] if card.get("from_person") else "", "due " + card["deadline"] if card.get("deadline") else "",
             "ON HOLD" if card.get("held_at") else "", "the user was asked to confirm" if card.get("confirm") == "asked" else "",
             "draft ready" if card.get("draft") else "", "project " + card["space_id"] if card.get("space_id") else ""]
    body = "whole body:\n%s\n  draft:\n%s" % (card.get("body") or "", card.get("draft") or "none") if whole else cut(card.get("body") or "", 300).replace("\n", " ")
    return "- %s | %s\n  %s\n  %s\n  links: %s" % (card["id"], card["title"], ", ".join(filter(None, about)), body, " ".join(card.get("source_links") or []))


def projects_text(queue_url):
    rows = changes.call_queue(queue_url, "/spaces")
    rows = rows.get("spaces") or [] if isinstance(rows, dict) else rows
    return "\n".join("- %s (%s): %s%s" % (row["id"], row.get("name"), row.get("next_step") or "no next step", ", due " + row["due"] if row.get("due") else "")
                     for row in rows if row.get("status") in (None, "active", "ongoing", "paused"))


def build_ideas(args):
    try:
        return changes.read_briefing(args).get("build") or []
    except (OSError, ValueError):
        return []


def builds_text(ideas):
    return "\n".join("- %s: %s%s" % (idea.get("id"), idea.get("title"), " (t3:%s)" % idea["thread"] if idea.get("thread") else "") for idea in ideas) or "none"


# --- what the small model asked for ----------------------------------------------------

SEARCH_DAYS, HITS, HIT_CHARS = 90, 8, 350


def run_json(command, folder, arguments):
    env = dict(os.environ, AGENT_SLACK_NO_UPDATE_CHECK="1")
    if folder:
        env["PATH"] = folder + os.pathsep + env.get("PATH", "/usr/bin:/bin")
    done = subprocess.run(command + arguments, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, env=env, timeout=changes.SLACK_TIMEOUT)
    if done.returncode:
        raise RuntimeError("exit %d" % done.returncode)
    return json.loads(done.stdout.decode("utf-8") or "{}")


def search_text(command, folder, query, now):
    after = str(changes.local(now).date() - timedelta(days=SEARCH_DAYS))
    found = run_json(command, folder, ["search", "messages", query, "--after", after, "--limit", str(HITS), "--max-content-chars", str(HIT_CHARS), "--resolve-users"])
    people = {person: about.get("real_name") or about.get("name") or person for person, about in (found.get("referenced_users") or {}).items()}
    lines = []
    for message in found.get("messages") or []:
        if float(message["ts"]) > now.timestamp():
            continue
        author = message.get("author") or {}
        words = re.sub(r"\s+", " ", re.sub(r"@([UW][A-Z0-9]{6,})", lambda m: "@" + people.get(m.group(1), m.group(1)), message.get("content") or ""))
        lines.append("- %s %s in %s: %s\n  %s" % (clock(from_ts(message["ts"])), people.get(author.get("user_id")) or author.get("name") or "bot",
                                                  message.get("channel_name") or message.get("channel_id"), words.strip(), message.get("permalink") or ""))
    return "## Slack search: %s\n%s" % (query, "\n".join(lines) or "nothing found in the last %d days" % SEARCH_DAYS)


def open_text(command, folder, link, now, cfg):
    """A Slack link: the messages around it, or its thread."""
    place = parse_link(link)
    if not place:
        return "## %s\nnot a Slack link" % link
    channel, ts, thread = place
    around = slack_list(command, folder, channel, ["--thread-ts", thread or ts])
    people = {person: about.get("real_name") or about.get("name") or person for person, about in (around.get("referenced_users") or {}).items()}
    messages = [message for message in around.get("messages") or [] if float(message["ts"]) <= now.timestamp()]
    near = next((number for number, message in enumerate(messages) if message["ts"] == ts), 0)
    kept = messages[:1] + messages[max(1, near - 6): near + 12]
    return "## Opened %s\n%s" % (link, conversation_text((channel, thread or ts), kept, people, set(), cfg))


def pull_text(name):
    repo, _, number = name.partition("#")
    if not re.match(r"^[\w.-]+/[\w.-]+$", repo) or not number.isdigit():
        return "## %s\nnot owner/repo#number" % name
    done = subprocess.run(["gh", "pr", "view", number, "--repo", repo, "--json", "title,state,isDraft,reviewDecision,mergedAt,updatedAt,author,url"],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, timeout=30)
    return "## Pull request %s\n%s" % (name, (done.stdout or done.stderr).decode("utf-8", "replace").strip()[:900])


def fetch(args, given, now):
    """Runs what the small model asked for, all at once. The words go to the judge as they were written."""
    command, folder = changes.slack_command(args.slack_cmd) if args.cfg.me else (None, None)
    asked = lambda name, most: [str(value) for value in given.get(name) or [] if value][:most] if isinstance(given.get(name), list) else []
    jobs = []
    if command:
        jobs += [(query, search_text, (command, folder, query, now)) for query in asked("searches", 8)]
        jobs += [(link, open_text, (command, folder, link, now, args.cfg)) for link in asked("open", 5)]
    jobs += [(name, pull_text, (name,)) for name in asked("pulls", 5)]
    parts = []
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        running = [(name, pool.submit(work, *values)) for name, work, values in jobs]
        for name, job in running:
            try:
                parts.append(job.result())
            except Exception as error:
                parts.append("## %s\nnot read: %s" % (name, changes.failure(error)))
    return parts + ["## From the first reader\n" + note[:4000] for note in asked("notes", 8)]


# --- the packet ------------------------------------------------------------------------


def collect(args, out, now, cards):
    _, linked = changes.card_links(cards)
    carded = carded_conversations(cards)
    cfg, groups = args.cfg, group_links(out["slack"])
    command, folder = changes.slack_command(args.slack_cmd) if groups else (None, None)
    parts, judge, read = [], [], []

    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        jobs = {key: pool.submit(read_conversation, command, folder, key, new, now) for key, new in groups.items()}
    for number, (key, new) in enumerate(groups.items(), 1):
        item = "S%d" % number
        try:
            messages, people = jobs[key].result()
        except Exception as error:
            messages, people = [], {}
            out["errors"].append("%s: %s" % (item, changes.failure(error)))
        why = must_judge(key, messages, new, cfg.me, carded)
        (judge if why else read).append("%s: %s" % (item, why) if why else item)
        place = "direct message" if key[0].startswith("D") else "thread" if key[1] else "group or channel"
        parts.append("## %s Slack %s %s, %d new\n%s" % (item, place, key[0], len(new), conversation_text(key, messages, people, new, cfg)))

    since = changes.parse_time(out["since"])
    ideas = build_ideas(args)
    building = {idea.get("thread") for idea in ideas} - {None}
    for number, thread in enumerate(out["threads"], 1):
        item = "T%d" % number
        title, turns = read_turns(args.db, thread, since, now)
        if thread in linked:
            judge.append(item + ": an open card links here")
        elif thread in building and any(role == "user" and at > since for role, at, _ in turns):
            judge.append(item + ": the user wrote in the chat of a build idea")
        else:
            read.append(item)
        said = "\n\n".join("%s %s:\n%s" % (clock(at), "USER" if role == "user" else "agent", cut(re.sub(r"(?m)^#+ ", "", text), TURN_CHARS)) for role, at, text in turns)
        parts.append("## %s T3 thread \"%s\" (t3:%s)\n%s" % (item, title, thread, said))

    for number, meeting in enumerate(out["meetings"], 1):
        item = "M%d" % number
        judge.append("%s: a meeting %s" % (item, "starts soon" if meeting["reason"] == "soon" else "ended, read its notes"))
        parts.append("## %s Meeting \"%s\", %s, %s" % (item, meeting["title"], meeting["start"], meeting["reason"]))
    if out["cards"]:
        judge.append("cards " + ", ".join(out["cards"]) + ": a deadline came or the user said yes")

    touched = touched_cards(cards, groups, set(out["threads"])) | set(out["cards"])
    head = "# What changed, %s to %s local time\n%s" % (clock(changes.parse_time(out["since"])), clock(now), "; ".join(out["why"]))
    parts.append("## The user's projects and their next steps\n" + projects_text(args.queue_url))
    parts.append("## Build ideas on Home\n" + builds_text(ideas))
    parts.append("## Open cards (%d)\n%s" % (len(cards), "\n".join(card_text(card, card["id"] in touched) for card in cards)))
    return "\n\n".join([head] + parts) + "\n", judge, read
