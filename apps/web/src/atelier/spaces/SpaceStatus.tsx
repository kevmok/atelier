import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import type { SpaceActivity } from "./spaces.logic";

/** Attention, running or idle as a dot: orange, pulsing blue, or a quiet gray. */
export function SpaceActivityDot({
  activity,
  id,
  className,
}: {
  activity: SpaceActivity;
  /** For `aria-describedby` on a control whose own label hides the dot. */
  id?: string;
  className?: string;
}) {
  const gt = useGT();
  const label =
    activity === "attention"
      ? gt({ context: "a project's state" })`Needs you`
      : activity === "running"
        ? gt({ context: "a project's state" })`Running`
        : gt({ context: "a project's state" })`Idle`;
  return (
    <span
      id={id}
      role="img"
      aria-label={label}
      data-activity={activity}
      className={cn("inline-flex size-3.5 shrink-0 items-center justify-center", className)}
    >
      <span
        className={cn(
          "size-2 rounded-full",
          activity === "attention" && "bg-attention",
          activity === "running" && "bg-running motion-safe:animate-status-pulse",
          activity === "idle" && "bg-idle",
        )}
      />
    </span>
  );
}

/** A thread's list status in a word: orange when it needs the user, blue while it works. */
export function ThreadStatusText({ status }: { status: ThreadListStatus }) {
  const gt = useGT();
  switch (status) {
    case "approval":
      return (
        <span className="text-warning-foreground">{gt({
          context: "thread status",
        })`Approval`}</span>
      );
    case "input":
      return (
        <span className="text-warning-foreground">{gt({
          context: "thread status",
        })`Question`}</span>
      );
    case "request":
      return (
        <span className="text-warning-foreground">{gt({
          context: "thread status",
        })`Guest request`}</span>
      );
    case "failed":
      return (
        <span className="text-destructive-foreground">{gt({
          context: "thread status",
        })`Failed`}</span>
      );
    case "limited":
      return (
        <span className="text-warning-foreground">{gt({
          context: "thread status",
        })`Limit reached`}</span>
      );
    case "working":
    case "preparing":
      return (
        <span className="text-info-foreground">{gt({ context: "thread status" })`Working`}</span>
      );
    case "waiting":
      return <span>{gt({ context: "thread status" })`Waiting`}</span>;
    case "connecting":
    case "reconnecting":
    case "offline":
      return <span>{gt({ context: "thread status" })`Offline`}</span>;
    case "ready":
      return <span>{gt({ context: "thread status" })`Idle`}</span>;
  }
}
