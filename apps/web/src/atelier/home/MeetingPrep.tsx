import { profile, storageKeyFor } from "../profile";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  MessageSquareIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { formatMeetingDate } from "../spaces/meetings/meetings.logic";
import type { SpacesWorld } from "../spaces/world";
import { WorkWorldGate } from "../work/WorkWorldGate";
import type { WorkWorld } from "../work/world";
import { LaunchFields, launchDraft, useDescribeQueueError, useLaunchDraft } from "../work/fields";
import type { HomeCardItem } from "./HomeView";
import { MeetingSchema, type Meeting } from "./sweep.logic";
import type { Day } from "./plan.logic";
import {
  backgroundFacts,
  belongsToMeeting,
  clockTime,
  discussionPoints,
  isLive,
  isPickedOver,
  leadMeeting,
  meetingKey,
  meetingMessage,
} from "./meetingPrep.logic";

const Hidden = Schema.Array(Schema.String);
const Entry = Schema.Struct({
  event: MeetingSchema,
  notes: Schema.String,
  thread: Schema.optional(Schema.Struct({ environmentId: Schema.String, threadId: Schema.String })),
});
const Notebook = Schema.Record(Schema.String, Entry);
const storageKey = (sample: boolean) =>
  storageKeyFor(sample ? "atelier:meetings:sample" : "atelier:meetings");
export function useMeetingVisibility(sample: boolean) {
  return useLocalStorage(storageKey(sample) + ":hidden", [], Hidden);
}

interface Props {
  day: Day;
  items: readonly HomeCardItem[];
  now: number;
  world: SpacesWorld;
  /** The call to open on, by its key; null opens the next one. */
  prepFor: string | null;
  setHiddenMeetings: ReturnType<typeof useMeetingVisibility>[1];
  jump: (item: HomeCardItem) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  close: () => void;
}

function Discussion({
  world,
  event,
  message,
  busy,
  setBusy,
  back,
  started,
}: Pick<Props, "busy" | "setBusy"> & {
  world: WorkWorld;
  event: Meeting;
  message: string;
  back: () => void;
  started: (ref: NonNullable<(typeof Entry.Type)["thread"]>) => void;
}) {
  const gt = useGT();
  const describe = useDescribeQueueError();
  const draft = useLaunchDraft(world, { text: message, spaceId: null });
  const [error, setError] = useState<string | null>(null);
  async function start() {
    if (busy || !draft.text.trim() || !draft.project) return;
    setBusy(true);
    setError(null);
    try {
      const result = await launchDraft(world, draft, event.title, describe);
      if (!result.ok) {
        setError(result.error ?? gt`Couldn’t start the thread. Try again.`);
        return;
      }
      started(result.ref);
      world.openThread(result.ref);
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h3 className="text-title font-medium wrap-anywhere">{event.title}</h3>
      <LaunchFields
        world={world}
        draft={draft}
        disabled={busy}
        showSpace={false}
        messageLabel={gt`First message`}
        messageHint={
          world.fixtures ? (
            <T>This preview uses a sample project. No thread will be created.</T>
          ) : (
            <T>Review the first message and remove any notes you want to keep private.</T>
          )
        }
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={back}>
          <T>Back to notes</T>
        </Button>
        <Button
          size="sm"
          disabled={busy || !draft.text.trim() || !draft.project}
          onClick={() => void start()}
        >
          {busy ? gt`Starting…` : world.fixtures ? gt`Try a demo thread` : gt`Start T3 thread`}
        </Button>
      </div>
    </div>
  );
}

export function MeetingPrep({
  day,
  items,
  now,
  world,
  prepFor,
  setHiddenMeetings,
  jump,
  busy,
  setBusy,
  close,
}: Props) {
  const gt = useGT();
  const [book, save] = useLocalStorage(storageKey(world.fixtures) + ":notes", {}, Notebook);
  const [selected, select] = useState<Meeting | null>(
    () =>
      day.meetings.find((m) => meetingKey(m) === prepFor) ??
      leadMeeting(day.meetings, now) ??
      day.meetings[0] ??
      null,
  );
  const [discussion, setDiscussion] = useState<{ event: Meeting; message: string } | null>(null);
  const [showSaved, setShowSaved] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const ids = new Set([...day.meetings, ...day.hiddenMeetings].map(meetingKey));
  const saved = Object.values(book)
    .map((e) => e.event)
    .filter((m) => !ids.has(meetingKey(m)))
    .toSorted((a, b) => Date.parse(b.start) - Date.parse(a.start));
  const current = selected
    ? (day.meetings.find((m) => meetingKey(m) === meetingKey(selected)) ?? selected)
    : day.meetings[0];
  const event: Meeting | undefined =
    current && !day.hiddenMeetings.some((m) => meetingKey(m) === meetingKey(current))
      ? current
      : day.meetings[0];
  const key = event ? meetingKey(event) : "";
  const entry = book[key];
  const notes = entry?.notes ?? (world.fixtures ? event?.sampleNotes : undefined) ?? "";
  const thread =
    entry?.thread &&
    world.threads.find(
      (t) =>
        t.environmentId === entry.thread?.environmentId &&
        t.id === entry.thread.threadId &&
        !t.archivedAt &&
        !t.deletedAt,
    );
  function store(event: Meeting, changes: Partial<typeof Entry.Type>) {
    const id = meetingKey(event);
    save((prev) => {
      const row = { notes: "", ...prev[id], event, ...changes };
      const next = { ...prev };
      if (row.notes || row.thread || (world.fixtures && event.sampleNotes)) next[id] = row;
      else delete next[id];
      return next;
    });
  }
  if (discussion)
    return (
      <WorkWorldGate
        render={(work) => (
          <Discussion
            world={work}
            {...discussion}
            busy={busy}
            setBusy={setBusy}
            back={() => setDiscussion(null)}
            started={(ref) => {
              if (!work.fixtures) store(discussion.event, { thread: ref });
              close();
            }}
          />
        )}
      />
    );

  function hide() {
    setHiddenMeetings((prev) => [...prev.filter((id) => id !== key), key]);
    select(day.meetings.find((m) => meetingKey(m) !== key) ?? null);
    setShowHidden(false);
  }
  function restore(m: Meeting) {
    setHiddenMeetings((prev) => prev.filter((id) => id !== meetingKey(m)));
    select(m);
    setShowHidden(false);
  }
  function row(m: Meeting) {
    const id = meetingKey(m);
    const skipped = m.choice?.go === false && day.meetings.includes(m);
    return (
      <button
        key={id}
        type="button"
        aria-pressed={key === id}
        onClick={() => select(m)}
        className="flex min-h-11 w-full min-w-0 flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-start text-sm hover:bg-accent/50 aria-pressed:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="text-xs text-muted-foreground tabular-nums">
          {isLive(m, now) ? (
            <span className="me-1 font-medium text-success">
              <T>Now</T> ·{" "}
            </span>
          ) : null}
          {formatMeetingDate(m.start, now)}
        </span>
        <span
          className={cn(
            "line-clamp-2 w-full font-medium wrap-anywhere",
            skipped && "font-normal text-muted-foreground",
          )}
        >
          {m.title}
        </span>
        {skipped ? (
          <span className="text-xs text-muted-foreground">
            <T>Skip this one</T>
          </span>
        ) : isPickedOver(m, day.meetings) ? (
          <span className="flex items-center gap-1 text-xs font-medium text-success">
            <CircleCheckIcon aria-hidden className="size-3.5" />
            <T>Go to this one</T>
          </span>
        ) : null}
      </button>
    );
  }
  const related = event ? items.filter((i) => belongsToMeeting(i, event)) : [];
  const facts = event ? backgroundFacts(event) : [];
  const scheduled = day.meetings.some((m) => meetingKey(m) === key);
  const when = event
    ? formatMeetingDate(event.start, now) +
      (event.end && Date.parse(event.end) > Date.parse(event.start)
        ? " – " + clockTime(event.end)
        : "")
    : "";
  return (
    <div className="@container min-w-0 text-sm">
      <div className="grid min-w-0 grid-cols-1 gap-4 @2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @2xl:gap-6">
        <aside className="min-w-0 @2xl:border-e @2xl:pe-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-medium">
              <T>Now and next</T>
            </h3>
            {saved.length ? (
              <button
                type="button"
                onClick={() => setShowSaved(!showSaved)}
                aria-expanded={showSaved}
                className="text-xs text-muted-foreground hover:underline pointer-coarse:min-h-11"
              >{gt`Past notes (${{ count: saved.length }})`}</button>
            ) : null}
            {day.hiddenMeetings.length ? (
              <button
                type="button"
                aria-expanded={showHidden}
                className="text-xs text-muted-foreground hover:underline pointer-coarse:min-h-11"
                onClick={() => setShowHidden(!showHidden)}
              >
                {gt`Hidden (${{ count: day.hiddenMeetings.length }})`}
              </button>
            ) : null}
          </div>
          <div
            key={showHidden ? "hidden" : showSaved ? "past" : "next"}
            className="max-h-40 space-y-1 overflow-y-auto overscroll-contain @2xl:max-h-[52dvh]"
          >
            {showHidden
              ? day.hiddenMeetings.map((m) => (
                  <div
                    key={meetingKey(m)}
                    className="flex min-w-0 items-center gap-1 border-b py-1"
                  >
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      {m.title}
                      <span className="block text-xs text-muted-foreground">
                        {formatMeetingDate(m.start, now)}
                      </span>
                    </span>
                    <Button variant="ghost-muted" size="xs" onClick={() => restore(m)}>
                      <T>Restore</T>
                    </Button>
                  </div>
                ))
              : null}
            {showSaved ? saved.map(row) : null}
            {day.meetings.map(row)}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {!world.fixtures && !profile.workflows.includes("meetings")
              ? gt`Meeting prep is off in your profile.`
              : day.sweep.calendarUnavailable
                ? gt`Calendar unavailable`
                : !day.sweep.at
                  ? gt`Calendar not checked yet`
                  : gt`Checked ${{ time: formatMeetingDate(day.sweep.at, now) }}`}
          </p>
        </aside>
        {event ? (
          <section className="flex min-w-0 flex-col gap-4 wrap-anywhere" aria-label={event.title}>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-xs text-muted-foreground tabular-nums">
                {isLive(event, now) ? (
                  <strong className="me-1 text-success">
                    <T>In progress</T> ·{" "}
                  </strong>
                ) : null}
                {when}
              </p>
              <h3 className="text-lg font-semibold text-pretty">{event.title}</h3>
              {event.prep ? (
                <p className="leading-relaxed text-muted-foreground">{event.prep}</p>
              ) : null}
            </div>
            {scheduled && event.choice ? (
              <p className="flex items-start gap-2 text-pretty">
                {event.choice.go ? (
                  <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                ) : (
                  <CircleSlashIcon
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                )}
                <span className="min-w-0">
                  <strong className="font-medium">
                    {event.choice.go ? gt`Go to this one.` : gt`Skip this one.`}
                  </strong>{" "}
                  <span className="text-muted-foreground">{event.choice.why}</span>
                </span>
              </p>
            ) : null}
            {facts.length ? (
              <div>
                <h4 className="mb-2 font-medium">
                  <T>Background</T>
                </h4>
                <ul className="list-disc space-y-2 ps-4 text-pretty marker:text-muted-foreground">
                  {facts.map(({ text, url }) => (
                    <li key={text}>
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline decoration-border underline-offset-4 hover:decoration-foreground"
                        >
                          {text} <ArrowUpRightIcon aria-hidden className="inline size-3.5" />
                        </a>
                      ) : (
                        text
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <h4 className="mb-2 font-medium">
                <T>Talking points</T>
              </h4>
              <ul className="list-disc space-y-2 ps-4 text-pretty marker:text-muted-foreground">
                {discussionPoints(event, related).map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </div>
            {related.length ? (
              <div className="border-s-2 ps-3">
                <h4 className="text-xs font-medium text-muted-foreground">
                  <T>Related work</T>
                </h4>
                {related.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    onClick={() => jump(item)}
                    className="block py-1 text-start wrap-anywhere hover:underline"
                  >
                    {item.title} <ArrowUpRightIcon aria-hidden className="inline size-3.5" />
                  </button>
                ))}
              </div>
            ) : null}
            <label className="flex flex-col gap-1.5">
              <span className="flex flex-wrap items-baseline justify-between gap-1">
                <span className="font-medium">
                  <T>My notes</T>
                </span>
                <span className="text-xs text-muted-foreground">
                  {world.fixtures ? (
                    <T>Demo notes stay on this device</T>
                  ) : (
                    <T>Saved on this device</T>
                  )}
                </span>
              </span>
              <Textarea
                key={key}
                value={notes}
                rows={4}
                placeholder={gt`Decisions, questions and next steps…`}
                onChange={(e) => store(event, { notes: e.target.value })}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {thread ? (
                <Button
                  size="sm"
                  onClick={() => {
                    close();
                    world.openThread(thread);
                  }}
                >
                  <T>Open T3 thread</T>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={thread ? "outline" : "default"}
                onClick={() =>
                  setDiscussion({
                    event,
                    message: meetingMessage(event, related, notes, when, now),
                  })
                }
              >
                <MessageSquareIcon aria-hidden className="size-4" />
                {thread ? gt`New discussion` : gt`Discuss in T3`}
              </Button>
              {event.url && !world.fixtures ? (
                <a
                  href={event.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-8 items-center gap-1 text-xs text-muted-foreground hover:underline"
                >
                  <T>Open calendar</T>
                  <ArrowUpRightIcon aria-hidden className="size-3" />
                </a>
              ) : null}
            </div>
            {scheduled ? (
              <div className="flex flex-wrap items-baseline gap-x-2 border-t pt-2 text-xs text-muted-foreground">
                <button
                  type="button"
                  className="min-h-7 font-medium text-foreground hover:underline pointer-coarse:min-h-11"
                  onClick={hide}
                >
                  <T>Hide from prep</T>
                </button>
                <span>
                  <T>Only this occurrence. Your calendar stays unchanged.</T>
                </span>
              </div>
            ) : null}
          </section>
        ) : (
          <p className="text-muted-foreground">
            {day.hiddenMeetings.length
              ? gt`Restore a hidden meeting to see its notes.`
              : saved.length
                ? gt`Choose a meeting from Past notes.`
                : gt`No meetings to prepare for right now.`}
          </p>
        )}
      </div>
    </div>
  );
}
