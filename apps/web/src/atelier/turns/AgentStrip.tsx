import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { useAcknowledgeThreadWoke } from "../../hooks/useThreadActions";
import { buildThreadRouteParams } from "../../threadRoutes";
import { AgeLabel } from "../NeedsYouCard";
import { useTurnRows } from "../state";
import { PillButton } from "../ui";
import { TurnMark } from "./TurnMark";
import type { TurnRow } from "./turns.logic";

const SHOWN_ROWS = 4;

export function AgentStripView({
  working,
  finished,
  onOpen,
  onSeen,
}: {
  working: ReadonlyArray<TurnRow>;
  finished: ReadonlyArray<TurnRow>;
  onOpen: (row: TurnRow) => void;
  onSeen: (row: TurnRow) => void;
}) {
  const gt = useGT();
  const rows = [
    ...working.slice(0, SHOWN_ROWS).map((row) => ({ row, turn: "working" as const })),
    ...finished.slice(0, SHOWN_ROWS).map((row) => ({ row, turn: "finished" as const })),
  ];
  if (rows.length === 0) return null;
  return (
    <ul aria-label={gt`Agents`} className="flex min-w-0 flex-col border-b border-border pb-2">
      {rows.map(({ row, turn }) => (
        <li key={row.key} className="flex min-h-9 list-none items-center gap-3">
          <button
            type="button"
            onClick={() => onOpen(row)}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-1.5 py-1.5 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
          >
            <span className="flex size-4 shrink-0 items-center justify-center">
              <TurnMark turn={turn} />
            </span>
            <span className="min-w-0 flex-1 truncate text-body text-foreground">
              {row.thread.title}
            </span>
            <span className="flex shrink-0 items-center gap-x-1.5 text-sm text-muted-foreground">
              {turn === "working"
                ? gt({ context: "an agent's state" })`Working`
                : gt({ context: "an agent's state" })`Finished`}
              <AgeLabel since={row.since} separated />
            </span>
          </button>
          {turn === "finished" ? (
            <PillButton
              aria-label={gt`Got it, clear ${{ title: row.thread.title }}`}
              onClick={() => onSeen(row)}
            >
              <T>Got it</T>
            </PillButton>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function LiveAgentStrip() {
  const navigate = useNavigate();
  const markSeen = useAcknowledgeThreadWoke();
  const { working, finished } = useTurnRows();
  return (
    <AgentStripView
      working={working}
      finished={finished}
      onOpen={(row) =>
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(row.ref) })
      }
      onSeen={(row) => markSeen(row.ref, row.since)}
    />
  );
}
