# Card evidence

## Verify open cards

Use the window to find new work. For an open card, check its original request and the latest evidence since that request, even across days. Reuse verified evidence from the log for unchanged sources. A quiet window alone tells you nothing about completion.
- Slack: read the original thread, back to the request or the last verified check, whichever is later. For tracked replies follow briefing.md.
- Issue tracker: read the current issue, its completion criteria and relevant comments. Check the latest related project update. An update in one place does not satisfy a request for an update in another.
- Meeting promises: compare the notes with later replies, decisions and the linked tracker or deliverable. If someone promised to send material, check whether it arrived.
- T3: `t3_thread_read`, limit 4.
- Draft cards: the search for the user's own messages.

For untracked cards only, close one when the evidence satisfies the whole request. Record the source and date. A reply that asks a question, a settled thread about unfinished work or a partial answer leaves the remaining task open. Check for these signs:
- The user replied after the ask, or sent the draft.
- Someone else answered in full.
- The issue's status moved the way the card asked.
- The user answered in the T3 thread, or it was settled.
- The meeting the card preps for has started.

`reopened_at` on a card means the user put it back after a sweep closed it. Keep it open. Close it only on evidence newer than that time, and pass that time as `evidence_at`.

`held_at` on a card means the user said "not now". Keep the card open, with no signal. Don't draft it, remind them, put it in `guide` or `build`, or raise it in meeting prep. If what they wait for arrives, say so in the body. The hold ends when they say so or set a date.

`list_card_changes` (since the last run) shows what they said or clicked. `said` is their own words: follow them for work like it too. Never undo or work around one of their changes.

Fix stale titles, deadlines and completion criteria with an update. Send only changed fields and preserve the card ID. Keep a card open if a source fails, and record the gap in the briefing.

## Requests and deadlines

- Require a specific request, a commitment the user made or a decision that blocks someone. A finished build, an offer to help or a suggestion to try something belongs in the project's catch-up. Skip optional settings and routine tool tips. Keep explicit review requests and approvals.
- Not sure the user agreed to do it? A line in meeting notes, "Alex will ..." written by someone else, or "I can look at that" is not yet a promise. Post it with `confirm: true`, no `draft` and no deadline they did not set. The body quotes what was said, by whom and when. Home asks "Did you agree to this?" and keeps it out of their day until they say yes. `confirm` is `agreed` after a yes: now prepare it. A "no" is a dismissal. Skip `confirm` for a direct ask, an issue assigned to them, or a promise in their own written words.
- Describe the actual result and what remains. Name both parts when an issue covers two. Use dates instead of relative words like "today" in titles. Keep secrets and raw credentials out of cards.
- Copy the current due date from the issue for the same deliverable. Preserve the time and offset for a timed commitment. If the source removed a date, clear the old one with `"deadline": null`. Never invent a date for an overdue reminder.
- When you infer something, write "probably" and the evidence in the same sentence.
