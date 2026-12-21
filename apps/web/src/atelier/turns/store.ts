import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { storageKeyFor } from "../profile";
import type { TurnRecord, TurnRecords } from "./turns.logic";

/** Old threads fall off the end, so the store stays small. */
const KEPT_RECORDS = 200;

/** One record per thread, kept across reloads so each finished run is read once. */
export const useTurnRecords = create<{ readonly records: TurnRecords }>()(
  persist((): { readonly records: TurnRecords } => ({ records: {} }), {
    name: storageKeyFor("atelier:turn-records"),
    version: 1,
    storage: createJSONStorage(() => localStorage),
  }),
);

export function recordTurn(key: string, record: TurnRecord): void {
  useTurnRecords.setState(({ records }) => ({
    records: Object.fromEntries(
      Object.entries({ ...records, [key]: record })
        .toSorted(([, left], [, right]) => right.at.localeCompare(left.at))
        .slice(0, KEPT_RECORDS),
    ),
  }));
}
