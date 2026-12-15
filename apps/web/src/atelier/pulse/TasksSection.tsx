import type { TimestampFormat } from "@t3tools/contracts/settings";
import { part, plural, T, useGT, useLocale, useMessages } from "gt-react";
import { Settings2Icon } from "lucide-react";

import { weekdayShortLabel } from "../../components/settings/scheduledTasksSettings.logic";
import {
  formatDayAwareTimestamp,
  formatTimeOfDay,
  formatUpcomingTimestamp,
} from "../../timestampFormat";
import { PillButton } from "../ui";
import {
  sweepCadence,
  taskListEntries,
  taskPill,
  taskTone,
  type SweepCadence,
  type SweepGroup,
  type TaskRunStatus,
} from "./pulse.logic";
import {
  ago,
  DetailLine,
  PulseRow,
  PulseRows,
  PulseSection,
  PulseState,
  PulseStatus,
  RunNowButton,
  useNowMs,
} from "./PulseRow";
import type { PulseTaskItem, PulseTasks } from "./types";

type Gt = ReturnType<typeof useGT>;

function taskStatusLabel(task: { readonly lastRunStatus: TaskRunStatus }, gt: Gt): string {
  switch (task.lastRunStatus) {
    case "running":
      return gt({ context: "scheduled task status" })`Running`;
    case "failed":
      return gt({ context: "scheduled task status" })`Failed`;
    case "succeeded":
      return gt({ context: "scheduled task status" })`Succeeded`;
    case "never":
      return gt`Never run`;
  }
}

/** The pill on a task row: "● Failed", "● Running", "● Paused", "● Next 12:00 PM". */
function TaskStatus({
  task,
  next,
}: {
  task: {
    readonly enabled: boolean;
    readonly lastRunStatus: TaskRunStatus;
    readonly nextRunAt: string | null;
    readonly blockedReason?: string | null;
  };
  next: string | null;
}) {
  const gt = useGT();
  const pill = taskPill(task);
  const tone = taskTone(task);
  switch (pill) {
    case "running":
      return <PulseStatus tone="running">{taskStatusLabel(task, gt)}</PulseStatus>;
    case "failed":
      return <PulseStatus tone="down">{taskStatusLabel(task, gt)}</PulseStatus>;
    case "blocked":
      return (
        <PulseStatus tone="idle">
          <T context="scheduled task state">Blocked</T>
        </PulseStatus>
      );
    case "paused":
      return (
        <PulseStatus tone="idle">
          <T context="scheduled task state">Paused</T>
        </PulseStatus>
      );
    case "next":
      return next ? (
        <PulseStatus tone={tone}>{gt`Next ${{ when: next }}`}</PulseStatus>
      ) : (
        <PulseStatus tone={tone}>{taskStatusLabel(task, gt)}</PulseStatus>
      );
    case "done":
    case "never":
      return <PulseStatus tone={tone}>{taskStatusLabel(task, gt)}</PulseStatus>;
  }
}

function TaskRow({
  task,
  canRun,
  busy,
  onRun,
  timestampFormat,
}: {
  task: PulseTaskItem;
  canRun: boolean;
  busy: boolean;
  onRun: () => void;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const nowMs = useNowMs();
  const lastRun = ago(task.lastRunAt, nowMs, resolve);
  const next =
    task.enabled && task.nextRunAt
      ? formatUpcomingTimestamp(task.nextRunAt, timestampFormat, nowMs, undefined, resolve)
      : null;
  const failed = task.lastRunStatus === "failed" && task.lastRunError !== null;

  return (
    <PulseRow
      label={task.title}
      name={task.title}
      // A failure says why before the row is opened.
      detail={
        failed
          ? task.lastRunError
          : [task.schedule, task.blockedReason ?? (lastRun ? gt`ran ${{ when: lastRun }}` : null)]
              .filter(Boolean)
              .join(" · ")
      }
      detailTone={failed ? "error" : "muted"}
      status={<TaskStatus task={task} next={next} />}
      actions={
        task.runnable ? (
          <RunNowButton
            label={gt`Run ${{ title: task.title }} now`}
            disabled={!canRun || task.lastRunStatus === "running" || task.blockedReason !== null}
            busy={busy}
            onClick={onRun}
          />
        ) : null
      }
      more={
        <>
          <DetailLine label={gt`Schedule`}>
            {task.schedule}
            {task.enabled ? null : (
              <>
                {" · "}
                <T context="scheduled task state">Paused</T>
              </>
            )}
          </DetailLine>
          <DetailLine label={gt`Last run`}>
            {task.lastRunAt
              ? `${formatDayAwareTimestamp(task.lastRunAt, timestampFormat, nowMs, undefined, resolve)} · ${taskStatusLabel(task, gt)}`
              : gt`Never run`}
          </DetailLine>
          <DetailLine label={gt`Next run`}>{next ?? gt`Not scheduled`}</DetailLine>
          <DetailLine label={gt`Runs`}>
            <span className="tabular-nums">{task.runCount}</span>
          </DetailLine>
          {task.lastRunError ? (
            <DetailLine label={gt`Error`}>
              <span className="whitespace-pre-wrap text-destructive-foreground">
                {task.lastRunError}
              </span>
            </DetailLine>
          ) : null}
          {task.blockedReason ? (
            <DetailLine label={gt`Blocked`}>{task.blockedReason}</DetailLine>
          ) : null}
        </>
      }
    />
  );
}

/** "hourly, 8:00 AM to 6:00 PM weekdays", in the viewer's time format. */
function cadenceLabel(
  cadence: SweepCadence,
  timestampFormat: TimestampFormat,
  locale: string,
  gt: Gt,
): string {
  const often = cadence.hourly
    ? gt({ context: "how often a task runs" })`hourly`
    : gt`${plural({ count: cadence.times }, { one: "once a day", other: part`${{ count: cadence.times }} times a day` })}`;
  const first = formatTimeOfDay(cadence.first, timestampFormat);
  const last = formatTimeOfDay(cadence.last, timestampFormat);
  const span = cadence.times > 1 ? gt`${{ often }}, ${{ first }} to ${{ last }}` : often;
  const weekdays = cadence.weekdays;
  if (weekdays === null) return span;
  const days =
    weekdays.length === 0
      ? gt({ context: "how often a task runs" })`daily`
      : weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5)
        ? gt({ context: "how often a task runs" })`weekdays`
        : weekdays.map((day) => weekdayShortLabel(day, locale)).join(", ");
  return gt`${{ span }} ${{ days }}`;
}

/** Every "Queue sweep…" task as one row; Run starts the one due next. */
function SweepGroupRow({
  group,
  canRun,
  busy,
  onRun,
  timestampFormat,
}: {
  group: SweepGroup<PulseTaskItem>;
  canRun: boolean;
  busy: boolean;
  onRun: () => void;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const nowMs = useNowMs();
  const cadence = sweepCadence(group.tasks);
  const schedule = cadence
    ? cadenceLabel(cadence, timestampFormat, locale, gt)
    : group.tasks.map((task) => task.schedule).join(", ");
  const next = group.nextRunAt
    ? formatUpcomingTimestamp(group.nextRunAt, timestampFormat, nowMs, undefined, resolve)
    : null;
  const lastRun = group.lastRun;
  const lastRunAgo = ago(lastRun?.lastRunAt ?? null, nowMs, resolve);
  // The most recent failure says why, as a single task's row does.
  const latestFailure = group.failed.toSorted(
    (a, b) => Date.parse(b.lastRunAt ?? "") - Date.parse(a.lastRunAt ?? ""),
  )[0];
  const failureText = latestFailure
    ? [
        latestFailure.lastRunAt
          ? formatDayAwareTimestamp(
              latestFailure.lastRunAt,
              timestampFormat,
              nowMs,
              undefined,
              resolve,
            )
          : latestFailure.title,
        latestFailure.lastRunError ?? taskStatusLabel(latestFailure, gt),
      ].join(" · ")
    : null;
  const title = gt`Queue sweep`;

  return (
    <PulseRow
      label={title}
      name={title}
      detail={
        failureText ??
        [schedule, lastRunAgo ? gt`ran ${{ when: lastRunAgo }}` : null].filter(Boolean).join(" · ")
      }
      detailTone={failureText ? "error" : "muted"}
      status={<TaskStatus task={group} next={next} />}
      actions={
        group.target.runnable ? (
          <RunNowButton
            label={gt`Run ${{ title: group.target.title }} now`}
            disabled={!canRun || group.running || group.target.blockedReason !== null}
            busy={busy}
            onClick={onRun}
          />
        ) : null
      }
      more={
        <>
          <DetailLine label={gt`Schedule`}>
            {schedule}
            {" · "}
            {gt`${plural({ count: group.tasks.length }, { one: "1 task", other: part`${{ count: group.tasks.length }} tasks` })}`}
          </DetailLine>
          <DetailLine label={gt`Last run`}>
            {lastRun?.lastRunAt
              ? `${formatDayAwareTimestamp(lastRun.lastRunAt, timestampFormat, nowMs, undefined, resolve)} · ${taskStatusLabel(lastRun, gt)}`
              : gt`Never run`}
          </DetailLine>
          <DetailLine label={gt`Next run`}>{next ?? gt`Not scheduled`}</DetailLine>
          <DetailLine label={gt`Runs`}>
            <span className="tabular-nums">
              {group.tasks.reduce((sum, task) => sum + task.runCount, 0)}
            </span>
          </DetailLine>
          {group.failed.map((task) => (
            <DetailLine key={task.id} label={gt`Error`}>
              <span className="whitespace-pre-wrap text-destructive-foreground">
                {[
                  task.lastRunAt
                    ? formatDayAwareTimestamp(
                        task.lastRunAt,
                        timestampFormat,
                        nowMs,
                        undefined,
                        resolve,
                      )
                    : task.title,
                  task.lastRunError ?? taskStatusLabel(task, gt),
                ].join(" · ")}
              </span>
            </DetailLine>
          ))}
        </>
      }
    />
  );
}

export function TasksSection({
  tasks,
  busy,
  onRun,
  onManage,
  timestampFormat,
}: {
  tasks: PulseTasks;
  busy: ReadonlySet<string>;
  onRun: (task: PulseTaskItem) => void;
  onManage?: () => void;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const failed =
    tasks.kind === "ready"
      ? tasks.tasks.filter((task) => task.lastRunStatus === "failed").length
      : 0;
  return (
    <PulseSection
      title={gt`Scheduled tasks`}
      meta={
        tasks.kind !== "ready"
          ? null
          : failed > 0
            ? gt`${{ total: tasks.tasks.length }} schedules · ${{ failed }} failed`
            : gt`${{ total: tasks.tasks.length }} schedules`
      }
      actions={
        onManage ? (
          <PillButton icon={<Settings2Icon aria-hidden />} onClick={onManage}>
            <T context="verb, opens scheduled task settings">Manage</T>
          </PillButton>
        ) : null
      }
    >
      {tasks.kind === "loading" ? (
        <PulseState title={<T>Loading scheduled tasks…</T>} />
      ) : tasks.kind === "unavailable" ? (
        <PulseState
          title={<T>Scheduled tasks unavailable</T>}
          detail={tasks.detail ?? gt`The local T3 server isn't connected.`}
        />
      ) : tasks.tasks.length === 0 ? (
        <PulseState
          title={<T>No scheduled tasks</T>}
          {...(onManage ? { detail: gt`Add one with Manage.` } : {})}
        />
      ) : (
        <PulseRows>
          {taskListEntries(tasks.tasks).map((entry) =>
            entry.kind === "sweeps" ? (
              <SweepGroupRow
                key="sweeps"
                group={entry.group}
                canRun={tasks.canRun}
                busy={busy.has(entry.group.target.id)}
                onRun={() => onRun(entry.group.target)}
                timestampFormat={timestampFormat}
              />
            ) : (
              <TaskRow
                key={entry.task.id}
                task={entry.task}
                canRun={tasks.canRun}
                busy={busy.has(entry.task.id)}
                onRun={() => onRun(entry.task)}
                timestampFormat={timestampFormat}
              />
            ),
          )}
        </PulseRows>
      )}
    </PulseSection>
  );
}
