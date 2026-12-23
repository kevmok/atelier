# The automatic sweep

The sweep fills Home for you. It reads what changed in your apps and T3 threads, then:

- adds cards for what needs you, with a draft where a reply is enough, and closes what is done
- keeps every project's next step, date and catch-up current, and suggests projects you are missing
- picks one piece of real work to build today, and the few things to do next
- prepares your meetings, and drafts the updates you owe on a schedule
- files loose chats and settles finished ones, with Undo
- can keep your Slack status on what you work on

It never sends a message, posts a comment or changes your calendar. It is off until you set it up.

## Set it up

1. Finish the [normal setup](../README.md#use-your-own-work). Enable the `briefing`, `triage`, `meetings` and `follow-ups` workflows and name the apps it may read.
2. Run `node atelier.mjs sweep`. It adds your private files to `~/.atelier/sweep` and shows the current settings. Run it again at any time to check them.
3. Fill in `watchlist.md`: what matters now, whose asks come first, which channels to watch. Add your own rules to `rules.md`.
4. Open this checkout as a project in T3, so the agents in `.claude/agents` load. Say "Run the sweep."

It needs Python 3.8 or later and Claude Code as the T3 provider. The scripts read T3's local database, so use the T3 version this checkout targets.

| Private file | What it holds |
| --- | --- |
| `settings.json` | What the sweep may do, and when. See below. |
| `watchlist.md` | Your focus, people, channels and noise |
| `rules.md` | Your own rules and how your messages sound. They win over the rules in this folder. |
| `recurring.md` | Updates you owe on a schedule, and the ones you stopped |
| `slack-status.md` | The lines your Slack status can show |
| `state/` | Logs, and message text from the last run. Never exported. |

## Choose what it may do

| Setting | Start with | Change it to |
| --- | --- | --- |
| `home` | `"ask"`: you see each result and say yes first | `"auto"`: cards, projects and Home update without asking. A schedule needs this to be useful. |
| `linear` | `"read"`: it suggests changes to issues | `"own"`: it may create, date and cancel your own issues, [within limits](references/projects.md#change-the-issue-tracker). Applies to any issue tracker. |
| `slackStatus` | `false` | `true`: every run sets your status |
| `fullRuns` | `["10:00", "13:00", "16:30"]` | The times it reads every source. The first run of a day is always full. |
| `slack` | empty: Slack is not checked for changes | Your member ID, workspace address and first name |
| `skipThreads` | `[]` | T3 thread IDs to leave out |

`home` is enforced by the script that saves. Sending nothing and the `linear` limits are instructions to the agent, so also limit those tools in your apps and in T3. Run the sweep's thread without full access: it reads messages that other people write.

### Slack

Changes in Slack come from [agent-slack](https://github.com/stablyai/agent-slack), which uses your own sign-in. Install it and sign in, then fill in `slack`:

```json
"slack": { "userId": "U0123456789", "workspace": "https://example.slack.com", "name": "alex" }
```

Your member ID is in your Slack profile's menu. `name` finds messages that mention you without a tag.

### Slack status

Write your lines in `slack-status.md` first. Everyone in your workspace sees them. Then:

```sh
python3 sweep/scripts/slack_status.py        # what it would show now
python3 sweep/scripts/slack_status.py on     # or off, which also clears its own status
```

It shows a meeting line during calls and a line for the project you type about in T3. A status you set yourself always stays. If you clear one of its own, it stays away for the day. It uses no model. It works on macOS only, because it reads agent-slack's sign-in from the keychain.

### Repeating updates

Add a row to `recurring.md` with when the draft should be ready and when it is due. The draft waits on Home until you send it. Say "stop this" to end one for good.

## Put it on a schedule

Set `sweepIntervalMinutes` in your profile, then run `node atelier.mjs sweep` for the exact times. 15 minutes feels live. 30 or 60 costs less. Hours, workdays and time zone come from your profile too.

Ask your agent to create the tasks, in this project:

- one thread for all of them, with a fresh session for each run
- one weekday task per time, titled `Queue sweep HH:MM`, so Pulse shows them as one
- the prompt `Scheduled run: read sweep/references/dispatch.md and follow it.`
- the smallest Claude model on that thread. The scripts start the bigger one when it is needed.

T3 has to be open and the computer awake. Set `home` to `"auto"`. Otherwise a run waits for your yes, and later ones skip until you answer.

## What it costs

Most runs find nothing and stop after one script. The rest go up in steps:

1. A script checks Slack, T3 and the queue. No model reads anything.
2. The small model sorts what changed. An unanswered direct message, a mention, a meeting, a deadline or the source of an open card always goes on.
3. The big model judges only what is left. A script fetched its sources already.
4. A few full runs a day read everything again, and catch what the small model missed.

On one busy setup in December 2026, a judged short run cost about $0.75 and a full run about $3.50 at API list prices. To spend less, in this order: fewer `fullRuns`, a longer interval, then a smaller model in [`sweep-full.md`](../.claude/agents/sweep-full.md) and [`sweep-judge.md`](../.claude/agents/sweep-judge.md). The judge writes everything you read, so change that one last.

## Move to a new computer

```sh
node atelier.mjs export ~/atelier-settings.json                    # on the old one
node atelier.mjs setup --from ~/atelier-settings.json --save       # on the new one
```

The export holds your profile and the five private files. Treat it as private: it names people and projects. Cards, projects and logs stay in the old queue. On the new computer, sign in to your apps and agent-slack again, then create the schedule.

## Change how it works

[SKILL.md](SKILL.md) is the full run. The files in [references](references) hold one subject each: [cards](references/cards.md), [evidence](references/evidence.md), [projects](references/projects.md), [build ideas](references/build.md), [meetings](references/meetings.md), [preparing work](references/prepare.md) and [the briefing](references/briefing.md). Put what is only true for you in `rules.md`, and keep this folder for everyone.

Test a change with `npm run test:sweep`. The tests use invented data and no network.
