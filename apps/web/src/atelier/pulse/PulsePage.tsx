import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  PROVIDER_DISPLAY_NAMES,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { makeWindow } from "@t3tools/shared/usageFormat";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";
import { useStore } from "zustand";

import { isElectron } from "~/env";
import { scheduleLabel } from "../../components/settings/scheduledTasksSettings.logic";
import { SidebarInset } from "../../components/ui/sidebar";
import { PROVIDER_PRESENTATION } from "../../components/usage/usageProviders";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { useClientSettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useUsage } from "../../state/usage";
import { useAtomCommand } from "../../state/use-atom-command";
import { useLiveQueueStore } from "../queue/liveQueue";
import { loadLivePulse } from "./api";
import {
  fixturePulseLoader,
  fixturePulseTasks,
  fixturePulseUsage,
  fixtureRunTask,
} from "./fixtures";
import { PulseBoard } from "./PulseBoard";
import { usageForDay, type PulseFilter } from "./pulse.logic";
import type { PulseTasks, PulseUsage, RunTaskNow } from "./types";

/** Scheduled tasks live on the primary (local) environment, the sweep among them. */
function useLiveTasks(): { tasks: PulseTasks; runTask: RunTaskNow; refresh: () => void } {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const environmentId = usePrimaryEnvironmentId();
  const environment = useEnvironment(environmentId);
  const connected =
    environment !== null &&
    environment.connection.phase === "connected" &&
    environment.serverConfig !== null;
  const query = useEnvironmentQuery(
    connected && environmentId !== null
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
    messages,
  );
  const canRun = useAtomValue(serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId));
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, { label: "pulse run now" });

  let tasks: PulseTasks;
  if (environmentId === null || environment === null) {
    tasks = { kind: "unavailable", detail: null };
  } else if (!connected) {
    tasks =
      environment.connection.phase === "connecting" ||
      environment.connection.phase === "reconnecting"
        ? { kind: "loading" }
        : { kind: "unavailable", detail: null };
  } else if (query.data === null) {
    tasks = query.error ? { kind: "unavailable", detail: query.error } : { kind: "loading" };
  } else {
    const timeZone = query.data.timeZone;
    tasks = {
      kind: "ready",
      canRun,
      tasks: query.data.tasks.map((task) => ({
        id: task.id,
        title: task.title,
        enabled: task.enabled,
        schedule: scheduleLabel(task.schedule, timestampFormat, timeZone, task.nextRunAt, messages),
        fixedTime:
          task.schedule.type === "fixed_time"
            ? { timeOfDay: task.schedule.timeOfDay, weekdays: task.schedule.weekdays ?? [] }
            : null,
        nextRunAt: task.nextRunAt,
        lastRunAt: task.lastRunAt,
        lastRunStatus: task.lastRunStatus,
        lastRunError: task.lastRunError,
        runCount: task.runCount,
        // Webhook tasks need a request from their URL.
        runnable: task.schedule.type !== "webhook",
        blockedReason: task.blockedByPolicy ?? null,
      })),
    };
  }

  const runTask: RunTaskNow = async (taskId) => {
    const task = query.data?.tasks.find((candidate) => candidate.id === taskId) ?? null;
    if (environmentId === null || task === null) {
      return { ok: false, error: gt`That task isn't on this server anymore.` };
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return { ok: false, error: gt`This connection can't run scheduled tasks.` };
    }
    const result = await run({ environmentId, input: { id: task.id } });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return { ok: true };
    const cause = squashAtomCommandFailure(result);
    return { ok: false, error: thrownErrorMessage(cause, messages) ?? String(cause) };
  };

  return { tasks, runTask, refresh: query.refresh };
}

/**
 * The last 7 days through today, in the viewer's time zone. The same object all day, so the usage
 * query keeps its key instead of refetching every minute, and a new one once the day turns, so
 * "Spend today" moves to the new day.
 */
export function useUsageWindow(nowMs: number): UsageSummaryInput {
  const latest = makeWindow(7, new Date(nowMs));
  const [held, setHeld] = useState(latest);
  if (latest.untilDay === held.untilDay && latest.timeZone === held.timeZone) return held;
  setHeld(latest);
  return latest;
}

/** Spend and tokens for today and the last 7 days, plus each provider's subscription limits. */
function useLiveUsage(): { usage: PulseUsage; refresh: () => void } {
  const messages = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const usageWindow = useUsageWindow(nowMs);
  const { merged, shown, environments, isPending, refresh } = useUsage(usageWindow);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const totals = shown?.merged ?? merged;
  const answered = environments.some((environment) => environment.summary !== null);

  const limits = collectLimitPools(collectLimitAccounts(presentations), nowMs).map((pool) => ({
    id: String(pool.driver),
    label: PROVIDER_DISPLAY_NAMES[pool.driver] ?? String(pool.driver),
    windows: displayLimitWindows(pool).map((limit) => {
      const soonest = limit.resets.toSorted((a, b) => a.at - b.at)[0]?.member.window;
      return {
        id: limit.id,
        label: limit.label,
        remainingPercent: limit.remainingPercent,
        resets: soonest ? formatResetsIn(soonest, nowMs, messages) : null,
      };
    }),
  }));

  const refreshUsage = () => void refresh();
  if (!answered && shown === null) {
    const usage: PulseUsage = {
      status:
        isPending || environments.some((environment) => environment.isPending)
          ? "loading"
          : "unavailable",
      today: null,
      week: null,
      providers: [],
      limits,
    };
    return { usage, refresh: refreshUsage };
  }
  const today = usageForDay(totals.daily, (shown?.window ?? usageWindow).untilDay);
  const usage: PulseUsage = {
    status: "ready",
    today: today ? { costUsd: today.costUsd, totalTokens: today.totalTokens } : null,
    week: { costUsd: totals.costUsd, totalTokens: totals.totalTokens, sessions: totals.sessions },
    providers: totals.providers
      .filter((entry) => entry.costUsd > 0 || entry.totalTokens > 0)
      .toSorted((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens)
      .map((entry) => ({
        id: entry.provider,
        label: PROVIDER_PRESENTATION[entry.provider]?.label ?? entry.provider,
        costUsd: entry.costUsd,
        totalTokens: entry.totalTokens,
      })),
    limits,
  };
  return { usage, refresh: refreshUsage };
}

interface PulseFilterProps {
  readonly filter: PulseFilter;
  readonly onFilterChange: (filter: PulseFilter) => void;
}

function LivePulse({ filter, onFilterChange }: PulseFilterProps) {
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const queueStore = useLiveQueueStore();
  const connection = useStore(queueStore, (state) => state.connection);
  // A new cards list means the queue's feed delivered an event.
  const cards = useStore(queueStore, (state) => state.cards);
  const { tasks, runTask, refresh: refreshTasks } = useLiveTasks();
  const { usage, refresh: refreshUsage } = useLiveUsage();
  return (
    <PulseBoard
      loadPulse={loadLivePulse}
      queueMarker={cards}
      queueConnection={connection}
      tasks={tasks}
      onRunTask={runTask}
      usage={usage}
      onManageTasks={() => void navigate({ to: "/settings/scheduled-tasks" })}
      onRefresh={() => {
        refreshTasks();
        refreshUsage();
      }}
      filter={filter}
      onFilterChange={onFilterChange}
      timestampFormat={timestampFormat}
    />
  );
}

/** Sample status whose Run now buttons start nothing, for checking the design without services. */
function FixturePulse({ filter, onFilterChange }: PulseFilterProps) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [nowMs] = useState(() => Date.now());
  const [loadPulse] = useState(() => fixturePulseLoader(nowMs));
  const [tasks] = useState<PulseTasks>(() => ({
    kind: "ready",
    canRun: true,
    tasks: fixturePulseTasks(nowMs),
  }));
  return (
    <PulseBoard
      loadPulse={loadPulse}
      queueMarker={null}
      queueConnection="online"
      tasks={tasks}
      onRunTask={fixtureRunTask}
      usage={fixturePulseUsage}
      filter={filter}
      onFilterChange={onFilterChange}
      timestampFormat={timestampFormat}
    />
  );
}

/** Pulse's frame: the inset panel, a bare title-bar strip and the scrolling column. */
export function PulseFrame({
  fixtures = false,
  children,
}: {
  fixtures?: boolean;
  children: ReactNode;
}) {
  return (
    <SidebarInset
      {...workspaceAreaProps("atelier-pulse", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {/* No title bar: the page title is the large one below. The strip keeps the window's drag
            region and room for the native controls. */}
        <WorkspacePageHeader electron={isElectron}>
          {fixtures ? (
            <span className="text-xs text-warning-foreground">
              <T>Sample data. Nothing is sent.</T>
            </span>
          ) : null}
        </WorkspacePageHeader>
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          <div className="mx-auto flex w-full max-w-4xl flex-col px-8 pt-4 pb-16">{children}</div>
        </div>
      </div>
    </SidebarInset>
  );
}

export function PulsePage({
  fixtures = false,
  filter = "all",
  onFilterChange = () => {},
}: {
  fixtures?: boolean;
  filter?: PulseFilter;
  onFilterChange?: (filter: PulseFilter) => void;
}) {
  return (
    <PulseFrame fixtures={fixtures}>
      {fixtures ? (
        <FixturePulse filter={filter} onFilterChange={onFilterChange} />
      ) : (
        <LivePulse filter={filter} onFilterChange={onFilterChange} />
      )}
    </PulseFrame>
  );
}
