// The pure half of Desk: which thread is Desk and what state it is in, and where a new Desk
// starts. desk.ts wires these to the queue's settings and T3's thread shells.

import { workspaceProject, type WorkProject } from "../work/work.logic";
import type { DeskStatus } from "./desk";

/** What the queue's `GET /settings` gave: nothing yet, no answer, or the stored Desk id. */
export type DeskSettingsRead =
  | { readonly kind: "loading" }
  | { readonly kind: "offline" }
  | { readonly kind: "loaded"; readonly deskThreadId: string | null };

interface DeskShell {
  readonly id: string;
  readonly archivedAt: string | null;
  readonly deletedAt: string | null;
}

/** The stored Desk thread among the shells, or null when there is no such live thread. */
export function findDeskShell<Shell extends DeskShell>(
  shells: ReadonlyArray<Shell>,
  deskThreadId: string | null,
): Shell | null {
  if (deskThreadId === null) return null;
  return (
    shells.find(
      (shell) => shell.id === deskThreadId && shell.archivedAt === null && shell.deletedAt === null,
    ) ?? null
  );
}

/**
 * Desk's state. "offline" when the queue can't be reached (or has no settings route yet),
 * "missing" when no id is stored or its thread is gone or archived, "ready" when it exists.
 * Until the thread shells have loaded, a stored id that isn't found yet reads as "loading".
 */
export function resolveDeskStatus(input: {
  readonly settings: DeskSettingsRead;
  readonly shells: ReadonlyArray<DeskShell>;
  readonly shellsLoaded: boolean;
  /** A Desk this window just started, whose shell may not have arrived yet. */
  readonly startedThreadId?: string | null;
}): DeskStatus {
  const { settings } = input;
  if (settings.kind === "loading") return "loading";
  if (settings.kind === "offline") return "offline";
  if (settings.deskThreadId === null) return "missing";
  if (findDeskShell(input.shells, settings.deskThreadId) !== null) return "ready";
  const known = input.shells.some((shell) => shell.id === settings.deskThreadId);
  if (!known && settings.deskThreadId === input.startedThreadId) return "loading";
  return known || input.shellsLoaded ? "missing" : "loading";
}

/** A missing or ambiguous workspace must never start a thread in another project. */
export function pickDeskProject(
  projects: ReadonlyArray<WorkProject>,
  workspace?: string,
): WorkProject | null {
  return workspaceProject(projects, workspace);
}
