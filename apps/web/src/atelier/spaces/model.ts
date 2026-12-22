/** Sidebar grouping, like Glasshouse's Work and Personal headers. */
export type SpaceSection = "work" | "personal";

// A Space as the queue server returns it (services/queue/src/store.ts `Space`). Like cards, it
// comes from another process, so it is checked field by field instead of trusted.

/**
 * `ongoing` keeps coming and is never finished; `suggested` waits for the user's yes; `dropped` is
 * what they said no to, kept so no agent suggests it again.
 */
export type ProjectStatus = "active" | "ongoing" | "paused" | "done" | "suggested" | "dropped";
const STATUSES: ReadonlyArray<ProjectStatus> = [
  "active",
  "ongoing",
  "paused",
  "done",
  "suggested",
  "dropped",
];

export interface ProjectLink {
  readonly url: string;
  readonly label: string | null;
}

/** What a project knows beyond its chats. Agents keep it fresh around what the user wrote. */
export interface ProjectDetails {
  readonly status: ProjectStatus;
  readonly role: "lead" | "helping" | null;
  /** Who leads it when the user doesn't. */
  readonly led_by: string | null;
  readonly goal: string | null;
  readonly next_step: string | null;
  /** Who has the next step; null = the user. */
  readonly next_who: string | null;
  /** YYYY-MM-DD. */
  readonly due: string | null;
  readonly due_what: string | null;
}

export interface Space extends ProjectDetails {
  readonly id: string;
  readonly name: string;
  /** One emoji shown before the name in the sidebar, cards and the overview title. */
  readonly emoji: string | null;
  /** Sidebar group; null sorts with "work". */
  readonly section: SpaceSection | null;
  /** The T3 thread group (`ThreadGroup.id`) whose threads are the Space's members. */
  readonly group_id: string | null;
  readonly lead_thread_id: string | null;
  /** Absolute host folders that belong to the Space. */
  readonly folders: ReadonlyArray<string>;
  /** 0..1; feeds card ranking and the sidebar order. */
  readonly importance: number;
  readonly catchup: string | null;
  readonly catchup_at: string | null;
  readonly links: ReadonlyArray<ProjectLink>;
  /** When an agent last looked at the project's sources. */
  readonly checked_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  /** Open cards with this `space_id`. Only `GET /spaces` sends it, and older servers never do. */
  readonly open_cards: number | null;
}

/** The fields `POST /spaces` takes. */
export interface SpaceDraft {
  readonly name: string;
  readonly emoji?: string | null;
  readonly section?: SpaceSection | null;
  readonly group_id: string;
  readonly lead_thread_id: string | null;
  readonly folders: ReadonlyArray<string>;
  readonly importance: number;
}

/**
 * The fields `PATCH /spaces/:id` takes; absent fields stay as they are. A field set here is the
 * user's from then on, and null hands it back to the agents.
 */
export interface SpacePatch extends Partial<ProjectDetails> {
  readonly name?: string;
  readonly emoji?: string | null;
  readonly section?: SpaceSection | null;
  readonly group_id?: string | null;
  readonly lead_thread_id?: string | null;
  readonly folders?: ReadonlyArray<string>;
  readonly importance?: number;
  readonly add_links?: ReadonlyArray<ProjectLink>;
  readonly remove_links?: ReadonlyArray<ProjectLink>;
  /** The current next step is done: it clears with its date, and agents look for the next one. */
  readonly finished?: string;
}

/** One line of what changed on a project. */
export interface ProjectLogEntry {
  readonly id: number;
  readonly at: string;
  readonly by: "user" | "agent";
  readonly what: "next" | "done" | "date" | "goal" | "status" | "link" | "note";
  readonly text: string;
  readonly url: string | null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function httpsOrNull(value: unknown): string | null {
  return typeof value === "string" && /^https:\/\//.test(value) ? value : null;
}

function readDetails(r: Record<string, unknown>): ProjectDetails {
  const due = stringOrNull(r.due);
  return {
    // A server from before projects sends no status, and its Spaces are all in use.
    status: STATUSES.find((status) => status === r.status) ?? "active",
    role: r.role === "lead" || r.role === "helping" ? r.role : null,
    led_by: stringOrNull(r.led_by),
    goal: stringOrNull(r.goal),
    next_step: stringOrNull(r.next_step),
    next_who: stringOrNull(r.next_who),
    due: due !== null && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null,
    due_what: stringOrNull(r.due_what),
  };
}

function readLinks(value: unknown): ReadonlyArray<ProjectLink> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw: { url?: unknown; label?: unknown } | null) => {
    const url = httpsOrNull(raw?.url);
    return url === null ? [] : [{ url, label: stringOrNull(raw?.label) }];
  });
}

const LOG_KINDS: ReadonlyArray<ProjectLogEntry["what"]> = [
  "next",
  "done",
  "date",
  "goal",
  "status",
  "link",
  "note",
];

/** The `log` of a `GET /spaces/:id` body, newest first, skipping what can't be read. */
export function readProjectLog(body: unknown): ReadonlyArray<ProjectLogEntry> {
  const log = (body as { space?: { log?: unknown } } | null)?.space?.log;
  if (!Array.isArray(log)) return [];
  return log.flatMap((raw: Record<string, unknown> | null) => {
    const what = LOG_KINDS.find((kind) => kind === raw?.what);
    if (raw === null || what === undefined) return [];
    if (typeof raw.id !== "number" || typeof raw.text !== "string") return [];
    return [
      {
        id: raw.id,
        at: typeof raw.at === "string" ? raw.at : "",
        by: raw.by === "user" ? ("user" as const) : ("agent" as const),
        what,
        text: raw.text,
        url: httpsOrNull(raw.url),
      },
    ];
  });
}

/** A Space from the wire, or null when it lacks an id or a name. */
export function parseSpace(raw: unknown): Space | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length === 0) return null;
  if (typeof r.name !== "string" || r.name.trim().length === 0) return null;
  const importance =
    typeof r.importance === "number" && Number.isFinite(r.importance)
      ? Math.min(1, Math.max(0, r.importance))
      : 0.5;
  return {
    ...readDetails(r),
    id: r.id,
    name: r.name,
    emoji: stringOrNull(r.emoji),
    section: r.section === "work" || r.section === "personal" ? r.section : null,
    group_id: stringOrNull(r.group_id),
    lead_thread_id: stringOrNull(r.lead_thread_id),
    folders: Array.isArray(r.folders)
      ? r.folders.filter((folder): folder is string => typeof folder === "string" && folder !== "")
      : [],
    importance,
    catchup: stringOrNull(r.catchup),
    catchup_at: stringOrNull(r.catchup_at),
    links: readLinks(r.links),
    checked_at: stringOrNull(r.checked_at),
    created_at: typeof r.created_at === "string" ? r.created_at : "",
    updated_at: typeof r.updated_at === "string" ? r.updated_at : "",
    open_cards:
      typeof r.open_cards === "number" && Number.isFinite(r.open_cards)
        ? Math.max(0, Math.floor(r.open_cards))
        : null,
  };
}

/** The Spaces in a `GET /spaces` body, skipping any the client cannot read; null if no list. */
export function readSpaceList(body: unknown): ReadonlyArray<Space> | null {
  const spaces = (body as { spaces?: unknown } | null)?.spaces;
  if (!Array.isArray(spaces)) return null;
  return spaces.flatMap((raw) => {
    const space = parseSpace(raw);
    return space === null ? [] : [space];
  });
}

/** Most important first, then by name: the server's own `GET /spaces` order. */
export function sortSpaces(spaces: ReadonlyArray<Space>): ReadonlyArray<Space> {
  return spaces.toSorted(
    (left, right) => right.importance - left.importance || left.name.localeCompare(right.name),
  );
}

/**
 * One Space's new state in a list. A write answer has no `open_cards`, so the count the list
 * already had is kept until the next `GET /spaces`.
 */
export function applySpace(spaces: ReadonlyArray<Space>, space: Space): ReadonlyArray<Space> {
  const previous = spaces.find((existing) => existing.id === space.id);
  const next =
    space.open_cards === null && previous !== undefined
      ? { ...space, open_cards: previous.open_cards }
      : space;
  return sortSpaces([...spaces.filter((existing) => existing.id !== space.id), next]);
}
