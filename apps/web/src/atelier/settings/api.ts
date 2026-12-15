// Atelier-wide settings kept in the queue server (`GET /settings`, `PATCH /settings`), so they
// survive a cleared browser store. Contract from the 2026-12-10 visual pass; the frame owner adds
// the server side.

import { request } from "../queue/api";

export interface AtelierSettings {
  /** The user's always-on assistant thread ("Desk"): Home's Ask box and the sidebar button open it. */
  readonly desk_thread_id: string | null;
}

export type AtelierSettingsPatch = Partial<AtelierSettings>;

export function parseSettings(raw: unknown): AtelierSettings {
  const settings = (raw as { settings?: Record<string, unknown> } | null)?.settings ?? {};
  const desk = settings.desk_thread_id;
  return { desk_thread_id: typeof desk === "string" && desk.length > 0 ? desk : null };
}

export async function fetchSettings(): Promise<AtelierSettings> {
  return parseSettings(await request("/settings"));
}

export async function patchSettings(patch: AtelierSettingsPatch): Promise<AtelierSettings> {
  return parseSettings(await request("/settings", { method: "PATCH", body: patch }));
}
