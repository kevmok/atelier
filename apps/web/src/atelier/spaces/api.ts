import { QueueRequestError, request } from "../queue/api";
import { parseSpace, readSpaceList, type Space, type SpaceDraft, type SpacePatch } from "./model";

/** The Space reads and writes. Fixtures implement it in memory; the live one is `spacesApi`. */
export interface SpacesTransport {
  readonly list: () => Promise<ReadonlyArray<Space>>;
  readonly create: (draft: SpaceDraft) => Promise<Space>;
  readonly patch: (id: string, patch: SpacePatch) => Promise<Space>;
  readonly remove: (id: string) => Promise<void>;
}

function unreadable(what: string): QueueRequestError {
  return new QueueRequestError({
    reachable: true,
    status: null,
    detail: `The queue sent back an unreadable ${what}.`,
  });
}

function readSpace(body: unknown): Space {
  const space = parseSpace((body as { space?: unknown } | null)?.space);
  if (space === null) throw unreadable("Space");
  return space;
}

const spacePath = (id: string) => `/spaces/${encodeURIComponent(id)}`;

export const spacesApi: SpacesTransport = {
  list: async () => {
    const spaces = readSpaceList(await request("/spaces"));
    if (spaces === null) throw unreadable("list of Spaces");
    return spaces;
  },
  create: async (draft) => readSpace(await request("/spaces", { method: "POST", body: draft })),
  patch: async (id, patch) =>
    readSpace(await request(spacePath(id), { method: "PATCH", body: patch })),
  remove: async (id) => {
    await request(spacePath(id), { method: "DELETE", body: {} });
  },
};
