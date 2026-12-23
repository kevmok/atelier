# Repeating work

Updates the user owes on a schedule. The sweep drafts each one by itself and the card stays on Home until they send it. The rows are in `recurring.md` in the private folder; this file says how they work.

## How a row becomes a card

At the first full run at or after "Draft ready", when no card for that date exists, prepare it ([prepare.md](prepare.md)) and post one card: `kind` `unsent_draft`, `action_kind` `send`, `deadline` = Due, `item_key` = `<row>-<date>`, such as `team-weekly-2030-01-09`. An older open card for the same job is updated instead of doubled. No row runs on a day the user is out.

Put "Draft ready" before one of the user's full runs, or it waits for the next one.

Check for proof that it went out before you draft it, and on every later run: the user's message, or an update posted in the tracker. Proof closes the card. Unsent at the due time, it stays open with its date, so Home shows it late. The next one absorbs a missed one: close the old card with that note, never leave two.

## Stopped rows

Never draft a row under "Stopped" or post a card for it, even when the old request comes up again.

When the user dismisses a row's card as not relevant, or says they don't want it (`list_card_changes`, `what` `drop`), move the row there with the date and their words.

## Suggest a new row

When the user does the same kind of update by hand three times in four weeks, post one `ask` card: what you saw, the schedule you suggest, and "My pick: yes". At most one a week. Add the row only after they agree.
