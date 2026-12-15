import type { FixedTime, TaskRunStatus } from "./pulse.logic";

// What the board shows. The live page maps T3's atoms into these; fixtures and tests build them.

export interface PulseTaskItem {
  readonly id: string;
  readonly title: string;
  readonly enabled: boolean;
  /** "Every day at 9:00 AM", "On webhook": already in words. */
  readonly schedule: string;
  /** The schedule's wall time and weekdays when it runs at a fixed time, else null. */
  readonly fixedTime: FixedTime | null;
  readonly nextRunAt: string | null;
  readonly lastRunAt: string | null;
  readonly lastRunStatus: TaskRunStatus;
  readonly lastRunError: string | null;
  readonly runCount: number;
  /** False for webhook tasks, which run only on a request to their URL. */
  readonly runnable: boolean;
  /** Why the task cannot run at all, such as a managed policy. */
  readonly blockedReason: string | null;
}

export type PulseTasks =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable"; readonly detail: string | null }
  | {
      readonly kind: "ready";
      readonly tasks: ReadonlyArray<PulseTaskItem>;
      /** This connection may run tasks. */
      readonly canRun: boolean;
    };

export type RunTaskResult = { readonly ok: true } | { readonly ok: false; readonly error: string };
export type RunTaskNow = (taskId: string) => Promise<RunTaskResult>;

export interface PulseLimitWindow {
  readonly id: string;
  readonly label: string;
  readonly remainingPercent: number;
  /** "resets in 2h", already in words. */
  readonly resets: string | null;
}

export interface PulseUsage {
  readonly status: "loading" | "ready" | "unavailable";
  readonly today: { readonly costUsd: number; readonly totalTokens: number } | null;
  readonly week: {
    readonly costUsd: number;
    readonly totalTokens: number;
    readonly sessions: number;
  } | null;
  readonly providers: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly costUsd: number;
    readonly totalTokens: number;
  }>;
  readonly limits: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly windows: ReadonlyArray<PulseLimitWindow>;
  }>;
}
