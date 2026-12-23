# What a full run reads

Read only apps named in the run's prompt that are connected. Load their tools first, then run these in one parallel batch. An app that is allowed but does not answer goes in `unavailable`.

| Source | Read | Why |
|---|---|---|
| Slack: asks | Messages to the user, since the window start | Direct messages, group messages and mentions |
| Slack: name | The user's name, without the noise channels | People write a name without tagging it |
| Slack: their own | Messages from the user | Evidence for dropping asks they already answered |
| Slack: watched channels | One search per channel in the watchlist | Asks that don't name them |
| Issue tracker | Issues assigned to them, updated in the last 14 days, any status | Urgent issues can sit in a backlog |
| Issue tracker | Unread notifications | Issues other people created for them |
| Calendar | Today through the end of the day after tomorrow | Holds count as meetings |
| Meeting notes | Meetings since the window start | Things they said they would do |
| T3 threads | `t3_thread_list`, `allProjects` true, `settled` false | Drafts they never sent, and their own promises |

Slack's `after:` takes a date and excludes it. Search `after:` the day before the window start's date, then drop messages older than the window by their time. Page through results until they are older than the window.

A candidate is a message that asks the user for something, an issue that is urgent or due within 7 days, a meeting in the next 36 hours, or a commitment from a meeting.

For each Slack candidate, read the whole thread. Drop it when the user replied after the ask, or someone else answered it in full. A list with finished work on it is a list the user stops trusting. Note who asked, when, and whether they asked again.

For each meeting in the next 36 hours, name what has to exist before it (a list, a draft, a decision). That prep is the item, not the meeting.

## T3 threads

Read threads updated inside the window: `t3_thread_read`, limit 8. Up to 10, newest first. Skip this thread, sweep threads and running ones. When two threads cover the same work, the newer one wins.

Home already shows an agent's question, approval or finished result live, so it gets no card. Close an open card that only repeats one, with the note "shown live on Home". Post a thread only for work it leaves the user to do elsewhere:
- A draft they said they would send themselves, with no trace that they did. For something no source shows, such as an email, write "probably not sent yet".
- Something they said they would do ("I'll ask", "later", "remind me") with no sign that they did.
- A reply that asks them something, on a message an agent sent for them.
- A next step only they can take.
