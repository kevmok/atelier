// The top of Home: one piece of real work for today, with the time to do it and a way to start.
// Short answers to people sit below it ("Quick ones" in DoNext).

import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { HammerIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { storageKeyFor } from "../profile";
import { buildIdeas, freeTime } from "./build.logic";
import { useDuration } from "./DayRow";
import type { HomeCardItem } from "./HomeView";
import { clockTime } from "./meetingPrep.logic";
import { buildKey, type Day } from "./plan.logic";
import type { BuildIdea } from "./sweep.logic";

const ChoicesSchema = Schema.Struct({
  date: Schema.String,
  /** Passed over or put off today. */
  skipped: Schema.Array(Schema.String),
  /** The one under way. Kept across days, until it is off the list. */
  started: Schema.NullOr(Schema.Struct({ id: Schema.String, at: Schema.String })),
});
const choicesKey = storageKeyFor("atelier:build-today");

export function useBuildChoices(sample: boolean, today: string) {
  const [stored, save] = useLocalStorage(
    sample ? choicesKey + ":sample" : choicesKey,
    { date: "", skipped: [], started: null },
    ChoicesSchema,
  );
  const skipped = stored.date === today ? stored.skipped : [];
  return {
    skipped,
    started: stored.started,
    skip: (ids: readonly string[]) => save((prev) => ({ ...prev, date: today, skipped: [...ids] })),
    start: (id: string, at: string) => save((prev) => ({ ...prev, started: { id, at } })),
  };
}

/** Where Start leads: the thread the work lives in, or a new one. */
export interface BuildStart {
  /** The thread's title, or null when it is not in this app. */
  readonly threadTitle: (threadId: string) => string | null;
  /** Opens the thread with `text` waiting in its message box. Nothing is sent. */
  readonly openThread: (threadId: string, text: string | null) => void;
  /** Opens the new-thread dialog with `text`. */
  readonly newThread: (text: string) => void;
}

/** What Home shows of today's ideas. Null = nothing to lead with. */
export function buildToday({
  items,
  day,
  now,
  choices,
}: {
  items: readonly HomeCardItem[];
  day: Day;
  now: number;
  choices: ReturnType<typeof useBuildChoices>;
}) {
  const ideas = buildIdeas(items, day, now, choices.started?.id ?? null);
  const left = ideas.filter(({ id }) => !choices.skipped.includes(id));
  const idea = left[0];
  if (!idea) return null;
  return { idea, left, ideas, choices };
}

export function BuildToday({
  build: { idea, left, ideas, choices },
  day,
  now,
  start,
  onOpenCard,
  seen,
}: {
  build: NonNullable<ReturnType<typeof buildToday>>;
  day: Day;
  now: number;
  start: BuildStart;
  onOpenCard: (cardId: string) => void;
  seen: (name: string, id: string) => void;
}) {
  const gt = useGT();
  const duration = useDuration();
  const underWay = choices.started?.id === idea.id;
  const thread = idea.thread ? start.threadTitle(idea.thread) : null;
  const free = freeTime(day.meetings, now, idea.minutes);
  const planned = day.at[buildKey(idea.id)];
  const freeLine = () => {
    if (planned !== undefined && planned > now)
      return gt`Planned for ${{ time: clockTime(new Date(planned).toISOString()) }}.`;
    if (!free) return null;
    const from = clockTime(new Date(free.start).toISOString());
    if (free.rest) return free.now ? gt`You're free now.` : gt`You're free after ${{ from }}.`;
    const time = duration(free.minutes);
    return free.now
      ? gt`You're free now for ${{ time }}.`
      : gt`You're free at ${{ from }} for ${{ time }}.`;
  };
  const time = freeLine();

  const message = (from: BuildIdea) => from.brief ?? from.title;
  function begin() {
    seen("build.start", idea.id);
    choices.start(idea.id, new Date(now).toISOString());
    if (idea.thread && thread !== null)
      start.openThread(idea.thread, underWay ? null : message(idea));
    else start.newThread(message(idea));
  }
  function skip(name: string, ids: readonly string[], title: string) {
    const before = choices.skipped;
    seen(name, idea.id);
    choices.skip([...before, ...ids]);
    const toastId = toastManager.add({
      type: "success",
      title,
      description: idea.title,
      timeout: 8000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          choices.skip(before);
        },
      },
    });
  }

  return (
    <section
      aria-label={gt`Build today`}
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-foreground/20 bg-card p-5 shadow-md/5"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <HammerIcon aria-hidden className="size-4 shrink-0" />
          {underWay ? <T>You're on this</T> : <T>Build today</T>}
        </p>
        <h2 className="atelier-display text-xl tracking-tight text-balance wrap-anywhere text-foreground">
          {idea.title}
        </h2>
        <p className="text-body text-pretty wrap-anywhere text-muted-foreground">{idea.why}</p>
      </div>
      {idea.first && !underWay ? (
        <p className="text-body text-pretty wrap-anywhere text-foreground">
          <span className="text-muted-foreground">
            <T>First step:</T>
          </span>{" "}
          {idea.first}
        </p>
      ) : null}
      {time || idea.minutes !== undefined ? (
        <p className="text-body text-muted-foreground">
          {idea.minutes === undefined
            ? null
            : idea.minutes >= 480
              ? gt`Takes a day or more.`
              : gt`Takes about ${{ time: duration(idea.minutes) }}.`}{" "}
          {time}
        </p>
      ) : null}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={begin}>{underWay ? <T>Keep going</T> : <T>Start</T>}</Button>
          {left.length > 1 ? (
            <Button
              variant="outline"
              onClick={() => skip("build.pass", [idea.id], gt`Here is another one`)}
            >
              <T>Show another</T>
            </Button>
          ) : null}
          <Button
            variant="ghost-muted"
            onClick={() =>
              skip(
                "build.skip",
                ideas.map(({ id }) => id),
                gt`Hidden until tomorrow`,
              )
            }
          >
            <T>Not today</T>
          </Button>
          {idea.card ? (
            <Button variant="ghost-muted" onClick={() => onOpenCard(idea.card!)}>
              <T>Open card</T>
            </Button>
          ) : null}
          {idea.url ? (
            <Button
              variant="ghost-muted"
              render={
                <a href={idea.url} target="_blank" rel="noreferrer">
                  <T>Read more</T>
                </a>
              }
            />
          ) : null}
        </div>
        {underWay ? null : (
          <p className="text-meta text-muted-foreground">
            {thread === null
              ? gt`Start opens a new thread with the first message written. You send it.`
              : gt`Start opens “${{ thread }}” with the first message written. You send it.`}
          </p>
        )}
      </div>
    </section>
  );
}
