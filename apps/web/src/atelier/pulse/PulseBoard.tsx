import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { RefreshIcon } from "../../components/ui/refresh-icon";
import { toastManager } from "../../components/ui/toast";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { PageTitle, PillButton, PillTabs } from "../ui";
import type { QueueConnection } from "../queue/store";
import type { PulseLoader } from "./poller";
import {
  pulseTabs,
  sectionsForFilter,
  timeZoneLabel,
  type PulseFilter,
  type PulseSectionId,
} from "./pulse.logic";
import { useNowMs } from "./PulseRow";
import { QueueSection } from "./QueueSection";
import { ServicesSection } from "./ServicesSection";
import { SweepSection } from "./SweepSection";
import { TasksSection } from "./TasksSection";
import type { PulseTaskItem, PulseTasks, PulseUsage, RunTaskNow, RunTaskResult } from "./types";
import { UsageSection } from "./UsageSection";
import { usePulse } from "./usePulse";

export interface PulseBoardProps {
  readonly loadPulse: PulseLoader;
  /** Changes when the queue's live feed delivers an event. */
  readonly queueMarker: unknown;
  readonly queueConnection: QueueConnection;
  readonly tasks: PulseTasks;
  readonly onRunTask: RunTaskNow;
  readonly usage: PulseUsage;
  readonly onManageTasks?: () => void;
  /** Refetches what the page hands in (tasks, usage); `/pulse` itself is refetched here. */
  readonly onRefresh?: () => void;
  /** The chosen tab. Uncontrolled (starting at "all") when left out. */
  readonly filter?: PulseFilter;
  readonly onFilterChange?: (filter: PulseFilter) => void;
  readonly timestampFormat?: TimestampFormat;
}

/** "9:42 PM CST", the user's local time, moving each minute, with its ISO form for `<time>`. */
function useClock(timestampFormat: TimestampFormat): { label: string; iso: string } {
  const resolve = useMessages();
  const locale = useLocale();
  const nowMs = useNowMs();
  const iso = new Date(nowMs).toISOString();
  const time = formatUpcomingTimestamp(iso, timestampFormat, nowMs, undefined, resolve);
  const zone = timeZoneLabel(nowMs, locale);
  return { label: zone ? `${time} ${zone}` : time, iso };
}

function tabLabel(id: PulseFilter, gt: ReturnType<typeof useGT>): string {
  switch (id) {
    case "all":
      return gt({ context: "filter tab, every section" })`All`;
    case "services":
      return gt({ context: "filter tab" })`Services`;
    case "sweep":
      return gt({ context: "filter tab" })`Sweep`;
    case "tasks":
      return gt({ context: "filter tab, scheduled tasks" })`Tasks`;
    case "usage":
      return gt({ context: "filter tab" })`Usage`;
    case "queue":
      return gt({ context: "filter tab" })`Queue`;
  }
}

/**
 * The whole Pulse page body: title, live clock and Refresh, the filter tabs, and each section,
 * fed by `/pulse` (polled here) and the data the page hands in.
 */
export function PulseBoard({
  loadPulse,
  queueMarker,
  queueConnection,
  tasks,
  onRunTask,
  usage,
  onManageTasks,
  onRefresh,
  filter: filterProp,
  onFilterChange,
  timestampFormat = "locale",
}: PulseBoardProps) {
  const gt = useGT();
  const pulse = usePulse(loadPulse, queueMarker);
  const clock = useClock(timestampFormat);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [localFilter, setLocalFilter] = useState<PulseFilter>("all");
  const filter = filterProp ?? localFilter;
  const setFilter = onFilterChange ?? setLocalFilter;

  const runNow = async (task: PulseTaskItem) => {
    if (busy.has(task.id)) return;
    setBusy((current) => new Set(current).add(task.id));
    let result: RunTaskResult;
    try {
      result = await onRunTask(task.id);
    } catch (cause) {
      result = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
    }
    setBusy((current) => {
      const next = new Set(current);
      next.delete(task.id);
      return next;
    });
    if (result.ok) {
      toastManager.add({ type: "success", title: gt`Run started`, description: task.title });
    } else {
      toastManager.add({
        type: "error",
        title: gt`Couldn't run ${{ title: task.title }}`,
        description: result.error,
      });
    }
  };

  const refresh = () => {
    pulse.refresh();
    onRefresh?.();
  };

  const tabs = pulseTabs({
    result: pulse.result,
    connection: queueConnection,
    tasks: tasks.kind === "ready" ? tasks.tasks : null,
    limits: usage.limits,
  }).map((tab) => ({
    ...tab,
    label: (
      <>
        {tabLabel(tab.id, gt)}
        {/* The dot is color alone, so say it; the space keeps the count apart when read. */}
        <span className="sr-only">{tab.dot ? `, ${gt`needs a look`} ` : " "}</span>
      </>
    ),
  }));

  const sections: Record<PulseSectionId, ReactNode> = {
    services: <ServicesSection pulse={pulse} connection={queueConnection} />,
    sweep: (
      <SweepSection
        pulse={pulse}
        tasks={tasks}
        busy={busy}
        onRun={(task) => void runNow(task)}
        timestampFormat={timestampFormat}
      />
    ),
    tasks: (
      <TasksSection
        tasks={tasks}
        busy={busy}
        onRun={(task) => void runNow(task)}
        {...(onManageTasks ? { onManage: onManageTasks } : {})}
        timestampFormat={timestampFormat}
      />
    ),
    usage: <UsageSection usage={usage} />,
    queue: <QueueSection pulse={pulse} />,
  };

  return (
    <div className="flex flex-col">
      <PageTitle
        title={<T>Pulse</T>}
        subtitle={
          <>
            <T>Live across your services, sweeps, tasks and spend</T>
            <span aria-hidden> · </span>
            <time dateTime={clock.iso} className="tabular-nums">
              {clock.label}
            </time>
          </>
        }
        actions={
          <PillButton
            icon={<RefreshIcon refreshing={pulse.loading} />}
            aria-label={gt`Refresh everything`}
            onClick={refresh}
          >
            <T context="verb, refetches every status">Refresh</T>
          </PillButton>
        }
      />
      <div className="mt-7">
        <PillTabs label={gt`Pulse sections`} tabs={tabs} value={filter} onChange={setFilter} />
      </div>
      <div className="mt-10 flex flex-col gap-10">
        {sectionsForFilter(filter).map((id) => (
          <div key={id}>{sections[id]}</div>
        ))}
      </div>
    </div>
  );
}
