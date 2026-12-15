import { T, useGT } from "gt-react";

import type { PulseQueue } from "./model";
import type { PulseView } from "./poller";
import { queueKindEntries } from "./pulse.logic";
import { Figure, FigureRow, PulseSection, PulseState, QueueGap } from "./PulseRow";

function kindLabel(kind: string, gt: ReturnType<typeof useGT>): string {
  switch (kind) {
    case "ask":
      return gt({ context: "decision card kind, plural" })`Asks`;
    case "unsent_draft":
      return gt({ context: "decision card kind, plural" })`Draft replies`;
    case "action":
      return gt({ context: "decision card kind, plural" })`Actions`;
    case "meeting_followup":
      return gt({ context: "decision card kind, plural" })`Meetings`;
    default:
      return kind;
  }
}

export function QueueSection({ pulse }: { pulse: PulseView }) {
  const gt = useGT();
  const result = pulse.result;
  const queue: PulseQueue | null = result?.kind === "ok" ? result.snapshot.queue : null;
  const kinds = queue ? queueKindEntries(queue.by_kind) : [];
  const resolved = queue?.resolved_today ?? null;
  const dismissed = queue?.dismissed_today ?? null;
  const today =
    resolved !== null && dismissed !== null
      ? gt`${{ resolved }} resolved, ${{ dismissed }} dismissed today`
      : resolved !== null
        ? gt`${{ resolved }} resolved today`
        : dismissed !== null
          ? gt`${{ dismissed }} dismissed today`
          : null;
  const meta = [queue?.open != null ? gt`${{ count: queue.open }} open` : null, today]
    .filter(Boolean)
    .join(" · ");
  return (
    <PulseSection title={gt`Queue`} meta={meta}>
      {result === null ? (
        <PulseState title={<T>Checking the queue…</T>} />
      ) : queue === null ? (
        <PulseState
          title={<T>Queue unknown</T>}
          detail={
            result.kind === "unknown" ? (
              <QueueGap reason={result.reason} />
            ) : (
              gt`The queue server didn't report card counts.`
            )
          }
        />
      ) : kinds.length === 0 ? (
        <PulseState
          title={queue.open === 0 ? <T>Nothing open</T> : <T>No breakdown yet</T>}
          detail={
            queue.open === 0
              ? gt`Cards the sweep raises show here by kind.`
              : gt`The queue server didn't say which kinds are open.`
          }
        />
      ) : (
        <FigureRow columns={4} label={gt`Open cards by kind`}>
          {kinds.map((entry) => (
            <Figure
              key={entry.kind}
              role="listitem"
              label={kindLabel(entry.kind, gt)}
              value={entry.count}
            />
          ))}
        </FigureRow>
      )}
    </PulseSection>
  );
}
