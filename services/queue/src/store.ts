// The queue's data layer: card upsert with identity matching, status changes,
// dismissals, the learning log and Spaces. Every write that the frontend
// should see goes through `emit`, which the server wires to SSE.

import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  canonicalizeLink,
  identityFromLinks,
  mergeSourceLinks,
  type IdentityResult,
} from "./identity.ts";
import {
  computeMultipliers,
  scoreCard,
  type FeedbackEvent,
  type Multipliers,
  type ScoreParts,
} from "./ranking.ts";
import {
  ACTION_KINDS,
  CARD_KINDS,
  CARD_STATUSES,
  DISMISS_REASONS,
  URGENCIES,
  checkThreshold,
  decideMatch,
  decideThreadMatch,
  type ActionKind,
  type CardKind,
  type CardStatus,
  type DismissReason,
  type Urgency,
} from "./rules.ts";
import { createBriefing } from "./briefing.ts";
import { createChanges } from "./changes.ts";
import { createSettings } from "./settings.ts";
import { createSweepLog, instant } from "./sweeps.ts";
import { createUsageLog } from "./usage.ts";
import {
  DAY_MS,
  localDayStartMs,
  deadlineSortMs,
  isoNow,
  normalizeDeadline,
  parseDeadline,
  sinceMs,
} from "./time.ts";
import {
  HttpError,
  asObject,
  bad,
  optBool,
  optEnum,
  optNumber,
  optString,
  optStringArray,
  reqString,
  type Json,
} from "./validate.ts";

export type EmitFn = (event: string, data: Record<string, unknown>) => void;

export interface Card {
  id: string;
  kind: CardKind;
  action_kind: ActionKind | null;
  title: string;
  body: string | null;
  draft: string | null;
  /** The Slack message or conversation the draft is written for. Null = the poster did not say. */
  send_to: string | null;
  source_links: string[];
  /** Strong keys: a post that shares one is the same card. */
  identity_keys: string[];
  /** Weak keys (a reply's thread root): matched only when no card shares a strong key. */
  weak_keys: string[];
  /** Own keys of replies the thread fallback merged in: they find this card and suppress reposts, but are not its identity. */
  merged_keys: string[];
  /** Poster-supplied slug that keeps several items behind one source link apart. */
  item_key: string | null;
  thread_id: string | null;
  space_id: string | null;
  confidence: number;
  recheck_score: number | null;
  score: number;
  urgency: Urgency;
  deadline: string | null;
  from_person: string | null;
  asked_twice: boolean;
  has_later_replies: boolean;
  status: CardStatus;
  snoozed_until: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  /** When the user reopened a card an agent had closed. Only newer evidence closes it again. */
  reopened_at: string | null;
  /** The user's edit of `draft`, and the draft it started from. Posts and patches leave both. */
  user_draft: string | null;
  user_draft_base: string | null;
  /** When the user said "not now". The card stays open, out of the way, until they take it up again. */
  held_at: string | null;
  /** 'asked' = an agent thinks the user promised this and waits for their yes. Null = nothing to ask. */
  confirm: "asked" | "agreed" | null;
}

export type RankedCard = Card & { score_parts?: ScoreParts };

export type UpsertResult =
  | {
      result: "created" | "updated";
      changed: boolean;
      card: Card;
      /** "thread" when the card was found only through a thread-root key. */
      matched_by?: "thread";
      also_matches?: string[];
      warnings?: string[];
    }
  | {
      result: "suppressed";
      matched_card_id: string;
      matched_status: CardStatus;
      blocked_until: string;
      reason: string;
      warnings?: string[];
    }
  | {
      result: "rejected";
      reason: string;
      threshold?: number;
      matched_card_id?: string;
      unrecognized_links?: string[];
      warnings?: string[];
    };

export const SPACE_SECTIONS = ["work", "personal"] as const;
export type SpaceSection = (typeof SPACE_SECTIONS)[number];
/** Longest emoji, in code points: room for ZWJ sequences, flags and variation selectors. */
export const MAX_EMOJI_CODE_POINTS = 16;

export interface Space {
  id: string;
  name: string;
  /** One emoji shown before the name; null = none. */
  emoji: string | null;
  /** Sidebar group; null = not set (the frontend sorts it with work). */
  section: SpaceSection | null;
  group_id: string | null;
  lead_thread_id: string | null;
  folders: string[];
  importance: number;
  catchup: string | null;
  catchup_at: string | null;
  created_at: string;
  updated_at: string;
  open_cards?: number;
}

export interface Meeting {
  id: number;
  space_id: string;
  title: string;
  date: string;
  recap: string | null;
  decisions: string[];
  link: string | null;
  created_at: string;
  updated_at: string;
}

type Row = Record<string, SQLInputValue>;

const CONTENT_FIELDS = [
  "item_key",
  "kind",
  "action_kind",
  "title",
  "body",
  "draft",
  "send_to",
  "thread_id",
  "space_id",
  "confidence",
  "recheck_score",
  "urgency",
  "deadline",
  "from_person",
  "asked_twice",
  "has_later_replies",
] as const;
type ContentField = (typeof CONTENT_FIELDS)[number];
type CardFields = Partial<{ [K in ContentField]: Card[K] }>;

const POST_KEYS = new Set<string>([...CONTENT_FIELDS, "source_links", "confirm"]);
const PATCH_KEYS = new Set<string>([...CONTENT_FIELDS, "add_source_links"]);
const THRESHOLD_FIELDS: ContentField[] = [
  "kind",
  "action_kind",
  "confidence",
  "draft",
  "has_later_replies",
  "recheck_score",
];

function parseCardFields(o: Json, mode: "create" | "patch"): CardFields {
  const f: CardFields = {};
  const kind = optEnum(o, "kind", CARD_KINDS);
  if (kind === null) throw bad("kind cannot be null");
  if (kind !== undefined) f.kind = kind;
  else if (mode === "create") throw bad(`kind is required (one of ${CARD_KINDS.join(", ")})`);

  const actionKind = optEnum(o, "action_kind", ACTION_KINDS);
  if (actionKind !== undefined) f.action_kind = actionKind;

  if (mode === "create") f.title = reqString(o, "title", 300);
  else {
    const t = optString(o, "title", 300);
    if (t === null) throw bad("title cannot be empty");
    if (t !== undefined) f.title = t.trim();
  }
  for (const key of ["body", "draft"] as const) {
    const v = optString(o, key);
    if (v !== undefined) f[key] = v;
  }
  for (const key of ["thread_id", "space_id", "from_person"] as const) {
    const v = optString(o, key, 300);
    if (v !== undefined) f[key] = v === null ? null : v.trim();
  }
  const confidence = optNumber(o, "confidence", 0, 1);
  if (confidence === null) throw bad("confidence cannot be null");
  if (confidence !== undefined) f.confidence = confidence;
  else if (mode === "create")
    throw bad("confidence is required (0..1: how sure you are this needs the user)");

  const recheck = optNumber(o, "recheck_score", 0, 1);
  if (recheck !== undefined) f.recheck_score = recheck;

  const urgency = optEnum(o, "urgency", URGENCIES);
  if (urgency !== undefined) f.urgency = urgency ?? "normal";

  const deadline = optString(o, "deadline", 64);
  if (deadline !== undefined) {
    if (deadline === null) f.deadline = null;
    else {
      const norm = normalizeDeadline(deadline);
      if (!norm)
        throw bad(
          "deadline must be YYYY-MM-DD or an ISO datetime (no offset = configured time zone)",
        );
      f.deadline = norm;
    }
  }
  for (const key of ["asked_twice", "has_later_replies"] as const) {
    const v = optBool(o, key);
    if (v !== undefined) f[key] = v;
  }
  const sendTo = optString(o, "send_to", 500);
  if (sendTo !== undefined) {
    if (sendTo !== null && !SLACK_CONVERSATION.test(sendTo.trim()))
      throw bad(
        "send_to must be a Slack link to the message to answer (https://<ws>.slack.com/archives/<channel>/p<ts>) or to the conversation (https://<ws>.slack.com/archives/<channel>)",
      );
    if (sendTo !== null) f.send_to = sendTo.trim();
    else if (mode === "patch") f.send_to = null; // a post without send_to keeps the card's
  }
  const itemKey = optString(o, "item_key", 200);
  if (itemKey !== undefined) {
    if (itemKey !== null) f.item_key = itemKeySlug(itemKey);
    else if (mode === "patch") f.item_key = null; // a post without item_key keeps the card's
  }
  return f;
}

const SLACK_CONVERSATION =
  /^https:\/\/[a-z0-9-]+(\.enterprise)?\.slack\.com\/archives\/[CDG][A-Z0-9]{6,}(\/p\d{16})?\/?(\?\S*)?$/i;

/** item_key is stored as a slug ("Confirm venue" -> "confirm-venue") so reposts match. */
function itemKeySlug(raw: string): string {
  const slug = slugify(raw).replace(/-+$/, "");
  if (!slug) throw bad("item_key must contain letters or digits, e.g. confirm-venue");
  return slug;
}

function overlaps(a: Set<string>, b: Set<string>): boolean {
  for (const k of a) if (b.has(k)) return true;
  return false;
}

function uniq(keys: string[]): string[] {
  return [...new Set(keys)];
}

/**
 * A card's strong, merged and weak keys as matching sees them. Nothing is
 * rewritten in the database; older rows are read this way:
 *  - Cards written before thread roots became weak stored a reply's root as a
 *    strong key: a stored key that the card's own links yield only as a
 *    container (thread root, issue, T3 thread) counts as weak.
 *  - Cards written before Linear comments and T3 turns had their own keys
 *    stored the issue or thread instead: such a link's own key counts as strong.
 *  - Cards written before merged_keys kept a merged reply's own key in
 *    weak_keys: a weak key that the card's own links yield as strong counts as merged.
 */
function matchKeys(card: Card): { strong: Set<string>; merged: Set<string>; weak: Set<string> } {
  const own = identityFromLinks(card.source_links);
  const rootOnly = new Set(own.weak);
  const ownStrong = new Set(own.strong);
  const stored = new Set([...card.identity_keys, ...card.weak_keys, ...card.merged_keys]);
  const strong = new Set(card.identity_keys.filter((k) => !rootOnly.has(k)));
  for (const link of own.links) {
    if (stored.has(link.key) || !link.weak.some((w) => card.identity_keys.includes(w))) continue;
    for (const k of [link.key, ...link.aliases]) strong.add(k);
  }
  const merged = new Set(
    [...card.merged_keys, ...card.weak_keys.filter((k) => ownStrong.has(k))].filter(
      (k) => !strong.has(k),
    ),
  );
  const weak = new Set(
    [...card.weak_keys, ...card.identity_keys.filter((k) => rootOnly.has(k))].filter(
      (k) => !strong.has(k) && !merged.has(k),
    ),
  );
  return { strong, merged, weak };
}

/** Lowercased, single-spaced name, or null. */
function personKey(name: string | null | undefined): string | null {
  const n = name?.trim().toLowerCase().replace(/\s+/g, " ");
  return n || null;
}

/**
 * Whether a post that reaches a card only through its thread is the same ask
 * again: the same person (a first name matches a full name), or asked_twice
 * when the post or the card does not name the person. Anything else is a new
 * ask in the thread and gets its own card.
 */
function repeatAsk(post: { from_person?: string | null; asked_twice?: boolean }, card: Card) {
  const a = personKey(post.from_person);
  const b = personKey(card.from_person);
  if (a && b) {
    if (a === b) return true;
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    return !short.includes(" ") && long.split(" ")[0] === short;
  }
  return post.asked_twice === true;
}

function unknownKeys(o: Json, allowed: Set<string>): string[] {
  return Object.keys(o)
    .filter((k) => !allowed.has(k))
    .map((k) => `ignored unknown field: ${k}`);
}

function json<T>(s: unknown, fallback: T): T {
  if (typeof s !== "string") return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

function toCard(r: Row): Card {
  return {
    id: r.id as string,
    kind: r.kind as CardKind,
    action_kind: (r.action_kind as ActionKind | null) ?? null,
    title: r.title as string,
    body: (r.body as string | null) ?? null,
    draft: (r.draft as string | null) ?? null,
    send_to: (r.send_to as string | null) ?? null,
    source_links: json(r.source_links, [] as string[]),
    identity_keys: json(r.identity_keys, [] as string[]),
    weak_keys: json(r.weak_keys, [] as string[]),
    merged_keys: json(r.merged_keys, [] as string[]),
    item_key: (r.item_key as string | null) ?? null,
    thread_id: (r.thread_id as string | null) ?? null,
    space_id: (r.space_id as string | null) ?? null,
    confidence: r.confidence as number,
    recheck_score: (r.recheck_score as number | null) ?? null,
    score: r.score as number,
    urgency: r.urgency as Urgency,
    deadline: (r.deadline as string | null) ?? null,
    from_person: (r.from_person as string | null) ?? null,
    asked_twice: !!r.asked_twice,
    has_later_replies: !!r.has_later_replies,
    status: r.status as CardStatus,
    snoozed_until: (r.snoozed_until as string | null) ?? null,
    resolution_note: (r.resolution_note as string | null) ?? null,
    created_at: r.created_at as string,
    updated_at: r.updated_at as string,
    resolved_at: (r.resolved_at as string | null) ?? null,
    reopened_at: (r.reopened_at as string | null) ?? null,
    user_draft: (r.user_draft as string | null) ?? null,
    user_draft_base: (r.user_draft_base as string | null) ?? null,
    held_at: (r.held_at as string | null) ?? null,
    confirm: r.confirm === "asked" || r.confirm === "agreed" ? r.confirm : null,
  };
}

function cardParams(c: Card): Row {
  return {
    id: c.id,
    kind: c.kind,
    action_kind: c.action_kind,
    title: c.title,
    body: c.body,
    draft: c.draft,
    send_to: c.send_to,
    source_links: JSON.stringify(c.source_links),
    identity_keys: JSON.stringify(c.identity_keys),
    weak_keys: JSON.stringify(c.weak_keys),
    merged_keys: JSON.stringify(c.merged_keys),
    item_key: c.item_key,
    thread_id: c.thread_id,
    space_id: c.space_id,
    confidence: c.confidence,
    recheck_score: c.recheck_score,
    score: c.score,
    urgency: c.urgency,
    deadline: c.deadline,
    from_person: c.from_person,
    asked_twice: c.asked_twice ? 1 : 0,
    has_later_replies: c.has_later_replies ? 1 : 0,
    status: c.status,
    snoozed_until: c.snoozed_until,
    resolution_note: c.resolution_note,
    created_at: c.created_at,
    updated_at: c.updated_at,
    resolved_at: c.resolved_at,
    reopened_at: c.reopened_at,
    user_draft: c.user_draft,
    user_draft_base: c.user_draft_base,
    held_at: c.held_at,
    confirm: c.confirm,
  };
}

const CARD_COLUMNS = Object.keys(cardParams({} as Card));

function toSpace(r: Row): Space {
  const s: Space = {
    id: r.id as string,
    name: r.name as string,
    emoji: (r.emoji as string | null) ?? null,
    section: (SPACE_SECTIONS as readonly unknown[]).includes(r.section)
      ? (r.section as SpaceSection)
      : null,
    group_id: (r.group_id as string | null) ?? null,
    lead_thread_id: (r.lead_thread_id as string | null) ?? null,
    folders: json(r.folders, [] as string[]),
    importance: r.importance as number,
    catchup: (r.catchup as string | null) ?? null,
    catchup_at: (r.catchup_at as string | null) ?? null,
    created_at: r.created_at as string,
    updated_at: r.updated_at as string,
  };
  if (r.open_cards !== undefined) s.open_cards = Number(r.open_cards);
  return s;
}

function toMeeting(r: Row): Meeting {
  return {
    id: Number(r.id),
    space_id: r.space_id as string,
    title: r.title as string,
    date: r.date as string,
    recap: (r.recap as string | null) ?? null,
    decisions: json(r.decisions, [] as string[]),
    link: (r.link as string | null) ?? null,
    created_at: r.created_at as string,
    updated_at: r.updated_at as string,
  };
}

/** undefined = absent; null = clear (null or a blank string); else the trimmed emoji. */
function optEmoji(o: Json): string | null | undefined {
  const v = o.emoji;
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw bad("emoji must be a string, or null to clear");
  const t = v.trim();
  if (!t) return null;
  if ([...t].length > MAX_EMOJI_CODE_POINTS)
    throw bad(`emoji is longer than ${MAX_EMOJI_CODE_POINTS} characters; send one emoji`);
  return t;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function sameContent(a: Card, b: Card): boolean {
  for (const f of CONTENT_FIELDS) if (a[f] !== b[f]) return false;
  return (
    JSON.stringify(a.source_links) === JSON.stringify(b.source_links) &&
    JSON.stringify([...a.identity_keys].sort()) === JSON.stringify([...b.identity_keys].sort()) &&
    JSON.stringify([...a.weak_keys].sort()) === JSON.stringify([...b.weak_keys].sort()) &&
    JSON.stringify([...a.merged_keys].sort()) === JSON.stringify([...b.merged_keys].sort())
  );
}

export interface StoreOptions {
  db: DatabaseSync;
  now?: () => number;
  emit?: EmitFn;
}

export function createStore(opts: StoreOptions) {
  const db = opts.db;
  const now = opts.now ?? Date.now;
  const emit: EmitFn = opts.emit ?? (() => {});

  function tx<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  const insertCardStmt = db.prepare(
    `INSERT INTO cards (${CARD_COLUMNS.join(", ")}) VALUES (${CARD_COLUMNS.map((c) => `:${c}`).join(", ")})`,
  );
  const updateCardStmt = db.prepare(
    `UPDATE cards SET ${CARD_COLUMNS.filter((c) => c !== "id")
      .map((c) => `${c} = :${c}`)
      .join(", ")} WHERE id = :id`,
  );
  const getCardStmt = db.prepare("SELECT * FROM cards WHERE id = ?");
  const deleteKeysStmt = db.prepare("DELETE FROM card_keys WHERE card_id = ?");
  const insertKeyStmt = db.prepare("INSERT OR IGNORE INTO card_keys (key, card_id) VALUES (?, ?)");

  function writeCard(card: Card, insert: boolean) {
    (insert ? insertCardStmt : updateCardStmt).run(cardParams(card));
    deleteKeysStmt.run(card.id);
    for (const key of uniq([...card.identity_keys, ...card.weak_keys, ...card.merged_keys]))
      insertKeyStmt.run(key, card.id);
  }

  function getCardRow(id: string): Card | null {
    const row = getCardStmt.get(id) as Row | undefined;
    return row ? toCard(row) : null;
  }

  function requireCard(id: string): Card {
    const card = getCardRow(id);
    if (!card) throw new HttpError(404, "not_found", `no card with id ${id}`);
    return card;
  }

  function findMatches(keys: string[]): Card[] {
    if (keys.length === 0) return [];
    const rows = db
      .prepare(
        `SELECT DISTINCT c.* FROM cards c JOIN card_keys k ON k.card_id = c.id WHERE k.key IN (${keys.map(() => "?").join(",")})`,
      )
      .all(...keys) as Row[];
    return rows.map(toCard);
  }

  type MatchOutcome =
    | { action: "create" }
    | { action: "update"; card: Card; via: "link" | "merged" | "thread"; others: Card[] }
    | { action: "suppress"; card: Card; reason: string; blocked_until: string };

  /**
   * Which existing card a post is. Strong keys first: a card that shares
   * one is updated, or suppresses the post when the user closed it recently.
   * Next, a card that merged in this same message earlier (merged_keys)
   * does the same. Only then do weak keys count, and only against the other
   * side's strong keys (a reply and its thread's root message, never two
   * replies through their shared root); that fallback updates an open card
   * when the post is the same ask again (repeatAsk) and never suppresses.
   * With an item_key, only cards with that item_key are candidates: a keyed
   * post never takes over, or is suppressed by, an unkeyed card. Without
   * one, unkeyed cards win over keyed ones.
   */
  function matchCard(
    ident: IdentityResult,
    post: { item_key?: string | null; from_person?: string | null; asked_twice?: boolean },
    t: number,
  ): MatchOutcome {
    const itemKey = post.item_key ?? null;
    let candidates = findMatches(ident.keys);
    if (itemKey) candidates = candidates.filter((c) => c.item_key === itemKey);
    const postStrong = new Set(ident.strong);
    const postWeak = new Set(ident.weak);
    const byLink: Card[] = [];
    const byMerged: Card[] = [];
    const byThread: Card[] = [];
    for (const c of candidates) {
      const k = matchKeys(c);
      if (overlaps(postStrong, k.strong)) byLink.push(c);
      else if (overlaps(postStrong, k.merged)) byMerged.push(c);
      else if (overlaps(postWeak, k.strong) || overlaps(postStrong, k.weak)) byThread.push(c);
    }
    const prefer = (list: Card[]) => {
      const own = list.filter((c) => c.item_key === itemKey);
      return own.length ? own : list;
    };
    const othersOpen = (list: Card[], chosen: Card) =>
      list.filter((c) => c.id !== chosen.id && c.status === "open");
    for (const [list, via] of [
      [byLink, "link"],
      [byMerged, "merged"],
    ] as const) {
      if (!list.length) continue;
      const d = decideMatch(prefer(list), t);
      if (d.action === "update")
        return { action: "update", card: d.card, via, others: othersOpen(list, d.card) };
      return d;
    }
    // The caller woke expired snoozes first, so status "open" is current.
    const open = byThread.filter((c) => c.status === "open" && repeatAsk(post, c));
    const d = decideThreadMatch(prefer(open), t);
    if (d.action === "update")
      return { action: "update", card: d.card, via: "thread", others: othersOpen(open, d.card) };
    return { action: "create" };
  }

  // ----- ranking context -----

  function feedbackEvents(sinceIso: string): FeedbackEvent[] {
    return db
      .prepare(
        `SELECT reason AS type, kind, space_id, created_at AS at FROM dismissals WHERE created_at >= :since
         UNION ALL
         SELECT 'resolved' AS type, kind, space_id, resolved_at AS at FROM cards WHERE status = 'resolved' AND resolved_at >= :since`,
      )
      .all({ since: sinceIso }) as unknown as FeedbackEvent[];
  }

  function multipliers(): Multipliers {
    const t = now();
    return computeMultipliers(feedbackEvents(isoNow(t - 30 * DAY_MS)), t);
  }

  function spaceImportance(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of db.prepare("SELECT id, importance FROM spaces").all() as Row[])
      out[r.id as string] = r.importance as number;
    return out;
  }

  function rankContext() {
    return { now: now(), spaceImportance: spaceImportance(), multipliers: multipliers() };
  }

  // ----- snooze expiry -----

  /** Snoozes that ran out become open again (and the frontend hears about it). */
  function wakeSnoozed(): Card[] {
    const t = isoNow(now());
    const due = (
      db
        .prepare("SELECT * FROM cards WHERE status = 'snoozed' AND snoozed_until <= ?")
        .all(t) as Row[]
    ).map(toCard);
    const woken: Card[] = [];
    for (const card of due) {
      const next: Card = { ...card, status: "open", snoozed_until: null, updated_at: t };
      updateCardStmt.run(cardParams(next));
      woken.push(next);
      emit("card.updated", { change: "woke", card: next });
    }
    return woken;
  }

  // ----- cards -----

  function upsertCard(body: unknown): UpsertResult {
    const o = asObject(body);
    const warnings = unknownKeys(o, POST_KEYS);
    const fields = parseCardFields(o, "create");
    // Asked once, when the card is new: a later post never takes the user's answer back.
    const confirm = optBool(o, "confirm") ? ("asked" as const) : null;
    const links = optStringArray(o, "source_links");
    if (!links || links.length === 0) {
      return {
        result: "rejected",
        reason:
          "source_links is required: at least one Slack permalink, Linear id, T3 thread, file path or URL",
      };
    }
    const ident = identityFromLinks(links);
    for (const u of ident.unrecognized) warnings.push(`unrecognized source link ignored: ${u}`);
    const warn = warnings.length ? { warnings } : {};
    if (ident.keys.length === 0) {
      return {
        result: "rejected",
        reason: "none of the source_links could be recognized, so the card has no identity",
        unrecognized_links: ident.unrecognized,
        ...warn,
      };
    }

    return tx(() => {
      wakeSnoozed();
      const t = now();
      const decision = matchCard(ident, fields, t);
      if (decision.action === "suppress") {
        return {
          result: "suppressed",
          matched_card_id: decision.card.id,
          matched_status: decision.card.status,
          blocked_until: decision.blocked_until,
          reason: decision.reason,
          ...warn,
        } satisfies UpsertResult;
      }

      const existing = decision.action === "update" ? decision.card : null;
      const base: Card = existing ?? {
        id: randomUUID(),
        kind: fields.kind!,
        action_kind: null,
        title: fields.title!,
        body: null,
        draft: null,
        send_to: null,
        source_links: [],
        identity_keys: [],
        weak_keys: [],
        merged_keys: [],
        item_key: null,
        thread_id: null,
        space_id: null,
        confidence: fields.confidence!,
        recheck_score: null,
        score: 0,
        urgency: "normal",
        deadline: null,
        from_person: null,
        asked_twice: false,
        has_later_replies: false,
        status: "open",
        snoozed_until: null,
        resolution_note: null,
        created_at: isoNow(t),
        updated_at: isoNow(t),
        resolved_at: null,
        reopened_at: null,
        user_draft: null,
        user_draft_base: null,
        held_at: null,
        confirm,
      };
      const next: Card = { ...base, ...stripUndefined(fields) };
      if (next.kind === "unsent_draft" && !next.action_kind) next.action_kind = "send";
      next.source_links = mergeSourceLinks(base.source_links, links);
      const viaThread = decision.action === "update" && decision.via !== "link";
      if (viaThread) {
        // Found through the thread only: attach the links, but keep the
        // post's own keys as merged keys, so a fallback match never grows the
        // card's strong identity, yet the same message finds this card again.
        next.merged_keys = uniq([...base.merged_keys, ...ident.strong]).filter(
          (k) => !base.identity_keys.includes(k),
        );
      } else {
        next.identity_keys = uniq([...base.identity_keys, ...ident.strong]);
        next.merged_keys = base.merged_keys.filter((k) => !next.identity_keys.includes(k));
      }
      next.weak_keys = uniq([...base.weak_keys, ...ident.weak]).filter(
        (k) => !next.identity_keys.includes(k) && !next.merged_keys.includes(k),
      );

      const th = checkThreshold(next);
      if (!th.keep) {
        return {
          result: "rejected",
          reason: th.reason,
          threshold: th.threshold,
          ...(existing ? { matched_card_id: existing.id } : {}),
          ...warn,
        } satisfies UpsertResult;
      }

      const others = decision.action === "update" ? decision.others : [];
      if (!fields.item_key && others.length && [existing!, ...others].some((c) => c.item_key))
        warnings.push(
          `these links match ${others.length + 1} open cards; updated the most recent one${existing!.item_key ? "" : " without an item_key"}. Pass the item_key of the card you mean (list_decisions shows it)`,
        );
      const extra = {
        ...(viaThread ? { matched_by: "thread" as const } : {}),
        ...(others.length ? { also_matches: others.map((c) => c.id) } : {}),
        ...(warnings.length ? { warnings } : {}),
      };

      if (existing && sameContent(existing, next)) {
        return {
          result: "updated",
          changed: false,
          card: existing,
          ...extra,
        } satisfies UpsertResult;
      }
      next.updated_at = isoNow(t);
      if (existing && next.status === "snoozed") {
        // A snooze that ran out between the wake pass and now: treat as open.
        next.status = "open";
        next.snoozed_until = null;
      }
      next.score = scoreCard(next, rankContext()).score;
      writeCard(next, !existing);
      const result = existing ? "updated" : "created";
      emit("card.upserted", { result, card: next });
      return { result, changed: true, card: next, ...extra } satisfies UpsertResult;
    });
  }

  function patchCard(
    id: string,
    body: unknown,
  ):
    | { result: "updated"; changed: boolean; card: Card; warnings?: string[] }
    | { result: "rejected"; reason: string; threshold: number; card_id: string } {
    const o = asObject(body);
    const warnings = unknownKeys(o, PATCH_KEYS);
    const fields = parseCardFields(o, "patch");
    const add = optStringArray(o, "add_source_links") ?? [];
    return tx(() => {
      const card = requireCard(id);
      const next: Card = { ...card, ...stripUndefined(fields) };
      if (next.kind === "unsent_draft" && !next.action_kind) next.action_kind = "send";
      if (add.length) {
        const ident = identityFromLinks(add);
        for (const u of ident.unrecognized) warnings.push(`unrecognized source link ignored: ${u}`);
        next.source_links = mergeSourceLinks(card.source_links, add);
        next.identity_keys = uniq([...card.identity_keys, ...ident.strong]);
        next.merged_keys = card.merged_keys.filter((k) => !next.identity_keys.includes(k));
        next.weak_keys = uniq([...card.weak_keys, ...ident.weak]).filter(
          (k) => !next.identity_keys.includes(k) && !next.merged_keys.includes(k),
        );
      }
      if (THRESHOLD_FIELDS.some((f) => fields[f] !== undefined)) {
        const th = checkThreshold(next);
        if (!th.keep)
          return {
            result: "rejected" as const,
            reason: `${th.reason}; to drop the card use resolve instead`,
            threshold: th.threshold,
            card_id: id,
          };
      }
      const warn = warnings.length ? { warnings } : {};
      if (sameContent(card, next))
        return { result: "updated" as const, changed: false, card, ...warn };
      next.updated_at = isoNow(now());
      next.score = scoreCard(next, rankContext()).score;
      writeCard(next, false);
      emit("card.updated", { change: "patched", card: next });
      return { result: "updated" as const, changed: true, card: next, ...warn };
    });
  }

  function setStatus(card: Card, patch: Partial<Card>, change: string): Card {
    const next: Card = { ...card, ...patch, updated_at: isoNow(now()) };
    if (next.status === "open") next.score = scoreCard(next, rankContext()).score;
    updateCardStmt.run(cardParams(next));
    emit("card.updated", { change, card: next });
    return next;
  }

  /**
   * An agent closes a card with a note, the user without one. A card the user reopened stays open
   * for agents until they name evidence (`evidence_at`) from after that.
   */
  function resolveCard(
    id: string,
    body: unknown,
  ): { changed: boolean; card: Card; kept_open?: true; reason?: string } {
    const o = asObject(body);
    const note = optString(o, "note", 2000) ?? null;
    const evidence = instant(o, "evidence_at");
    if (evidence !== undefined && evidence > now() + 60_000)
      throw bad("evidence_at is in the future");
    return tx(() => {
      const card = requireCard(id);
      if (card.status === "resolved") return { changed: false, card };
      if (note !== null && card.reopened_at !== null) {
        if (evidence === undefined || evidence <= Date.parse(card.reopened_at))
          return {
            changed: false,
            card,
            kept_open: true as const,
            reason: `the user reopened this card at ${card.reopened_at}: it is not done. Close it only with evidence from after that, and send its time as evidence_at`,
          };
      }
      const t = isoNow(now());
      return {
        changed: true,
        card: setStatus(
          card,
          { status: "resolved", resolved_at: t, snoozed_until: null, resolution_note: note },
          "resolved",
        ),
      };
    });
  }

  function snoozeCard(id: string, body: unknown): { changed: boolean; card: Card } {
    const o = asObject(body);
    const untilRaw = reqString(o, "until", 64);
    const parsed = parseDeadline(untilRaw);
    const untilMs = parsed ? deadlineSortMs(untilRaw) : NaN;
    if (!parsed || !Number.isFinite(untilMs))
      throw bad("until must be an ISO datetime (or YYYY-MM-DD = end of that local day)");
    if (untilMs <= now()) throw bad("until must be in the future");
    return tx(() => {
      const card = requireCard(id);
      if (card.status !== "open" && card.status !== "snoozed") {
        throw new HttpError(409, "conflict", `card is ${card.status}; reopen it before snoozing`);
      }
      return {
        changed: true,
        card: setStatus(card, { status: "snoozed", snoozed_until: isoNow(untilMs) }, "snoozed"),
      };
    });
  }

  function addDismissal(card: Card, reason: DismissReason, note: string | null, at: string) {
    const res = db
      .prepare(
        "INSERT INTO dismissals (card_id, reason, note, kind, space_id, title, identity_keys, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        card.id,
        reason,
        note,
        card.kind,
        card.space_id,
        card.title,
        JSON.stringify(card.identity_keys),
        at,
      );
    return Number(res.lastInsertRowid);
  }

  /** Undo: the dismissal no longer teaches the ranking anything. */
  function dropDismissal(cardId: string) {
    db.prepare(
      "DELETE FROM dismissals WHERE id = (SELECT MAX(id) FROM dismissals WHERE card_id = ?)",
    ).run(cardId);
  }

  function dismissCard(
    id: string,
    body: unknown,
  ): { changed: boolean; card: Card; dismissal_id?: number } {
    const o = asObject(body);
    const reason = optEnum(o, "reason", DISMISS_REASONS);
    if (!reason) throw bad(`reason is required (one of ${DISMISS_REASONS.join(", ")})`);
    const note = optString(o, "note", 2000) ?? null;
    return tx(() => {
      const card = requireCard(id);
      if (card.status === "dismissed") return { changed: false, card };
      const t = isoNow(now());
      const dismissalId = addDismissal(card, reason, note, t);
      const next = setStatus(
        card,
        { status: "dismissed", resolved_at: t, snoozed_until: null, resolution_note: note },
        "dismissed",
      );
      return { changed: true, card: next, dismissal_id: dismissalId };
    });
  }

  function reopenCard(id: string): { changed: boolean; card: Card } {
    return tx(() => {
      const card = requireCard(id);
      if (card.status === "open") return { changed: false, card };
      if (card.status === "dismissed") dropDismissal(card.id);
      const overruled = card.status === "resolved" && card.resolution_note !== null;
      return {
        changed: true,
        card: setStatus(
          card,
          {
            status: "open",
            resolved_at: null,
            snoozed_until: null,
            resolution_note: null,
            ...(overruled ? { reopened_at: isoNow(now()) } : {}),
          },
          "reopened",
        ),
      };
    });
  }

  /**
   * Keeps the user's edit of a draft: `{text, base}`, or `{text: null}` to go back to the agent's.
   * `updated_at` stays, because nothing changed that an agent should check again.
   */
  function saveUserDraft(id: string, body: unknown): { changed: boolean; card: Card } {
    const o = asObject(body);
    const text = optString(o, "text");
    if (text === undefined) throw bad("text is required (null goes back to the agent's draft)");
    const base = text === null ? null : (optString(o, "base") ?? null);
    return tx(() => {
      const card = requireCard(id);
      if (card.user_draft === text && card.user_draft_base === base)
        return { changed: false, card };
      const next: Card = { ...card, user_draft: text, user_draft_base: base };
      updateCardStmt.run(cardParams(next));
      emit("card.updated", { change: "user_draft", card: next });
      return { changed: true, card: next };
    });
  }

  const REPLY_ACTIONS = ["sent", "chose", "edited", "instructed", "answered"] as const;

  function logReply(id: string, body: unknown) {
    const o = asObject(body);
    const action = optEnum(o, "action", REPLY_ACTIONS) ?? "sent";
    const choice = optString(o, "choice", 2000) ?? null;
    const text = optString(o, "text") ?? null;
    if (!choice && !text) throw bad("send choice and/or text");
    const meta =
      o.meta === undefined || o.meta === null ? null : JSON.stringify(asObject(o.meta, "meta"));
    const card = requireCard(id);
    const t = isoNow(now());
    const res = db
      .prepare(
        "INSERT INTO learning_log (card_id, action, choice, text, kind, space_id, title, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(card.id, action, choice, text, card.kind, card.space_id, card.title, meta, t);
    return {
      id: Number(res.lastInsertRowid),
      card_id: card.id,
      action,
      choice,
      text,
      created_at: t,
    };
  }

  function getCard(id: string): Card {
    return requireCard(id);
  }

  function listCards(q: { status?: string | null; space_id?: string | null; limit?: number }): {
    cards: RankedCard[];
    generated_at: string;
  } {
    const status = q.status ?? "open";
    if (status !== "all" && !(CARD_STATUSES as readonly string[]).includes(status)) {
      throw bad(`status must be one of: ${CARD_STATUSES.join(", ")}, all`);
    }
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
    wakeSnoozed();
    const where: string[] = [];
    const params: Row = {};
    if (status !== "all") {
      where.push("status = :status");
      params.status = status;
    }
    if (q.space_id) {
      where.push("space_id = :space_id");
      params.space_id = q.space_id;
    }
    const rows = db
      .prepare(`SELECT * FROM cards ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`)
      .all(params) as Row[];
    const ctx = rankContext();
    const cards: RankedCard[] = rows.map((r) => {
      const card = toCard(r);
      if (card.status !== "open") return card;
      const { score, parts } = scoreCard(card, ctx);
      return { ...card, score, score_parts: parts };
    });
    cards.sort((a, b) => {
      const ao = a.status === "open" ? 0 : 1;
      const bo = b.status === "open" ? 0 : 1;
      if (ao !== bo) return ao - bo;
      if (ao === 0) {
        if (b.score !== a.score) return b.score - a.score;
        const d = deadlineSortMs(a.deadline) - deadlineSortMs(b.deadline);
        if (d !== 0 && !Number.isNaN(d)) return d;
        return a.created_at.localeCompare(b.created_at);
      }
      return b.updated_at.localeCompare(a.updated_at);
    });
    return { cards: cards.slice(0, limit), generated_at: isoNow(ctx.now) };
  }

  /** Counts for GET /pulse. "Today" starts at midnight in the configured time zone. */
  function queueStats(): {
    open: number;
    by_kind: Record<CardKind, number>;
    resolved_today: number;
    dismissed_today: number;
  } {
    wakeSnoozed();
    const byKind = Object.fromEntries(CARD_KINDS.map((k) => [k, 0])) as Record<CardKind, number>;
    let open = 0;
    for (const r of db
      .prepare("SELECT kind, COUNT(*) AS n FROM cards WHERE status = 'open' GROUP BY kind")
      .all() as Row[]) {
      byKind[r.kind as CardKind] = Number(r.n);
      open += Number(r.n);
    }
    const since = isoNow(localDayStartMs(now()));
    const closedToday = (status: string) =>
      Number(
        (
          db
            .prepare("SELECT COUNT(*) AS n FROM cards WHERE status = ? AND resolved_at >= ?")
            .get(status, since) as Row
        ).n,
      );
    return {
      open,
      by_kind: byKind,
      resolved_today: closedToday("resolved"),
      dismissed_today: closedToday("dismissed"),
    };
  }

  function listDismissals(q: { since?: string | null; limit?: number }) {
    let since = isoNow(now() - 14 * DAY_MS);
    if (q.since) {
      const from = sinceMs(q.since);
      if (from === null)
        throw bad("since must be YYYY-MM-DD (start of that local day) or an ISO datetime");
      since = isoNow(from);
    }
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 500);
    const rows = db
      .prepare(
        `SELECT d.id, d.card_id, d.reason, d.note, d.kind, d.space_id, d.title, d.identity_keys, d.created_at,
                c.source_links, c.status AS card_status
         FROM dismissals d LEFT JOIN cards c ON c.id = d.card_id
         WHERE d.created_at >= ? ORDER BY d.created_at DESC LIMIT ?`,
      )
      .all(since, limit) as Row[];
    return {
      since,
      dismissals: rows.map((r) => ({
        id: Number(r.id),
        card_id: r.card_id,
        reason: r.reason as DismissReason,
        note: r.note ?? null,
        kind: r.kind ?? null,
        space_id: r.space_id ?? null,
        title: r.title ?? null,
        identity_keys: json(r.identity_keys, [] as string[]),
        source_links: json(r.source_links, [] as string[]),
        card_status: r.card_status ?? null,
        created_at: r.created_at,
      })),
    };
  }

  // ----- spaces -----

  function requireSpace(id: string): Space {
    const row = db.prepare("SELECT * FROM spaces WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new HttpError(404, "not_found", `no space with id ${id}`);
    return toSpace(row);
  }

  function listSpaces(): Space[] {
    const rows = db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM cards c WHERE c.space_id = s.id AND c.status = 'open') AS open_cards
         FROM spaces s ORDER BY s.importance DESC, s.name`,
      )
      .all() as Row[];
    return rows.map(toSpace);
  }

  function openCardCount(spaceId: string): number {
    return Number(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM cards WHERE space_id = ? AND status = 'open'")
          .get(spaceId) as Row
      ).n,
    );
  }

  function getSpace(id: string): Space & { meetings: Meeting[] } {
    return { ...requireSpace(id), open_cards: openCardCount(id), meetings: listMeetings(id, 20) };
  }

  function spaceFields(o: Json, mode: "create" | "patch") {
    const out: Partial<Space> = {};
    if (mode === "create") out.name = reqString(o, "name", 200);
    else {
      const n = optString(o, "name", 200);
      if (n === null) throw bad("name cannot be empty");
      if (n !== undefined) out.name = n.trim();
    }
    const emoji = optEmoji(o);
    if (emoji !== undefined) out.emoji = emoji;
    const section = optEnum(o, "section", SPACE_SECTIONS);
    if (section !== undefined) out.section = section;
    for (const key of ["group_id", "lead_thread_id"] as const) {
      const v = optString(o, key, 300);
      if (v !== undefined) out[key] = v === null ? null : v.trim();
    }
    const folders = optStringArray(o, "folders", 100);
    if (folders) out.folders = folders;
    const importance = optNumber(o, "importance", 0, 1);
    if (importance !== undefined && importance !== null) out.importance = importance;
    return out;
  }

  function writeSpace(s: Space, insert: boolean) {
    const p: Row = {
      id: s.id,
      name: s.name,
      emoji: s.emoji,
      section: s.section,
      group_id: s.group_id,
      lead_thread_id: s.lead_thread_id,
      folders: JSON.stringify(s.folders),
      importance: s.importance,
      catchup: s.catchup,
      catchup_at: s.catchup_at,
      created_at: s.created_at,
      updated_at: s.updated_at,
    };
    const cols = Object.keys(p);
    db.prepare(
      insert
        ? `INSERT INTO spaces (${cols.join(", ")}) VALUES (${cols.map((c) => `:${c}`).join(", ")})`
        : `UPDATE spaces SET ${cols
            .filter((c) => c !== "id")
            .map((c) => `${c} = :${c}`)
            .join(", ")} WHERE id = :id`,
    ).run(p);
  }

  function createSpace(body: unknown): Space {
    const o = asObject(body);
    const f = spaceFields(o, "create");
    const rawId = optString(o, "id", 64);
    const id = rawId ? rawId.trim() : slugify(f.name!);
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))
      throw bad("id must be lowercase letters, digits, - or _ (max 64)");
    return tx(() => {
      if (db.prepare("SELECT 1 FROM spaces WHERE id = ?").get(id))
        throw new HttpError(409, "conflict", `space ${id} already exists`);
      const t = isoNow(now());
      const s: Space = {
        id,
        name: f.name!,
        emoji: f.emoji ?? null,
        section: f.section ?? null,
        group_id: f.group_id ?? null,
        lead_thread_id: f.lead_thread_id ?? null,
        folders: f.folders ?? [],
        importance: f.importance ?? 0.5,
        catchup: null,
        catchup_at: null,
        created_at: t,
        updated_at: t,
      };
      writeSpace(s, true);
      emit("space.updated", { change: "created", space: s });
      return s;
    });
  }

  function patchSpace(id: string, body: unknown): Space {
    const f = spaceFields(asObject(body), "patch");
    return tx(() => {
      const s = { ...requireSpace(id), ...stripUndefined(f), updated_at: isoNow(now()) };
      delete s.open_cards;
      writeSpace(s, false);
      emit("space.updated", { change: "updated", space: s });
      return s;
    });
  }

  function deleteSpace(id: string): { deleted: true; id: string } {
    return tx(() => {
      requireSpace(id);
      db.prepare("DELETE FROM spaces WHERE id = ?").run(id);
      db.prepare("UPDATE cards SET space_id = NULL WHERE space_id = ?").run(id);
      emit("space.updated", { change: "deleted", space: { id } });
      return { deleted: true as const, id };
    });
  }

  function setCatchup(id: string, body: unknown): Space {
    const o = asObject(body);
    const catchup = optString(o, "catchup", 4000);
    if (catchup === undefined) throw bad("catchup is required (string, or null to clear)");
    const atRaw = optString(o, "at", 64);
    let at = isoNow(now());
    if (atRaw) {
      const d = parseDeadline(atRaw);
      if (!d || d.kind !== "instant") throw bad("at must be an ISO datetime");
      at = isoNow(d.ms);
    }
    return tx(() => {
      const s: Space = {
        ...requireSpace(id),
        catchup: catchup?.trim() ?? null,
        catchup_at: catchup ? at : null,
        updated_at: isoNow(now()),
      };
      writeSpace(s, false);
      emit("space.updated", { change: "catchup", space: s });
      return s;
    });
  }

  function listMeetings(spaceId: string, limit = 50): Meeting[] {
    return (
      db
        .prepare(
          "SELECT * FROM space_meetings WHERE space_id = ? ORDER BY date DESC, id DESC LIMIT ?",
        )
        .all(spaceId, limit) as Row[]
    ).map(toMeeting);
  }

  function addMeeting(
    spaceId: string,
    body: unknown,
  ): { result: "created" | "updated"; changed: boolean; meeting: Meeting } {
    const o = asObject(body);
    const title = reqString(o, "title", 300);
    const date = reqString(o, "date", 64);
    if (!parseDeadline(date)) throw bad("date must be YYYY-MM-DD or an ISO datetime");
    const recap = optString(o, "recap");
    let decisions: string[] | undefined;
    if (typeof o.decisions === "string") decisions = o.decisions.trim() ? [o.decisions.trim()] : [];
    else decisions = optStringArray(o, "decisions", 100);
    const link = optString(o, "link", 2000);
    const linkKey = link ? (canonicalizeLink(link)?.key ?? null) : null;
    return tx(() => {
      const space = requireSpace(spaceId);
      const existingRow = (
        linkKey
          ? db
              .prepare("SELECT * FROM space_meetings WHERE space_id = ? AND link_key = ?")
              .get(spaceId, linkKey)
          : db
              .prepare(
                "SELECT * FROM space_meetings WHERE space_id = ? AND date = ? AND lower(title) = lower(?)",
              )
              .get(spaceId, date, title)
      ) as Row | undefined;
      const t = isoNow(now());
      if (existingRow) {
        const prev = toMeeting(existingRow);
        const next: Meeting = {
          ...prev,
          title,
          date,
          recap: recap === undefined ? prev.recap : recap,
          decisions: decisions ?? prev.decisions,
          link: link === undefined ? prev.link : link,
        };
        const changed =
          JSON.stringify({ ...next, updated_at: "" }) !==
          JSON.stringify({ ...prev, updated_at: "" });
        if (!changed) return { result: "updated" as const, changed: false, meeting: prev };
        next.updated_at = t;
        db.prepare(
          "UPDATE space_meetings SET title = ?, date = ?, recap = ?, decisions = ?, link = ?, link_key = ?, updated_at = ? WHERE id = ?",
        ).run(
          next.title,
          next.date,
          next.recap,
          JSON.stringify(next.decisions),
          next.link,
          next.link ? (canonicalizeLink(next.link)?.key ?? null) : null,
          t,
          next.id,
        );
        emit("space.updated", { change: "meeting_updated", space, meeting: next });
        return { result: "updated" as const, changed: true, meeting: next };
      }
      const res = db
        .prepare(
          "INSERT INTO space_meetings (space_id, title, date, recap, decisions, link, link_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          spaceId,
          title,
          date,
          recap ?? null,
          JSON.stringify(decisions ?? []),
          link ?? null,
          linkKey,
          t,
          t,
        );
      const meeting = toMeeting(
        db.prepare("SELECT * FROM space_meetings WHERE id = ?").get(res.lastInsertRowid) as Row,
      );
      emit("space.updated", { change: "meeting_added", space, meeting });
      return { result: "created" as const, changed: true, meeting };
    });
  }

  /** Dev only: wipe cards, dismissals and the learning log (and Spaces with all=true). */
  function reset(all: boolean) {
    return tx(() => {
      const count = (table: string) =>
        (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
      const counts: Record<string, number> = {
        cards: count("cards"),
        dismissals: count("dismissals"),
        learning_log: count("learning_log"),
      };
      db.exec(
        "DELETE FROM card_keys; DELETE FROM cards; DELETE FROM dismissals; DELETE FROM learning_log; DELETE FROM card_changes;",
      );
      if (all) {
        counts.spaces = count("spaces");
        counts.space_meetings = count("space_meetings");
        db.exec("DELETE FROM space_meetings; DELETE FROM spaces;");
      }
      return counts;
    });
  }

  const sweeps = createSweepLog({ db, now, emit });
  const usage = createUsageLog({ db, now });
  const settings = createSettings({ db, now, emit, tx });
  const briefing = createBriefing({ db, now, emit, tx });
  const changes = createChanges({
    db,
    now,
    emit,
    tx,
    requireCard,
    addDismissal,
    dropDismissal,
    saveCard: (card) => {
      const next =
        card.status === "open" ? { ...card, score: scoreCard(card, rankContext()).score } : card;
      updateCardStmt.run(cardParams(next));
      return next;
    },
  });

  return {
    upsertCard,
    patchCard,
    getCard,
    listCards,
    resolveCard,
    snoozeCard,
    dismissCard,
    reopenCard,
    saveUserDraft,
    logReply,
    listDismissals,
    queueStats,
    logSweepRun: sweeps.logSweepRun,
    listSweepRuns: sweeps.listSweepRuns,
    logUsage: usage.logUsage,
    getUsage: usage.getUsage,
    applyChanges: changes.applyChanges,
    undoChange: changes.undoChange,
    listChanges: changes.listChanges,
    getBriefing: briefing.getBriefing,
    patchBriefing: briefing.patchBriefing,
    getSettings: settings.getSettings,
    patchSettings: settings.patchSettings,
    wakeSnoozed,
    multipliers,
    listSpaces,
    getSpace,
    createSpace,
    patchSpace,
    deleteSpace,
    setCatchup,
    addMeeting,
    listMeetings,
    reset,
  };
}

export type Store = ReturnType<typeof createStore>;

function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o))
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
