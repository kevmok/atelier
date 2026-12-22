// SQLite through Node's built-in node:sqlite (no native modules). WAL mode.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA_V1 = `
CREATE TABLE cards (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL,
  action_kind       TEXT,
  title             TEXT NOT NULL,
  body              TEXT,
  draft             TEXT,
  source_links      TEXT NOT NULL DEFAULT '[]',  -- JSON array of strings, as posted
  identity_keys     TEXT NOT NULL DEFAULT '[]',  -- JSON array, computed from source_links
  thread_id         TEXT,
  space_id          TEXT,
  confidence        REAL NOT NULL,
  recheck_score     REAL,
  score             REAL NOT NULL DEFAULT 0,     -- rank score at last write; GET /cards recomputes
  urgency           TEXT NOT NULL DEFAULT 'normal',
  deadline          TEXT,
  from_person       TEXT,
  asked_twice       INTEGER NOT NULL DEFAULT 0,
  has_later_replies INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','snoozed','dismissed')),
  snoozed_until     TEXT,
  resolution_note   TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  resolved_at       TEXT
);
CREATE INDEX cards_status ON cards(status);
CREATE INDEX cards_space ON cards(space_id);

-- One row per identity key, for overlap lookups.
CREATE TABLE card_keys (
  key     TEXT NOT NULL,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  PRIMARY KEY (key, card_id)
);
CREATE INDEX card_keys_card ON card_keys(card_id);

CREATE TABLE dismissals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id       TEXT NOT NULL,
  reason        TEXT NOT NULL CHECK (reason IN ('already_handled','stale','not_relevant','wrong_context')),
  note          TEXT,
  kind          TEXT,
  space_id      TEXT,
  title         TEXT,
  identity_keys TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX dismissals_created ON dismissals(created_at);

-- What the user chose or sent on a card.
CREATE TABLE learning_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id    TEXT NOT NULL,
  action     TEXT NOT NULL,
  choice     TEXT,
  text       TEXT,
  kind       TEXT,
  space_id   TEXT,
  title      TEXT,
  meta       TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX learning_log_card ON learning_log(card_id);

CREATE TABLE spaces (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  group_id       TEXT,              -- T3 thread group id
  lead_thread_id TEXT,
  folders        TEXT NOT NULL DEFAULT '[]',
  importance     REAL NOT NULL DEFAULT 0.5,
  catchup        TEXT,
  catchup_at     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE space_meetings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  date       TEXT NOT NULL,
  recap      TEXT,
  decisions  TEXT NOT NULL DEFAULT '[]',
  link       TEXT,
  link_key   TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX space_meetings_space ON space_meetings(space_id, date);
`;

const MIGRATIONS = [SCHEMA_V1];

// Additive changes since V1. They run on every start and are idempotent:
// new tables use IF NOT EXISTS, new columns are added only when missing.
// Existing rows are never rewritten; new columns get defaults.
const ADDITIVE_SQL = `
-- One row per queue-sweep run (POST /sweep-runs, MCP log_sweep_run).
CREATE TABLE IF NOT EXISTS sweep_runs (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at             TEXT NOT NULL,
  finished_at            TEXT NOT NULL,
  status                 TEXT NOT NULL CHECK (status IN ('ok','error','skipped')),
  created                INTEGER NOT NULL DEFAULT 0,
  updated                INTEGER NOT NULL DEFAULT 0,
  suppressed             INTEGER NOT NULL DEFAULT 0,
  rejected               INTEGER NOT NULL DEFAULT 0,
  resolved               INTEGER NOT NULL DEFAULT 0,
  skipped_like_dismissed INTEGER NOT NULL DEFAULT 0,
  note                   TEXT,
  thread_id              TEXT,
  created_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sweep_runs_started ON sweep_runs(started_at);

-- What the user opened and clicked in Atelier (POST /usage). Names and card ids only, never text.
CREATE TABLE IF NOT EXISTS usage_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  name    TEXT NOT NULL,
  card_id TEXT,
  detail  TEXT,
  ms      INTEGER
);
CREATE INDEX IF NOT EXISTS usage_log_at ON usage_log(at);

-- What the user changed on a card by saying so or with one click, with the values before (POST /card-changes).
CREATE TABLE IF NOT EXISTS card_changes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id    TEXT NOT NULL,
  title      TEXT NOT NULL,
  what       TEXT NOT NULL,
  said       TEXT,             -- the user's words; null = clicked on Home
  before     TEXT NOT NULL,    -- JSON: the changed fields as they were
  after      TEXT NOT NULL,    -- JSON: the same fields as set
  created_at TEXT NOT NULL,
  undone_at  TEXT
);
CREATE INDEX IF NOT EXISTS card_changes_created ON card_changes(created_at);

-- What changed on a project, by the user or an agent (see projects.ts).
CREATE TABLE IF NOT EXISTS space_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  at       TEXT NOT NULL,
  by       TEXT NOT NULL CHECK (by IN ('user','agent')),
  what     TEXT NOT NULL,
  text     TEXT NOT NULL,
  url      TEXT
);
CREATE INDEX IF NOT EXISTS space_log_space ON space_log(space_id, id);

-- One Home snapshot per local queue. Desk settings remain independent.
CREATE TABLE IF NOT EXISTS home_briefing (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL CHECK (json_valid(body))
);

-- Atelier-wide settings (GET/PATCH /settings). One row per key that is set;
-- value is JSON. An unset key has no row and reads as its default.
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

const ADDITIVE_COLUMNS: [table: string, column: string, decl: string][] = [
  // Poster-supplied slug that keeps several items behind one source link apart.
  ["cards", "item_key", "TEXT"],
  // JSON array: keys matched only as a fallback (a reply's thread root). Also in card_keys.
  ["cards", "weak_keys", "TEXT NOT NULL DEFAULT '[]'"],
  // JSON array: own keys of replies merged in by the thread fallback. They find the card again
  // and suppress reposts while it is closed, but are not its identity. Also in card_keys.
  ["cards", "merged_keys", "TEXT NOT NULL DEFAULT '[]'"],
  // When the user reopened a card that an agent had closed. Only newer evidence closes it again.
  ["cards", "reopened_at", "TEXT"],
  // The user's edit of the draft, and the draft it started from (a different one = an agent has
  // written a newer draft since).
  ["cards", "user_draft", "TEXT"],
  ["cards", "user_draft_base", "TEXT"],
  // The Slack message or conversation the draft is written for.
  ["cards", "send_to", "TEXT"],
  // When the user said "not now". The card stays open, out of the way, until they take it up again.
  ["cards", "held_at", "TEXT"],
  // 'asked' = an agent thinks the user promised this and waits for their yes; 'agreed' = they said yes.
  ["cards", "confirm", "TEXT"],
  // One emoji shown before the Space name; null = none.
  ["spaces", "emoji", "TEXT"],
  // Sidebar group: 'work', 'personal' or null (checked in store.ts, not by SQLite).
  ["spaces", "section", "TEXT"],
  // The project behind the Space (projects.ts). A Space from before these is an active project.
  ["spaces", "status", "TEXT NOT NULL DEFAULT 'active'"],
  ["spaces", "role", "TEXT"],
  ["spaces", "led_by", "TEXT"],
  ["spaces", "goal", "TEXT"],
  ["spaces", "next_step", "TEXT"],
  ["spaces", "next_who", "TEXT"],
  ["spaces", "due", "TEXT"],
  ["spaces", "due_what", "TEXT"],
  // JSON arrays: strings, and { url, label, by, removed? }.
  ["spaces", "words", "TEXT NOT NULL DEFAULT '[]'"],
  ["spaces", "links", "TEXT NOT NULL DEFAULT '[]'"],
  // JSON array: the fields the user set by hand. Agents leave these alone.
  ["spaces", "user_set", "TEXT NOT NULL DEFAULT '[]'"],
  // When an agent last looked at the project's sources, whether or not anything changed.
  ["spaces", "checked_at", "TEXT"],
];

function applyAdditive(db: DatabaseSync) {
  db.exec("BEGIN");
  try {
    db.exec(ADDITIVE_SQL);
    for (const [table, column, decl] of ADDITIVE_COLUMNS) {
      const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
        (c) => c.name,
      );
      if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function openDb(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  applyAdditive(db);
  return db;
}
