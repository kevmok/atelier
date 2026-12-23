# File cards and meetings under projects

A project is a row of `spaces`: its `id` is a card's `space_id`. `list_projects` gives each one's `links`, `words`, `folders`, `group_id`, `lead_thread_id` and `catchup`. [projects.md](projects.md) keeps those fresh; this file uses them.

## Load

`list_projects`. Use only the `id`s it returns: the queue stores any `space_id`, so a made-up one files the card nowhere. File under `active`, `ongoing` and `paused` projects, not under `suggested` ones.

## File new cards

Set `space_id` when the source clearly belongs to one project. Direct signals:
- T3: the card's thread is the project's lead or in its group (`t3_thread_list` shows `group`).
- A file under one of its `folders`.
- An issue, page or Slack channel in its `links`. A sub-issue counts with its parent, a page with the one above it.

Inferred signals: a person, account or term from `words` in the source, or the topic of a shared channel. File on one only when a single project fits, and log it with "probably" and the evidence.

Two fit: the narrower one wins. Still two, or unsure: leave `space_id` out. An empty string or null clears a filing the user or a past run made.

The user may keep a project for small one-off asks. Use it only when nothing else fits. Personal matters stay unfiled.

## Re-file

Change an open card's project only on a direct signal.

## Meetings

Look for meetings that ended since the window started, plus 3 hours before it, because notes often appear after the call. For each:
1. Pick its project by title, attendees or account, with `words`. None fits: skip it.
2. `GET /spaces/<id>/meetings` on the queue. Already there (same link, or same title and date): skip it.
3. Read the notes, not the transcript. No notes yet: the next run gets it. Else add it to `meeting_notes`:
   - `title`: as written. `date`: the start, ISO with the offset. Without a link these two are the dedupe key.
   - `recap`: 3 to 5 Markdown lines, what was discussed and where it landed.
   - `decisions`: one per item, `[]` when none. Credit each to the person named in it.
   - `link`: the link to the notes, when there is one.

What the meeting decided about a next step or a date goes in that project's update too.

## Log

```markdown
filed <project id> N, none N; re-filed N; meetings N
- filed probably <project id>: <title>: <evidence>
- project error <project id>: <call>: <error>
```
