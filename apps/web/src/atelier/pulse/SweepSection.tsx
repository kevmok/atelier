import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT, useLocale, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { StatusDot } from "../ui";
import { formatDayAwareTimestamp, formatUpcomingTimestamp } from "../../timestampFormat";
import type { PulseSweep, SweepCountKey, SweepCounts, SweepRun } from "./model";
import type { PulseView } from "./poller";
import {
  findSweepTask,
  formatDuration,
  isSweepTask,
  sweepCountEntries,
  sweepDurationMs,
  sweepRunAt,
  sweepRunOutcome,
  sweepTone,
} from "./pulse.logic";
import {
  ago,
  DetailLine,
  PulseFold,
  PulseRow,
  PulseRows,
  PulseSection,
  PulseState,
  PulseStatus,
  RunNowButton,
  showFullTextWhenCut,
  statusTone,
  QueueGap,
  useNowMs,
} from "./PulseRow";
import type { PulseTaskItem, PulseTasks } from "./types";

function countLabel(key: SweepCountKey, count: number, gt: ReturnType<typeof useGT>): string {
  switch (key) {
    case "created":
      return gt`${{ count }} created`;
    case "updated":
      return gt`${{ count }} updated`;
    case "resolved":
      return gt`${{ count }} resolved`;
    case "suppressed":
      return gt`${{ count }} suppressed`;
    case "rejected":
      return gt`${{ count }} rejected`;
    case "skipped_like_dismissed":
      return gt`${{ count }} like dismissed`;
  }
}

function countsText(counts: SweepCounts, gt: ReturnType<typeof useGT>): string | null {
  const entries = sweepCountEntries(counts);
  if (entries.length === 0) return null;
  return entries.map((entry) => countLabel(entry.key, entry.count, gt)).join(" · ");
}

/** "3 created · 2 updated", "no changes", or "failed". */
function outcomeText(run: SweepRun, gt: ReturnType<typeof useGT>): string | null {
  const outcome = sweepRunOutcome(run);
  switch (outcome.kind) {
    case "failed":
      return gt({ context: "sweep run outcome" })`failed`;
    case "counts":
      return countsText(run.counts, gt);
    case "no_changes":
      return gt`no changes`;
    case "unknown":
      return null;
  }
}

function sweepStatusLabel(run: SweepRun, gt: ReturnType<typeof useGT>): string {
  switch (run.status) {
    case "ok":
      return gt({ context: "sweep run status" })`OK`;
    case "error":
      return gt({ context: "sweep run status" })`Failed`;
    case "skipped":
      return gt({ context: "sweep run status" })`Skipped`;
    case null:
      return gt({ context: "status" })`Unknown`;
  }
}

function SweepRunDetail({
  run,
  timestampFormat,
}: {
  run: SweepRun;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const nowMs = useNowMs();
  const duration = formatDuration(sweepDurationMs(run), locale);
  // A failed run keeps any counts it reported, but never says "no changes".
  const counts =
    countsText(run.counts, gt) ??
    (sweepRunOutcome(run).kind === "no_changes" ? gt`no changes` : null);
  return (
    <>
      {run.note ? <DetailLine label={gt`Note`}>{run.note}</DetailLine> : null}
      {run.started_at ? (
        <DetailLine label={gt`Started`}>
          {formatDayAwareTimestamp(run.started_at, timestampFormat, nowMs, undefined, resolve)}
        </DetailLine>
      ) : null}
      {duration ? <DetailLine label={gt`Took`}>{duration}</DetailLine> : null}
      {counts ? <DetailLine label={gt`Counts`}>{counts}</DetailLine> : null}
      {run.thread_id ? (
        <DetailLine label={gt`Thread`}>
          <span className="font-mono">{run.thread_id}</span>
        </DetailLine>
      ) : null}
    </>
  );
}

/** One past run in the "N recent" fold: status, when, and what it did or why it failed. */
function RecentRun({ run }: { run: SweepRun }) {
  const gt = useGT();
  const resolve = useMessages();
  const nowMs = useNowMs();
  const failed = run.status === "error";
  const text = failed
    ? (run.note ?? outcomeText(run, gt))
    : [outcomeText(run, gt), run.note].filter(Boolean).join(" · ");
  return (
    <li className="flex min-w-0 items-center gap-3">
      <StatusDot tone={statusTone(sweepTone(run.status))} className="size-1.5" />
      <span className="sr-only">{sweepStatusLabel(run, gt)}</span>
      <span className="w-20 shrink-0 font-mono text-foreground/85 tabular-nums">
        {ago(sweepRunAt(run), nowMs, resolve) ?? "–"}
      </span>
      <span
        onPointerEnter={showFullTextWhenCut}
        className={
          failed
            ? "min-w-0 flex-1 truncate font-mono text-destructive-foreground"
            : "min-w-0 flex-1 truncate font-mono text-muted-foreground tabular-nums"
        }
      >
        {text || sweepStatusLabel(run, gt)}
      </span>
    </li>
  );
}

export function SweepSection({
  pulse,
  tasks,
  busy,
  onRun,
  timestampFormat,
}: {
  pulse: PulseView;
  tasks: PulseTasks;
  busy: ReadonlySet<string>;
  onRun: (task: PulseTaskItem) => void;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const nowMs = useNowMs();
  const result = pulse.result;
  const sweep: PulseSweep | null = result?.kind === "ok" ? result.snapshot.sweep : null;
  // The header runs and times the "Queue sweep…" task due next, not the first one listed.
  const sweepTask = tasks.kind === "ready" ? findSweepTask(tasks.tasks) : null;
  const canRun = tasks.kind === "ready" && tasks.canRun;
  const sweepRunning =
    tasks.kind === "ready" &&
    tasks.tasks.some((task) => isSweepTask(task) && task.lastRunStatus === "running");
  const lastRun = sweep?.last_run ?? null;
  const recent = sweep?.recent.filter((run) => run.id !== lastRun?.id) ?? [];

  const meta =
    tasks.kind !== "ready" ? null : sweepTask === null ? (
      <T>Not scheduled yet</T>
    ) : sweepTask.enabled && sweepTask.nextRunAt ? (
      gt`Next ${{ when: formatUpcomingTimestamp(sweepTask.nextRunAt, timestampFormat, nowMs, undefined, resolve) }}`
    ) : !sweepTask.enabled ? (
      <T context="scheduled task state">Paused</T>
    ) : null;

  const actions =
    sweepTask === null ? null : (
      <RunNowButton
        label={gt`Run the queue sweep now`}
        disabled={!canRun || !sweepTask.runnable || sweepRunning}
        busy={busy.has(sweepTask.id)}
        onClick={() => onRun(sweepTask)}
      />
    );

  let body: ReactNode;
  if (result === null) {
    body = <PulseState title={<T>Checking the last sweep…</T>} />;
  } else if (sweep === null) {
    body = (
      <PulseState
        title={<T>Sweep history unknown</T>}
        detail={
          result.kind === "unknown" ? (
            <QueueGap reason={result.reason} />
          ) : (
            gt`The queue server didn't report sweep runs.`
          )
        }
      />
    );
  } else if (lastRun === null) {
    body = <PulseState title={<T>No sweeps yet</T>} detail={gt`The first run will show here.`} />;
  } else {
    const when = ago(sweepRunAt(lastRun), nowMs, resolve);
    const failed = lastRun.status === "error";
    body = (
      <>
        <PulseRows>
          <PulseRow
            label={gt`Last sweep`}
            name={<T>Last run</T>}
            detail={[
              when,
              // "Failed" is in the pill, so a failed run shows its error instead of "no changes".
              failed ? (lastRun.note ?? outcomeText(lastRun, gt)) : outcomeText(lastRun, gt),
            ]
              .filter(Boolean)
              .join(" · ")}
            detailTone={failed ? "error" : "muted"}
            status={
              <PulseStatus tone={sweepTone(lastRun.status)}>
                {sweepStatusLabel(lastRun, gt)}
              </PulseStatus>
            }
            more={<SweepRunDetail run={lastRun} timestampFormat={timestampFormat} />}
          />
        </PulseRows>
        {recent.length > 0 ? (
          <PulseFold label={gt`Recent sweeps`} title={gt`${{ count: recent.length }} recent`}>
            <ul className="flex flex-col gap-2">
              {recent.map((run) => (
                <RecentRun key={run.id} run={run} />
              ))}
            </ul>
          </PulseFold>
        ) : null}
      </>
    );
  }

  return (
    <PulseSection title={gt`Sweep`} meta={meta} actions={actions}>
      {body}
    </PulseSection>
  );
}
