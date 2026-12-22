// Changes the user makes by saying so (their desk thread, through MCP) or with one click on Home.
// Each one is applied as the user's own, kept with the values it replaced, and can be undone.

import type { DatabaseSync } from "node:sqlite";
import type { Card, EmitFn } from "./store.ts";
import type { DismissReason } from "./rules.ts";
import { DAY_MS, isoNow, normalizeDeadline, sinceMs } from "./time.ts";
import { HttpError, asObject, bad, optEnum, optString, reqString, type Json } from "./validate.ts";

export const CHANGE_KINDS = [
  "hold",
  "resume",
  "agree",
  "done",
  "drop",
  "reopen",
  "date",
  "edit",
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

const MAX_CHANGES = 20;
/** Changes that leave nothing for an agent to check again, so `updated_at` stays. */
const QUIET = new Set<string>(["held_at", "user_draft", "user_draft_base"]);

export interface CardChange {
  id: number;
  card_id: string;
  title: string;
  what: ChangeKind;
  /** What the user said. Null = they clicked it themselves. */
  said: string | null;
  before: Partial<Card>;
  after: Partial<Card>;
  created_at: string;
  undone_at: string | null;
}

interface Request {
  card: string;
  what: ChangeKind;
  entry: Json;
}

const conflict = (message: string) => new HttpError(409, "conflict", message);

const pick = (card: Card, keys: string[]): Partial<Card> =>
  Object.fromEntries(keys.map((key) => [key, card[key as keyof Card]]));

function requireActive(card: Card) {
  if (card.status !== "open" && card.status !== "snoozed")
    throw conflict(`"${card.title}" is ${card.status}; reopen it first`);
}

/** The fields one change sets. An empty object means the card already is that way. */
function fieldsFor({ what, entry }: Request, card: Card, at: string, said: string | null) {
  if (what === "reopen") {
    if (card.status === "open") return {};
    const overruled = card.status === "resolved" && card.resolution_note !== null;
    return {
      status: "open",
      resolved_at: null,
      snoozed_until: null,
      resolution_note: null,
      ...(overruled ? { reopened_at: at } : {}),
    } satisfies Partial<Card>;
  }
  requireActive(card);
  switch (what) {
    case "hold":
      return card.held_at ? {} : { held_at: at };
    case "resume":
      return {
        ...(card.held_at ? { held_at: null } : {}),
        ...(card.status === "snoozed" ? { status: "open" as const, snoozed_until: null } : {}),
      };
    case "agree":
      return card.confirm === "asked" ? { confirm: "agreed" as const } : {};
    case "done":
      return {
        status: "resolved" as const,
        resolved_at: at,
        snoozed_until: null,
        resolution_note: null,
      };
    case "drop":
      return {
        status: "dismissed" as const,
        resolved_at: at,
        snoozed_until: null,
        resolution_note: optString(entry, "note", 2000) ?? said,
      };
    case "date": {
      const raw = optString(entry, "date", 64);
      if (raw === undefined) throw bad("date is required (null takes the date away)");
      const deadline = raw === null ? null : normalizeDeadline(raw);
      if (raw !== null && !deadline) throw bad("date must be YYYY-MM-DD or an ISO datetime");
      return {
        ...(deadline === card.deadline ? {} : { deadline }),
        // A date is a plan to do it, so it also ends "not now".
        ...(deadline && card.held_at ? { held_at: null } : {}),
      };
    }
    case "edit": {
      const title = optString(entry, "title", 300);
      const body = optString(entry, "body");
      const draft = optString(entry, "draft");
      if (title === undefined && body === undefined && draft === undefined)
        throw bad("an edit needs title, body or draft");
      if (title === null) throw bad("title cannot be empty");
      return {
        ...(title !== undefined && title.trim() !== card.title ? { title: title.trim() } : {}),
        ...(body !== undefined && body !== card.body ? { body } : {}),
        ...(draft !== undefined && draft !== card.user_draft
          ? { user_draft: draft, user_draft_base: draft === null ? null : card.draft }
          : {}),
      };
    }
  }
}

export function createChanges(opts: {
  db: DatabaseSync;
  now: () => number;
  emit: EmitFn;
  tx: <T>(fn: () => T) => T;
  requireCard: (id: string) => Card;
  saveCard: (card: Card) => Card;
  addDismissal: (card: Card, reason: DismissReason, note: string | null, at: string) => void;
  dropDismissal: (cardId: string) => void;
}) {
  const { db, now, emit, tx } = opts;
  const insert = db.prepare(
    "INSERT INTO card_changes (card_id, title, what, said, before, after, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );

  const toChange = (row: Record<string, unknown>): CardChange => ({
    id: Number(row.id),
    card_id: row.card_id as string,
    title: row.title as string,
    what: row.what as ChangeKind,
    said: (row.said as string | null) ?? null,
    before: JSON.parse(row.before as string) as Partial<Card>,
    after: JSON.parse(row.after as string) as Partial<Card>,
    created_at: row.created_at as string,
    undone_at: (row.undone_at as string | null) ?? null,
  });

  function save(card: Card, fields: Partial<Card>, at: string): Card {
    const quiet = Object.keys(fields).every((key) => QUIET.has(key));
    return opts.saveCard({ ...card, ...fields, ...(quiet ? {} : { updated_at: at }) });
  }

  function announce(cards: { change: string; card: Card }[]) {
    for (const data of cards) emit("card.updated", data);
    if (cards.length) emit("changes.updated", {});
  }

  /** All of them or none: one bad entry must not leave the user with half of what they asked for. */
  function applyChanges(body: unknown): {
    changes: CardChange[];
    unchanged: string[];
    cards: Card[];
  } {
    const o = asObject(body);
    const said = optString(o, "said", 2000)?.trim() || null;
    if (!Array.isArray(o.changes) || !o.changes.length || o.changes.length > MAX_CHANGES)
      throw bad(`changes must be a list of 1 to ${MAX_CHANGES} changes`);
    const requests = o.changes.map((value): Request => {
      const entry = asObject(value, "change");
      const what = optEnum(entry, "what", CHANGE_KINDS);
      if (!what) throw bad(`what is required (one of ${CHANGE_KINDS.join(", ")})`);
      return { card: reqString(entry, "card", 300), what, entry };
    });
    const out = tx(() => {
      const at = isoNow(now());
      const changes: CardChange[] = [];
      const unchanged: string[] = [];
      const cards: { change: string; card: Card }[] = [];
      for (const request of requests) {
        const card = opts.requireCard(request.card);
        const after: Partial<Card> = fieldsFor(request, card, at, said);
        const keys = Object.keys(after);
        if (!keys.length) {
          unchanged.push(card.id);
          continue;
        }
        const before = pick(card, keys);
        if (request.what === "drop")
          opts.addDismissal(card, "not_relevant", after.resolution_note ?? null, at);
        if (request.what === "reopen" && card.status === "dismissed") opts.dropDismissal(card.id);
        const next = save(card, after, at);
        const row = insert.run(
          card.id,
          next.title,
          request.what,
          said,
          JSON.stringify(before),
          JSON.stringify(after),
          at,
        );
        const id = Number(row.lastInsertRowid);
        changes.push({
          id,
          card_id: card.id,
          title: next.title,
          what: request.what,
          said,
          before,
          after,
          created_at: at,
          undone_at: null,
        });
        cards.push({ change: request.what, card: next });
      }
      return { changes, unchanged, cards };
    });
    announce(out.cards);
    return { ...out, cards: out.cards.map((entry) => entry.card) };
  }

  function undoChange(id: string): { changed: boolean; change: CardChange; card: Card } {
    const out = tx(() => {
      const row = db.prepare("SELECT * FROM card_changes WHERE id = ?").get(Number(id));
      if (!row) throw new HttpError(404, "not_found", `no change with id ${id}`);
      const change = toChange(row);
      const card = opts.requireCard(change.card_id);
      if (change.undone_at) return { changed: false, change, card };
      const moved = Object.entries(change.after).some(
        ([key, value]) => card[key as keyof Card] !== value,
      );
      if (moved) throw conflict(`"${card.title}" has changed since, so there is nothing to undo`);
      const at = isoNow(now());
      if (change.what === "drop") opts.dropDismissal(card.id);
      const next = save(card, change.before, at);
      db.prepare("UPDATE card_changes SET undone_at = ? WHERE id = ?").run(at, change.id);
      return { changed: true, change: { ...change, undone_at: at }, card: next };
    });
    if (out.changed) announce([{ change: "undone", card: out.card }]);
    return out;
  }

  /** Newest first. Default: the last day. */
  function listChanges(q: { since?: string | null; limit?: number }): {
    since: string;
    changes: CardChange[];
  } {
    const from = q.since ? sinceMs(q.since) : now() - DAY_MS;
    if (from === null)
      throw bad("since must be YYYY-MM-DD (start of that local day) or an ISO datetime");
    const since = isoNow(from);
    const rows = db
      .prepare("SELECT * FROM card_changes WHERE created_at >= ? ORDER BY id DESC LIMIT ?")
      .all(since, Math.min(Math.max(q.limit ?? 50, 1), 500));
    return { since, changes: rows.map(toChange) };
  }

  return { applyChanges, undoChange, listChanges };
}
