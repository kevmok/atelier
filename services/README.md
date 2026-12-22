# Atelier services

The queue stores cards, projects, the Home briefing, project meeting recaps, dismissals and sweep history in SQLite. Agents use the MCP server to read and update the queue. Neither service needs access to your calendar, mail or chat accounts.

Use `npm run start` from the repository root to load your profile. The CLI and Compose both publish ports 4510 and 4511 by default.

## Running Compose directly

These commands use Compose defaults unless you supply the same environment variables as your profile. Run them from the repository root.

```sh
docker compose -f services/docker-compose.yml up -d --build
docker compose -f services/docker-compose.yml logs -f
docker compose -f services/docker-compose.yml down
```

| Variable | Compose default | What it controls |
| --- | --- | --- |
| `ATELIER_QUEUE_PORT` | `4510` | HTTP API and events at `http://127.0.0.1:4510` |
| `ATELIER_MCP_PORT` | `4511` | Agent tools at `http://127.0.0.1:4511/mcp` |
| `ATELIER_TIME_ZONE` | `UTC` | Calendar days, snoozes and timestamps without an offset. Use a zone such as `Europe/Paris`. |
| `ATELIER_VIP_PEOPLE` | empty | Optional comma-separated names to prioritize in the queue. A single word matches any whole word in a name. |

Compose publishes both ports on loopback only. The containers communicate over the Compose network on ports 4410 and 4411. Each service has a `GET /health` endpoint. Docker restarts running services when its engine starts again. Start Docker at login for automatic recovery after a reboot.

The default Compose project is `atelier-portable`. Its `atelier-portable_queue-data` volume survives `down`. Changing ports keeps the same data. Use a different Compose project name for a separate data set. Keep the volume and any backups private.

## Queue API

The queue accepts browser requests from `t3code://app` and `t3code-dev://app`. Compose configures both services to accept the published loopback addresses and their internal hostnames. The queue rejects other origins and hosts with HTTP 403. Writes require `Content-Type: application/json`.

| Method and path | Body or query | Result |
| --- | --- | --- |
| `GET /health`, `POST /health` | Optional JSON for POST | `{ok}`. POST echoes its body. |
| `GET /cards` | `status`, `space_id` and `limit`. Status accepts `open`, `resolved`, `snoozed`, `dismissed` or `all`. | `{cards, generated_at}`. Open cards include `score` and `score_parts`. |
| `POST /cards` | Card fields | HTTP 201 for `created`, 200 for `updated` or `suppressed` and 422 for `rejected` |
| `GET /cards/:id` | | `{card}` |
| `PATCH /cards/:id` | Card fields or `add_source_links` | `{result, changed, card}`. Cards below the threshold return HTTP 422. |
| `POST /cards/:id/resolve` | `{note?, evidence_at?}` | `{changed, card}`; an agent sends a `note`. A card the user reopened stays open for agents (`kept_open`, `reason`) until `evidence_at` is later than its `reopened_at` |
| `POST /cards/:id/snooze` | `{until}` as an ISO timestamp or `YYYY-MM-DD` for the end of that local day | `{changed, card}` |
| `POST /cards/:id/dismiss` | `{reason, note?}`. Choose `already_handled`, `stale`, `not_relevant` or `wrong_context`. | `{changed, card, dismissal_id}` |
| `POST /cards/:id/reopen` | `{}` | Reopens a card and removes any dismissal; sets `reopened_at` when an agent had closed it |
| `PUT /cards/:id/draft` | `{text, base?}` (`text: null` goes back to the agent's draft) | `{changed, card}`; the user's edit lives in `user_draft`, and posts and patches never change it |
| `POST /cards/:id/reply-log` | `{action?, choice?, text?, meta?}`. Choose `sent`, `chose`, `edited`, `instructed` or `answered`. | `{entry}` |
| `POST /card-changes` | `{said?, changes}` with up to 20 of `{card, what, date?, title?, body?, draft?, note?}`. See [Changes the user makes](#changes-the-user-makes). | `{changes}`. All of them apply, or none. |
| `GET /card-changes` | `since` and `limit`. Defaults to the last day. | `{changes}`, newest first, with `said`, `before`, `after` and `undone_at` |
| `POST /card-changes/:id/undo` | `{}` | Puts the old values back. HTTP 409 if the card changed since. |
| `GET /dismissals` | `since` and `limit`. Defaults to the last 14 days. | `{since, dismissals}` |
| `GET /weights` | | Current multipliers by kind and Space |
| `POST /sweep-runs` | Sweep run | HTTP 201 with `{run, warnings?}` |
| `GET /sweep-runs` | `limit` defaults to 20 and caps at 200 | `{runs}` sorted by most recent start time |
| `POST /usage`, `GET /usage` | `{events: [{name, at?, card_id?, detail?, ms?}]}`; `?since=&limit=` (default 14 days) | what the user opens and clicks: names and ids only, text is refused. `GET` returns `counts` and the newest `events` |
| `GET /pulse` | | `{generated_at, services, sweep, queue}` |
| `GET /spaces`, `POST /spaces` | POST accepts `{id?, name, emoji?, section?, group_id?, lead_thread_id?, folders?, importance?}` and the project fields below. Importance ranges from 0 to 1. | `{spaces}` or `{space}`. The list includes `open_cards`. |
| `GET /spaces/:id`, `PATCH /spaces/:id`, `DELETE /spaces/:id` | PATCH accepts the POST fields except `id`. Omit fields to keep them or use `null` to clear optional values. | GET includes `open_cards`, recent meetings and `log`. PATCH returns `{space, changed, kept}`. |
| `PUT /spaces/:id/catchup` | `{catchup, at?}` | `{space}` |
| `GET /spaces/:id/meetings`, `POST /spaces/:id/meetings` | `{title, date, recap?, decisions?, link?}` | Updates by link, or by date and title when no link exists |
| `GET /briefing`, `PATCH /briefing` | PATCH accepts one or more Home sections | Full local briefing |
| `GET /settings`, `PATCH /settings` | PATCH accepts `{desk_thread_id}` up to 300 characters, or `null` to clear | `{settings: {desk_thread_id}}`. Unknown keys and wrong types return HTTP 400. |
| `GET /events` | | SSE stream with a `ready` message and `heartbeat` every 15 seconds. Events include `card.upserted`, `card.updated`, `changes.updated`, `space.updated`, `sweep.logged`, `settings.updated` and `briefing.updated`. |

### Project fields

A row of `spaces` is one of the user's projects, and code and routes keep the old name. `status` is `active`, `ongoing` (keeps coming), `paused`, `done`, `suggested` (an agent found it) or `dropped` (the user said no). `role` is `lead` or `helping`, with `led_by`, `goal`, `next_step`, `next_who` (`null` = the user), `due` (`YYYY-MM-DD`), `due_what` and `words`. `add_links` and `remove_links` change `links`; `notes` (`[{text, url?}]`) add lines to `log`.

- A write counts as the user's unless it sends `by: "agent"`. What the user set is listed in `user_set`: an agent's write skips those fields and returns them in `kept`. The user hands a field back by clearing it.
- `finished: "<proof>"` closes the current next step: it clears the step, who has it and the date, whoever wrote them.
- An agent cannot change `status`. A project it creates is always `suggested`, and gets 409 when one with that name or one of its links exists, dropped ones included. A link the user removed stays off.
- An agent write that changes nothing only moves `checked_at`.

### Card fields

A card needs `kind`, `title`, `source_links` and `confidence` between 0 and 1. Choose an `action_kind` for every card except an `unsent_draft`.

- `kind` can be `unsent_draft`, `ask`, `action` or `meeting_followup`.
- `action_kind` can be `reply`, `send`, `decide`, `approve`, `review`, `prepare`, `attend`, `update`, `follow_up`, `write` or `schedule`.
- `urgency` can be `low`, `normal`, `high` or `urgent`.
- Optional fields include `body`, `draft`, `send_to` (a link to the Slack message or conversation the draft is for), `item_key`, `thread_id`, `space_id`, `deadline`, `from_person`, `asked_twice`, `has_later_replies`, `recheck_score` and `confirm`.
- Send `confirm: true` on a new card when you are not sure the user agreed to do it. Home asks them first, and the card stays out of their day until they say yes.

Spaces can have an `emoji` of up to 16 code points and a `section` of `work` or `personal`. Both default to `null`.

### Changes the user makes

`POST /card-changes` saves what the user said or clicked as their own change. An agent uses it through `change_cards`, only for the user's own words in a chat. `said` holds those words. Home shows each change with **Undo**.

| `what` | Result |
| --- | --- |
| `hold` | Not now. The card gets `held_at`, moves to **Waiting** and is never overdue. |
| `resume` | Brings back a held or snoozed card. |
| `agree` | Yes, they promised it. Answers a card posted with `confirm: true`. |
| `done`, `drop`, `reopen` | Finished, not wanted (say why in `note`), or not finished after all. |
| `date` | Sets `date`, or takes it away with `null`. A date also ends a hold. |
| `edit` | Changes `title`, `body` or `draft`. |

### Home briefing

One local queue holds one briefing in SQLite. It survives a restart. Neither Home nor the agent needs to write meeting or follow-up files in a project. A new queue returns this object from `GET /briefing`.

```json
{ "at": "", "meetings": [], "outcomes": [], "replies": [], "waiting": [] }
```

Read the brief with `get_home_brief` first. After the user approves the change, send `update_home_brief` only the sections you want to replace. Each list you supply replaces the entire list. Omit a section to keep it or send `[]` to clear it. For example, this update replaces the meetings list and leaves outcomes and replies alone.

```json
{
  "calendarUnavailable": false,
  "meetings": [
    {
      "title": "Seed swap",
      "start": "2030-01-08T10:00:00+01:00",
      "end": "2030-01-08T10:30:00+01:00",
      "talkingPoints": ["Which seeds still need labels?"]
    }
  ]
}
```

| Section | Expected value |
| --- | --- |
| `guide` | Up to 5 things to do next, most important first. See [Do this next](#do-this-next). The queue sets `guideAt` when this list changes. |
| `build` | Up to 3 pieces of real work to make or decide today, best first. See [Build today](#build-today). The queue sets `buildAt` when this list changes. |
| `minutes` | How long each open card takes, as whole minutes from 1 to 480 by card ID: `{"card-1": 15}`. Home uses it for "I have 15 min". A card without a time always shows. |
| `chats` | Up to 20 threads in no group that belong to a project: `thread_id` and `project_id`. See [Tidy chats](#tidy-chats). |
| `settle` | Up to 20 finished threads: `thread_id`, `at` (when the agent read it) and an optional `why`. See [Tidy chats](#tidy-chats). |
| `meetings` | Up to 100 entries with `title` and `start`. Optional fields are `end`, `talkingPoints`, `cardIds`, `space`, `url`, `prep`, `choice` and `background`. |
| `outcomes` | Up to 50 entries with `title` and `cards`, a list of Home card keys. |
| `signals` | Up to 500 entries. Each has a unique `card` ID and a `state` of `overdue`, `waiting` or `optional`. The queue sets `signalsAt` when this list changes. Home ignores a signal if its card changed later. |
| `unavailable` | Up to 50 source names that need another check. Send `[]` after you check them all. |
| `replies` | Up to 500 entries with `card`, `person` and `url`. Match the waiting entry exactly and link to the reply. |
| `calendarUnavailable` | Boolean. Set it back to `false` when calendar access returns. |
| `waiting` | Home saves up to 500 entries with `card`, `person`, `date` (`YYYY-MM-DD`) and `since`. Agents can read these for approved reply checks. |

Use ISO timestamps with `Z` or a UTC offset for `start`, `end`, `remindAt`, `since` and `settle.at`. End times must follow start times. Supply HTTPS links without credentials, up to 20 talking points per meeting and up to 100 card keys per meeting or outcome. The queue rejects invalid fields and snapshots larger than 1 MiB without changing the saved brief.

`PATCH /briefing` accepts at least one section and returns the full saved object. Only the queue assigns `at`. Each briefing refresh updates that UTC timestamp and sends a `briefing.updated` event containing just the event type. A `waiting`-only save leaves the timestamp alone and sends no event. The MCP update tool rejects `waiting`, `at`, `guideAt`, `buildAt` and `signalsAt` and returns `{result: "updated", at}` on success.

#### Tidy chats

T3 stops an agent from changing a thread that has more access than its own. An agent that runs with less access can list threads here instead, and Home makes the change when it reads the briefing.

```json
{
  "chats": [{ "thread_id": "sample-seeds", "project_id": "orchard" }],
  "settle": [{ "thread_id": "sample-map", "at": "2030-01-08T08:00:00Z", "why": "The map is done." }]
}
```

- `chats`: Home moves a thread that is in no group into a project on the user's list. It does this once per thread, so one the user takes out stays out.
- `settle`: Home settles a thread that is idle. It skips a thread that is pinned, snoozed, waiting for an answer, reopened by the user, or opened or used after `at`.

Home says what it changed and offers Undo. A settled thread opens again when the user sends a message in it.

#### Do this next

`guide` puts the next few things to do at the top of Home, in your agent's words.

```json
{
  "guide": [
    {
      "id": "seed-labels",
      "card": "queue:1",
      "say": "Send Kit the label list.",
      "how": "The draft is ready. Add the two new seeds, then send it.",
      "minutes": 5,
      "remindAt": "2030-01-08T09:30:00+01:00"
    }
  ]
}
```

| Field | Expected value |
| --- | --- |
| `id` | A stable name, unique in the list. Keep it while the item stays the same. **Not today** hides an item by its `id` until the next day. |
| `say` | What to do, in one short sentence. |
| `how` | Optional. The way to do it. |
| `minutes` | Optional. A whole number from 1 to 480. |
| `card` | Optional. The Home card to open. |
| `meeting` | Optional. The `url` of a meeting in `meetings`, to open its prep. Use `card` or `meeting`, not both. |
| `remindAt` | Optional. When to show a desktop notification. |

Home shows the first three items. It leaves out an item once its card closes or its meeting ends. It goes back to its own suggestion when the list is from another day, or more than three hours old during work hours.

#### Build today

`build` puts one piece of real work above the short tasks: something to make, or something to think through and decide. Leave out messages, reviews and status updates. When it is set, Home lists `guide` as **Quick ones** beside it.

```json
{
  "build": [
    {
      "id": "seed-guide",
      "title": "Write the first page of the seed guide",
      "why": "New members ask the same three questions every week.",
      "first": "Pick the three questions.",
      "minutes": 120,
      "brief": "Help me write the first page of the seed guide. Start by listing the questions people ask most."
    }
  ]
}
```

| Field | Expected value |
| --- | --- |
| `id` | A stable name, unique in the list. Keep it until the work is finished or dropped. |
| `title`, `why` | What to make, and why it matters now. |
| `first` | Optional. The first step. |
| `minutes` | Optional. A whole number from 1 to 480. Home finds free time for it between meetings. |
| `thread`, `card` | Optional. The T3 thread or Home card it continues in. |
| `url` | Optional. An HTTPS link to the source. |
| `brief` | Optional. The first message for the chat. **Start** writes it, and the user sends it. |

**Show another** swaps to the next idea, and **Not today** hides one until tomorrow.

### Reminders

Home also reminds you 10 minutes before each meeting. Reminders need T3 Code to be open, with its notifications turned on and allowed by your system. A reminder more than 15 minutes late is skipped.

Two meeting fields help you walk in ready. `choice` is `{"go": true, "why": "..."}` and says whether to go. A meeting with `"go": false` gets no reminder. `background` is up to 10 facts as `{"text": "...", "url": "..."}`, where `url` is optional. Home shows the first four.

### Sweep runs

Send `started_at` and `status` (`ok`, `error` or `skipped`). Optional fields include `finished_at`, `counts`, `note` and `thread_id`. Use ISO timestamps. Explicit offsets take priority over the configured time zone. The server fills in the current time for a missing `finished_at` and assigns an `id`.

`counts` tracks `created`, `updated`, `suppressed`, `rejected`, `resolved` and `skipped_like_dismissed`. Missing counts default to zero.

### `GET /pulse`

```json
{
  "generated_at": "ISO",
  "services": [
    { "name": "queue", "ok": true, "latency_ms": 3, "detail": "20 open cards", "url": "optional" }
  ],
  "sweep": { "last_run": "SweepRun or null", "recent": ["up to 10 SweepRuns, newest first"] },
  "queue": { "open": 20, "by_kind": { "ask": 5 }, "resolved_today": 0, "dismissed_today": 0 }
}
```

Pulse checks only the local queue and MCP server by default. The queue caches service checks for 30 seconds. Queue counts and sweep history update with every request. “Today” follows `ATELIER_TIME_ZONE`.

To check other services, copy `services/config/pulse-targets.example.json` to `services/config/pulse-targets.json`. Add entries with `name`, `url` and an optional `timeout_ms`. The private file stays out of Git. Keep passwords and tokens out of these URLs. Anyone with access to the local API can see them.

The queue reads the file on each refresh. An absent file means no extra checks. Invalid JSON appears as a failed `pulse-targets` entry. Checks run in parallel with a 1.5-second timeout for MCP and 2.5 seconds for extra targets. Any status below 500 counts as reachable for an extra target, including login pages and redirects. The queue does not follow redirects.

If you run the queue directly with Node, it stores data in `queue.db` in the working directory unless you set `QUEUE_DB`. Set `MCP_URL` to an empty string to disable the MCP check. `PULSE_TARGETS_FILE` supplies a JSON file path, `PULSE_TARGETS` supplies an inline JSON array, and `PULSE_CACHE_MS` changes the cache interval.

## How the queue matches cards

The queue derives identity from `source_links`. Rewording a title keeps the same identity.

| Source | Strong key |
| --- | --- |
| Slack message | `slack:<channel>:<message ts>` and `slack-ts:<ts>` |
| Linear issue or comment | `linear:<TEAM-123>` or `linear:<TEAM-123>#comment-<id>` |
| T3 thread or turn | `t3:<id>` or `t3:<id>#<turn>` |
| File | `file:<absolute path>` |
| Quick capture | `capture:<uuid>` |
| Other URL | `url:<normalized>` |

A strong match updates an open card. If you resolved or dismissed the card within seven days, or snoozed it until a future time, the queue suppresses the new post. Otherwise the post creates a new card.

Replies, comments and turns carry their parent thread or issue as a weak key. Two replies can share a parent and still be separate asks. A reply and its parent can match when the existing card is open and both name the same person, or when `asked_twice` is true and either omits the name. The queue records those links in `merged_keys` so later posts can find the same card.

Give each task from a shared source its own `item_key`, such as `confirm-venue`. A keyed post matches only that key. An unkeyed post prefers unkeyed cards and warns when open cards share its links. Use `PATCH` to add a key to an existing card.

An `unsent_draft` needs confidence of 0.65, or 0.45 with draft text. Other kinds need 0.55 and a specific action. If `has_later_replies` is true, `recheck_score` or its fallback `confidence` must also reach 0.45. See `queue/src/rules.ts` and `queue/src/ranking.ts`.

## Agent tools

The MCP server exposes `post_decision`, `update_decision`, `resolve_decision`, `list_decisions`, `list_recent_dismissals`, `change_cards`, `list_card_changes`, `log_sweep_run`, `get_home_brief`, `update_home_brief`, `list_projects`, `update_project`, `suggest_project`, `set_space_catchup` and `add_space_meeting`. `update_project` writes as an agent; with `user_said`, the user's own words, it writes as the user and can change `status`. It calls the queue over HTTP. Its health response includes the tool count and queue connectivity.

## Tests

Use Node 24.15 or later. The queue tests use synthetic data and temporary databases. Several tests start a server on a random loopback port.

```sh
npm --prefix services/queue test
```

The integration tests check that all fifteen MCP tools are available, follow a decision through resolution and confirm the MCP update tool cannot overwrite Home’s waiting list. They use a private queue and open no ports.

```sh
npm --prefix services/mcp ci
npm --prefix services/mcp test
```

The optional MCP smoke test creates and resolves one `[smoke]` card. Use a test instance. Pass its MCP and queue URLs explicitly, as in this example for ports 4510 and 4511.

```sh
node services/mcp/scripts/smoke-client.ts http://127.0.0.1:4511/mcp http://127.0.0.1:4510
```
