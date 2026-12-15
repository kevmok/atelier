/** Sidebar grouping, like Glasshouse's Work and Personal headers. */
export type SpaceSection = "work" | "personal";

// A Space as the queue server returns it (services/queue/src/store.ts `Space`). Like cards, it
// comes from another process, so it is checked field by field instead of trusted.

export interface Space {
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

/** The fields `PATCH /spaces/:id` takes; absent fields stay as they are. */
export interface SpacePatch {
  readonly name?: string;
  readonly emoji?: string | null;
  readonly section?: SpaceSection | null;
  readonly group_id?: string | null;
  readonly lead_thread_id?: string | null;
  readonly folders?: ReadonlyArray<string>;
  readonly importance?: number;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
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
