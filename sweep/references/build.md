# Build today

A day with only short tasks feels empty. Home leads with one piece of real work above them. This file says how to pick it. Write `build` in the briefing: up to 3 ideas, best first. Home shows the first one, and the user can ask for another.

## When

- The first full run of a workday, and any full run where the list is empty or `buildAt` is from another day.
- Any run where the user finished or dropped an idea, or where its facts changed.
- Otherwise leave `build` out, and the queue keeps it.

## What counts

All of these are true:

1. The user makes something or thinks something through: a demo, a prototype, a design, a video, a plan, a test, a talk, a position on a hard question. At the end there is a thing that did not exist before.
2. It takes them an hour or more.
3. They can start today. If one part waits on a person, name the part they can do now.
4. It moves one of their projects: a `next_step` in `list_projects`, the top of the watchlist's focus list, or an issue of theirs with a date.

Never: a reply, a review, a status update, an approval, meeting prep, cleanup, or work on Atelier itself. If a task is only sending something, it belongs in `guide`.

A large card that sits undated at the bottom of Home is often the best one. So is a promise about their own work from a one-to-one. Look in: the next step of every active project, not only the top one, open cards of 60 minutes or more, and their open issues.

## Order

1. The one they started and have not finished. Do not swap it for a better idea.
2. A date in the next two weeks that needs more than one sitting.
3. The top of the focus list.
4. What fits the longest free gap in today's calendar.

Give three different kinds of work from at least two projects when you can, such as one to make and one to decide. A second choice that is the same job in other words does not help.

## Learn from what they do

`GET /usage?since=<14 days ago>` on the queue has `build.start`, `build.pass` (they asked for another) and `build.skip` (not today), with the idea's `id` in `detail`. `list_card_changes` has what they said about its card.

- Started: keep it first until it is done. Read its thread, and move `first` to the next step.
- Passed or skipped on two different days: leave it out for a week, unless it has a date within five days.
- Its card is on hold, dropped or done: remove it.
- Three days with nothing started: the list is wrong. Say so in the log, and pick work of another kind or a smaller first step.

## Fields

```json
"build": [{
  "id": "seed-guide",
  "title": "Write the first page of the seed guide",
  "why": "New members ask the same three questions every week, and you know the answers.",
  "first": "Pick the three questions.",
  "minutes": 120,
  "thread": "<T3 thread id>",
  "brief": "Let's write the first page of the seed guide today. ..."
}]
```

- `id`: short, and the same every day until the work is finished or dropped. The events above use it.
- `title`: up to 60 characters. A verb and the thing they will have at the end. Not "Make progress on the guide".
- `why`: one or two short sentences, up to 160 characters. Who it is for and why now, from a source you read. No praise and no slogans.
- `first`: one step of 15 minutes or less that they do themselves. Never "review the materials".
- `minutes`: a good first session, 60 to 240. Not the whole project.
- `card`: the open card for this work, if there is one. Home removes the idea when that card closes or goes on hold, so leave it out when the card covers only a part.
- `thread`: where the work already lives. Start opens it with `brief` typed in, and the user presses send. Leave it out for new work: Start then opens a new thread.
- `url`: the issue or doc, https only.
- `brief`: their first message to the agent, in their words, up to 1500 characters. The result they want, what is already true (with links), what is missing, and where to begin. It asks the agent for the first choice only they can make, with a recommendation. It never asks the agent to send, post or publish.

Every fact follows [evidence.md](evidence.md): checked at a source, and tentative things stay tentative.

Log one line: `- build: <title>`, or `- build: none, <reason>`. An empty list is right only when they are out.
