import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import { useLiveQueueStore } from "../queue/liveQueue";
import { TurnReader } from "../turns/TurnReader";
import { Reminders } from "./Reminders";
import { TidyChats } from "./TidyChats";
import { useLastSweepCheck } from "./useLastSweepCheck";
import { useSweep } from "./useSweep";

function useSnapshot() {
  const lastChecked = useLastSweepCheck();
  const online = useStore(useLiveQueueStore(), (state) => state.connection === "online");
  const sweep = useSweep({ online, lastChecked });
  return { lastChecked, sweep };
}

const Snapshot = createContext<ReturnType<typeof useSnapshot> | null>(null);

export function LiveSweep({ children }: { children: ReactNode }) {
  const snapshot = useSnapshot();
  return (
    <Snapshot value={snapshot}>
      <TurnReader />
      <Reminders brief={snapshot.sweep.brief} />
      <TidyChats brief={snapshot.sweep.brief} />
      {children}
    </Snapshot>
  );
}

export function useLiveSweep() {
  const snapshot = useContext(Snapshot);
  if (!snapshot) throw new Error("Missing Atelier sweep provider");
  return snapshot;
}
