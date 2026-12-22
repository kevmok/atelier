// Where the user was on Home today, so coming back from a thread or an app lands there.

import type { TimeLimit } from "./dayList.logic";
import type { View } from "./plan.logic";

export interface HomePlace {
  readonly date: string;
  readonly view: View;
  readonly limit: TimeLimit;
  /** As in HomeView: undefined = nothing chosen, null = closed by hand. */
  readonly openRow: string | null | undefined;
  readonly top: number;
}

let place: HomePlace | null = null;

/** Yesterday's place is no use this morning. */
export function lastPlace(today: string): HomePlace | null {
  return place?.date === today ? place : null;
}

export function savePlace(next: HomePlace | null) {
  place = next;
}

/** Scrolling happens far too often to go through React. */
export function saveScroll(top: number) {
  if (place) place = { ...place, top };
}
