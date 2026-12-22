import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { storageKeyFor } from "../profile";
import { useDuration } from "./DayRow";
import type { NextStep } from "./doNext.logic";

const LaterSchema = Schema.Struct({ date: Schema.String, ids: Schema.Array(Schema.String) });
const laterKey = storageKeyFor("atelier:do-next-later");

/** Items put off until tomorrow, on this device. */
export function useLater(sample: boolean, today: string) {
  const [stored, save] = useLocalStorage(
    sample ? laterKey + ":sample" : laterKey,
    { date: "", ids: [] },
    LaterSchema,
  );
  const change = (update: (ids: readonly string[]) => readonly string[]) =>
    save((prev) => ({ date: today, ids: update(prev.date === today ? prev.ids : []) }));
  return {
    ids: stored.date === today ? stored.ids : [],
    add: (id: string) => change((ids) => [...ids.filter((other) => other !== id), id]),
    remove: (id: string) => change((ids) => ids.filter((other) => other !== id)),
  };
}

/** The first item and up to two more; the rest wait their turn. */
export const SHOWN_STEPS = 3;

interface DoNextProps {
  readonly steps: readonly NextStep[];
  readonly onOpen: (step: NextStep) => void;
  readonly later: Pick<ReturnType<typeof useLater>, "add" | "remove">;
}

/** Puts an item off until tomorrow, with Undo. */
function usePutOff(later: DoNextProps["later"]) {
  const gt = useGT();
  return (step: NextStep, title: string) => {
    later.add(step.id);
    const toastId = toastManager.add({
      type: "success",
      title,
      description: step.say,
      timeout: 8000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          later.remove(step.id);
        },
      },
    });
  };
}

const wholeMinutes = (step: NextStep) =>
  step.minutes === undefined ? null : Math.max(1, Math.round(step.minutes));

/** Under a piece of real work: the short things together, so they take one sitting and not a day. */
export function QuickOnes({ steps, onOpen, later }: DoNextProps) {
  const gt = useGT();
  const duration = useDuration();
  const putOff = usePutOff(later);
  if (steps.length === 0) return null;
  const total = steps.reduce((sum, step) => sum + (wholeMinutes(step) ?? 0), 0);
  return (
    <section aria-label={gt`Quick ones`} className="flex min-w-0 flex-col gap-1">
      <h2 className="flex items-baseline justify-between gap-3 text-body font-medium text-foreground">
        <T>Quick ones</T>
        {total > 0 ? (
          <span className="shrink-0 text-meta font-normal text-muted-foreground">
            {gt`about ${{ time: duration(total) }} in all`}
          </span>
        ) : null}
      </h2>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {steps.map((step) => {
          const minutes = wholeMinutes(step);
          return (
            <li key={step.id} className="flex min-w-0 list-none items-center gap-2 py-1">
              {step.target.kind === "none" ? (
                <p className="min-w-0 flex-1 py-1 text-body text-pretty wrap-anywhere text-foreground">
                  {step.say}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpen(step)}
                  className="-mx-1.5 min-w-0 flex-1 rounded-md px-1.5 py-1 text-start text-body text-pretty wrap-anywhere text-foreground hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none pointer-coarse:min-h-11"
                >
                  {step.say}
                </button>
              )}
              {minutes === null ? null : (
                <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
                  {gt`${{ minutes }} min`}
                </span>
              )}
              <Button
                size="xs"
                variant="ghost-muted"
                className="shrink-0"
                aria-label={
                  step.target.kind === "none"
                    ? gt`Done: ${{ title: step.say }}`
                    : gt`Not today: ${{ title: step.say }}`
                }
                onClick={() =>
                  putOff(
                    step,
                    step.target.kind === "none" ? gt`Marked done` : gt`Hidden until tomorrow`,
                  )
                }
              >
                {step.target.kind === "none" ? <T>Done</T> : <T>Not today</T>}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function DoNext({ steps, onOpen, later }: DoNextProps) {
  const gt = useGT();
  const putOff = usePutOff(later);
  const [first, ...rest] = steps.slice(0, SHOWN_STEPS);
  if (!first) return null;
  const minutes = wholeMinutes(first);
  return (
    <section aria-label={gt`Do this next`} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-meta text-muted-foreground">
          <T>Do this next</T>
        </p>
        <h2 className="text-title font-medium text-pretty wrap-anywhere text-foreground">
          {first.say}
        </h2>
        {first.how || minutes !== null ? (
          <p className="text-body text-pretty wrap-anywhere text-muted-foreground">
            {first.how}{" "}
            {minutes !== null ? (
              <span className="whitespace-nowrap">
                {minutes === 1 ? gt`About 1 minute.` : gt`About ${{ minutes }} minutes.`}
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {first.target.kind === "none" ? (
          <Button size="sm" onClick={() => putOff(first, gt`Marked done`)}>
            <T>Done</T>
          </Button>
        ) : (
          <Button size="sm" onClick={() => onOpen(first)}>
            {first.target.kind === "meeting"
              ? gt`Open meeting prep`
              : first.target.draft
                ? gt`Open draft`
                : gt`Open card`}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() => putOff(first, gt`Hidden until tomorrow`)}
        >
          <T>Not today</T>
        </Button>
      </div>
      {rest.length ? (
        <ul
          aria-label={gt`After that`}
          className="flex min-w-0 flex-col border-t border-border pt-1"
        >
          {rest.map((step) => (
            <li key={step.id} className="-mx-1.5 list-none">
              {step.target.kind === "none" ? (
                <p className="truncate px-1.5 py-1.5 text-body text-foreground">{step.say}</p>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpen(step)}
                  className="flex w-full min-w-0 items-baseline gap-3 rounded-md px-1.5 py-1.5 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none pointer-coarse:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate text-body text-foreground">
                    {step.say}
                  </span>
                  {step.minutes === undefined ? null : (
                    <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
                      {gt`${{ minutes: Math.max(1, Math.round(step.minutes)) }} min`}
                    </span>
                  )}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
