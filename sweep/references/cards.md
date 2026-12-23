# Cards

How the sweep fills a card. The queue enforces the keep bars and computes identity; this file is how to meet them. [The services guide](../../services/README.md) has every field.

## Kind

| Situation | `kind` | `action_kind` |
|---|---|---|
| A reply from the user is all it needs | `unsent_draft`, with `draft` | `reply`, or `send` for a draft an agent already wrote |
| They must decide, approve or review something outside a T3 thread | `ask` | `decide`, `approve`, `review` |
| They own a task: an issue, a promise in a chat | `action` | `update`, `write`, `send`, `follow_up` |
| Prep for a meeting in the next 36 hours, or a commitment from a meeting | `meeting_followup`, `deadline` = meeting start or due date | `prepare`, `follow_up`, `send` |

A meeting with no prep gets no card.

Settings and cleanup get no card: a tool setting, an unused channel or branch, an old file, a finished issue that is still open. Log each as `skipped: <title>, cleanup`. Post one only when a person is waiting on it or it has a due date.

## Fields

- `title`: starts with a verb and names the person or thing. "Reply to Kit: which labels to print".
- `body`: who asked, where and when (local time), and what done looks like. Two to four lines.
- `draft`: in the user's own voice, from their `rules.md`. For Slack: one to three short lines, links inside the message.
- `send_to`: where a Slack draft goes. Use the link of the message it answers, or `<workspace>/archives/<id>` for a new message, with an id from a message you read there. No id, no `send_to`. The draft is then only the message, with no "To Kit:" line. Messages for two people are two cards, each with an `item_key`.
- `source_links`: the exact source. A Slack permalink (keep `?thread_ts=` on a reply), an issue link, `t3:<threadId>`, a calendar event URL, or an absolute file path. Any shared link merges two cards, so add a second link only for the same item. Two asks in one thread are two cards: link each reply, not the thread. The same goes for an issue: link the comment.
- `item_key`: when several items share one link (two commitments from one meeting), post each with its own short slug, such as `send-label-list`. On later runs reuse the `item_key` the card already has; a new slug makes a duplicate.
- `deadline`: `YYYY-MM-DD`, or ISO time with the user's UTC offset. The user also sets dates on Home. When a card has a date its source never mentions, it is theirs: keep it, treat it as due, and leave `deadline` out when you re-post.
- `urgency`: `urgent` when due today or needed for a meeting today; `high` when due tomorrow, from the first person on the user's list, or asked twice; else `normal`.
- `from_person` and `asked_twice`: from the verified thread. Anyone else's reply in the same thread gets its own card.
- `has_later_replies` and `recheck_score`: set both when the thread has replies after the ask. `recheck_score` is how sure you are it still needs the user after reading them.
- `thread_id`: the T3 thread where the work happens, if there is one.
- `space_id`: the project, by [spaces.md](spaces.md).

## Confidence

How sure you are it still needs the user, from the evidence you read. Keep bars: `unsent_draft` 0.65 (0.45 with a draft), the other kinds 0.55.

| Evidence | `confidence` |
|---|---|
| A direct ask to the user, whole thread read, nobody answered | 0.85-0.95 |
| A clear ask, but others are in the thread or it may be covered elsewhere | 0.65-0.8 |
| Inferred: "probably not sent yet", a calendar hold, a line in meeting notes | 0.5-0.65 |
| Weaker than that | post the honest number; the queue rejects it and the log keeps the reason |

## How long it takes

When the user picks "I have 15 min", Home hides what does not fit. `minutes` on a card is 5, 10, 15, 30, 60, 120, 240 or 480 (a day or more). Count the user's own time to finish it, not an agent's. A draft they only have to read and send is 5. Set it for each new card and change it when the card changes. The script moves it to the briefing.
