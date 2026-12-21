import { create } from "zustand";

/** A card's key or a call's key. Neither means the top of Home. */
export interface HomeRequest {
  readonly card?: string;
  readonly meeting?: string;
}

/** What a clicked reminder asks Home to open. Home clears it once it has. */
export const useHomeRequest = create<{ readonly request: HomeRequest | null }>(() => ({
  request: null,
}));
