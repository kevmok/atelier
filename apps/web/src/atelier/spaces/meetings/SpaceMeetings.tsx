import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, CalendarDaysIcon, CheckIcon, TriangleAlertIcon } from "lucide-react";

import { useOpenInSystemBrowser } from "~/browser/useOpenInSystemBrowser";
import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Skeleton } from "~/components/ui/skeleton";
import { toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { ATELIER_API } from "../../config";
import { QueueRequestError } from "../../queue/api";
import { onLiveSpaceUpdated } from "../../queue/liveQueue";
import { fetchSpaceMeetings } from "./api";
import { InsetPanel, Section } from "../../ui";
import {
  formatMeetingDate,
  meetingDecision,
  meetingLinkHost,
  type SpaceMeeting,
} from "./meetings.logic";

const isQueueRequestError = Schema.is(QueueRequestError);

// Counts the `space.updated` events the queue's shared connection reports while a Meetings tab
// is open. It subscribes once: a reader that re-subscribed on every event would add itself to
// the listener set the event is still walking, and run forever.
const spaceUpdatesAtom = Atom.make((get) => {
  let count = 0;
  get.addFinalizer(onLiveSpaceUpdated(() => get.setSelf(++count)));
  return count;
}).pipe(Atom.withLabel("atelier-space-updates"));

// Read on mount, on Refresh, and on each `space.updated` (the sweep's `add_space_meeting` sends
// one). The event does not say which Space changed, so every open Meetings tab reads again; it
// is one local request.
const spaceMeetingsAtom = Atom.family((spaceId: string) =>
  Atom.make((get) => {
    get(spaceUpdatesAtom);
    return Effect.tryPromise({
      try: () => fetchSpaceMeetings(spaceId),
      catch: (cause) =>
        isQueueRequestError(cause)
          ? cause
          : new QueueRequestError({ reachable: true, status: null, detail: String(cause) }),
    });
  }).pipe(Atom.withLabel(`atelier-space-meetings:${spaceId}`)),
);

/** How many meetings the Space has, for its tab; null until they load or when they can't. */
export function useSpaceMeetingCount(spaceId: string): number | null {
  const result = useAtomValue(spaceMeetingsAtom(spaceId));
  return result._tag === "Success" ? result.value.length : null;
}

export function SpaceMeetings(props: { readonly spaceId: string }) {
  const gt = useGT();
  const atom = spaceMeetingsAtom(props.spaceId);
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const openInBrowser = useOpenInSystemBrowser(null);
  const locale = useFormattingLocale();
  const nowMs = Date.parse(`${useNowMinute()}Z`);

  const openLink = (url: string) => {
    openInBrowser(url).catch((cause: unknown) =>
      toastManager.add({
        type: "error",
        title: gt`Unable to open the link`,
        description: cause instanceof Error ? cause.message : String(cause),
      }),
    );
  };

  const meetings = result._tag === "Success" ? result.value : null;
  const failure = result._tag === "Failure" ? Cause.squash(result.cause) : null;

  return (
    <div role="region" aria-label={gt`Meetings`} className="min-w-0">
      <Section
        title={<T>Meetings</T>}
        count={meetings !== null && meetings.length > 0 ? meetings.length : null}
        action={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Refresh meetings`}
            onClick={refresh}
          >
            <RefreshIcon refreshing={result.waiting} />
          </Button>
        }
      >
        {failure !== null ? (
          <div className="flex items-start gap-3 rounded-2xl border border-border/70 bg-card px-5 py-4 text-body">
            <TriangleAlertIcon aria-hidden className="mt-1 size-4 shrink-0 text-destructive" />
            <div className="flex min-w-0 flex-col items-start gap-2">
              <p className="text-foreground">
                <T>Couldn't load meetings.</T>
              </p>
              <p className="text-meta text-muted-foreground">
                {isQueueRequestError(failure) && !failure.reachable ? (
                  <T>
                    The queue at <Var>{ATELIER_API}</Var> isn't answering.
                  </T>
                ) : failure instanceof Error ? (
                  failure.message
                ) : (
                  String(failure)
                )}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={refresh}>
                <T>Try again</T>
              </Button>
            </div>
          </div>
        ) : meetings === null ? (
          <div className="flex flex-col" aria-busy="true">
            <span className="sr-only">
              <T>Loading meetings…</T>
            </span>
            {[0, 1].map((row) => (
              <div
                key={row}
                className="flex flex-col gap-3 border-b border-border/60 py-6 last:border-b-0"
              >
                <div className="flex items-baseline gap-3">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-24" />
                </div>
                <Skeleton className="h-3.5 w-5/6 max-w-prose" />
                <Skeleton className="h-3.5 w-2/3 max-w-prose" />
              </div>
            ))}
          </div>
        ) : meetings.length === 0 ? (
          <Empty size="compact">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CalendarDaysIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle>
                <T>No meetings yet</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Meeting recaps appear here after the sweep runs.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ol className="flex flex-col">
            {meetings.map((meeting) => (
              <MeetingCard
                key={meeting.id}
                meeting={meeting}
                when={formatMeetingDate(meeting.date, nowMs, locale)}
                onOpenLink={openLink}
              />
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

function initials(person: string): string {
  return person
    .split(" ")
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toUpperCase();
}

/** A decision, with the person who owns it when the recap names one. */
function Decision({ line }: { line: string }) {
  const { person, text } = meetingDecision(line);
  return (
    <li className="flex items-start gap-2.5">
      {person !== null ? (
        <span
          aria-hidden
          className="mt-0.5 inline-flex size-5.5 shrink-0 items-center justify-center rounded-full bg-accent text-2xs font-medium text-foreground"
        >
          {initials(person)}
        </span>
      ) : (
        <span className="mt-0.5 inline-flex size-5.5 shrink-0 items-center justify-center">
          <CheckIcon aria-hidden className="size-3.5 text-muted-foreground" />
        </span>
      )}
      <span className="min-w-0 wrap-break-word">
        {person !== null ? (
          <>
            <span className="font-medium text-foreground">{person}</span>
            <span className="sr-only">: </span>
            <span className="text-muted-foreground"> · </span>
          </>
        ) : null}
        {text}
      </span>
    </li>
  );
}

function MeetingCard(props: {
  readonly meeting: SpaceMeeting;
  readonly when: string;
  readonly onOpenLink: (url: string) => void;
}) {
  const { meeting } = props;
  const gt = useGT();
  const link = meeting.link;
  const host = link === null ? null : meetingLinkHost(link);
  return (
    <li className="border-b border-border/60 py-6 first:pt-1 last:border-b-0">
      <article aria-label={meeting.title} className="flex flex-col gap-3">
        <header className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 className="text-title font-medium text-balance wrap-break-word text-foreground">
              {meeting.title}
            </h3>
            <time dateTime={meeting.date} className="font-mono text-xs text-muted-foreground">
              {props.when}
            </time>
          </div>
          {link !== null && host !== null ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="sm"
              className="shrink-0"
              aria-label={gt`Open ${{ host }}`}
              onClick={() => props.onOpenLink(link)}
            >
              {host}
              <ArrowUpRightIcon aria-hidden />
            </Button>
          ) : null}
        </header>
        {meeting.recap !== null ? (
          <ChatMarkdown text={meeting.recap} cwd={undefined} className="max-w-prose" />
        ) : null}
        {meeting.decisions.length > 0 ? (
          <InsetPanel label={<T>Decisions</T>}>
            <ul className="flex flex-col gap-2">
              {meeting.decisions.map((decision) => (
                <Decision key={decision} line={decision} />
              ))}
            </ul>
          </InsetPanel>
        ) : null}
      </article>
    </li>
  );
}
