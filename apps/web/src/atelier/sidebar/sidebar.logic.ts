// Pure rules behind Atelier's sidebar: which nav item is selected, how Spaces group under Work and
// Personal, the letter tile for a Space without an emoji, and which Space a thread belongs to.

import type { Space, SpaceSection } from "../spaces/model";

export type SidebarNavItem = "home" | "spaces" | "pulse";

/** Home and Pulse match their page; Spaces only its index, since a Space's own row lights up there. */
export function isNavItemSelected(item: SidebarNavItem, pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  switch (item) {
    case "home":
      return path === "/home";
    case "spaces":
      return path === "/spaces";
    case "pulse":
      return path === "/pulse";
  }
}

export interface SpaceSectionGroup<S extends Pick<Space, "section">> {
  readonly section: SpaceSection;
  readonly spaces: ReadonlyArray<S>;
}

/** Work first, then Personal, each in the order given; a Space without a section counts as work. */
export function groupSpacesBySection<S extends Pick<Space, "section">>(
  spaces: ReadonlyArray<S>,
): ReadonlyArray<SpaceSectionGroup<S>> {
  const work: S[] = [];
  const personal: S[] = [];
  for (const space of spaces) (space.section === "personal" ? personal : work).push(space);
  const groups: SpaceSectionGroup<S>[] = [];
  if (work.length > 0) groups.push({ section: "work", spaces: work });
  if (personal.length > 0) groups.push({ section: "personal", spaces: personal });
  return groups;
}

/** The first letter or digit of a name, upper-cased, for a Space that has no emoji. */
export function spaceInitial(name: string): string {
  const match = /[\p{L}\p{N}]/u.exec(name);
  return match ? match[0].toLocaleUpperCase() : "·";
}

/** The Space a thread works in: its lead, else the Space that owns the thread's group. */
export function spaceForThread<S extends Pick<Space, "group_id" | "lead_thread_id">>(
  spaces: ReadonlyArray<S>,
  thread: { readonly id: string; readonly group?: { readonly id: string } | null | undefined },
): S | null {
  const lead = spaces.find((space) => space.lead_thread_id === thread.id);
  if (lead) return lead;
  const groupId = thread.group?.id ?? null;
  if (groupId === null) return null;
  return spaces.find((space) => space.group_id === groupId) ?? null;
}
