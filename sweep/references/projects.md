# Stay on top of every project

`list_projects` is the user's own list. It is not the issue tracker's: people also work on things they don't lead, or that no tracker knows. Cover all of it, not only the busiest one.

## When

- Every full run: projects where something in this window belongs to them (a card, message, meeting or issue), and up to three others with the oldest `checked_at`. Across a day, every project gets a look.
- Short run: only projects a listed thread or card belongs to.
- `paused`: once a week. `suggested`: leave it until the user answers.

## Look

For each one, open what `links` point to and read only what is newer than `checked_at`:
- Issue tracker: status, dates, comments, the last update, issues assigned to the user.
- Pages: edits, comments and lines that name them.
- Slack channel: messages by them, to them, or about the next step.
- Its chats: every thread in the group with a newer `updatedAt`, not only the lead. `t3_thread_read`, limit 4.

Reuse what this run already read. A source you can't open is a gap in the log, not a change.

## Write

One entry per project in `projects`, with only what you checked. Nothing new: send the `id` alone, so the page shows it was checked.

- `next_step`: the one thing that moves it now. A verb and the thing, up to 90 characters. "Pick the five seeds for the spring bed", not "Continue the garden work". For a project the user helps with, it is their part, or the part they wait for.
- `next_who`: the person who has it, by name. Leave it out when it is the user.
- `due`, `due_what`: the next date a source states. Never a guess. A date that passed goes when the source moved it, else it stays and shows late.
- `finished`: a link that proves the current step is done. Send the new step in the same entry.
- `catchup`, `at`: where it stands, one or two plain sentences with names, numbers and local dates. `at` is the time of the newest thing in it.
- `goal`, `role`, `led_by`: only when empty and a source says so.
- `words`: people, accounts and terms that mark a message as part of it.
- `add_links`: the board, plan or channel you found it in. Not every message.

The queue returns fields the user wrote in `kept`. Don't retry them. If a source now says otherwise, tell them in the catch-up.

A next step the user has to do, with a date in the next 7 days and no open card, becomes a card (cards.md). Two or more hours of making or thinking belongs in [build.md](build.md) instead.

## Change the issue tracker

Only when the run's prompt says the user's own issues may change. The limits:

- Create an issue only in a tracker project already in `links`, for work the user said they will do, assigned to them. Search first, so it isn't there twice. Title: the result. Body: two lines and the source link.
- Close or cancel one of their own issues only with proof that it is done or dropped. Cancel, don't delete.
- Set a date or status on their own issues only when they said it or the work shows it.
- At most 5 such changes a run. Put each in the project's `notes` with its URL: "Created GARDEN-12: Print the labels". They see it under "What changed".
- Ask with a card before anything else: a new tracker project, someone else's issue or name, project health, a posted update, a comment. Never send or post a message.

With `home` set to ask, put these changes in the log as suggestions and make none.

## New projects

People work on more than the list shows. In the last full run of the day, look for work no project covers: two or more chats this week on one subject, a channel the user posted in on three days, a doc or meeting that gives them a part. Add it to `new_projects` with `name` and the evidence in `catchup`: "Kit's plan names you for the label list, and you commented on Monday." At most two a week. "Already known" in the log means the user has it or said no: leave it.

One question or one favor is not a project. Neither is work on Atelier or on agents' own settings.

## Loose chats

A chat from this week with no `group`, whose subject clearly fits one project: add it to `chats` in the briefing, `{"thread_id": "...", "project_id": "orchard"}`, and a line in the log. Unsure: leave it. Home moves it once, with Undo: a chat the user takes back out stays out. Don't call `t3_thread_group`: T3 refuses it for a chat with more access than the sweep has. Write the list new on every full run, `[]` when there is none.

## Finished chats

In the first full run of a day, look at every open chat (`t3_thread_list`, `allProjects`, `settled` false) where the user's last message is from an earlier day. Skip pinned, snoozed and running ones, and Desk. Read the end (`t3_thread_read`, limit 4), then:

- The result is delivered and nothing waits on the user: add it to `settle` in the briefing, `{"thread_id": "...", "at": "<when you read it>", "why": "The report is done."}`. An offer at the end ("want a table too?") is not a wait. A draft counts as done once you see that they sent it.
- It waits on their answer, or an open card points to it: leave it open. No card yet and it matters: make one with its `thread_id`.
- Unsure: leave it.

Home settles them, with Undo, and skips any the user reopened. Name each in the log. `[]` when there is none.

## Log

```markdown
projects checked N of N; updated N; suggested N; tracker changes N; chats sorted N
- project gap <id>: <source>: <error>
```
