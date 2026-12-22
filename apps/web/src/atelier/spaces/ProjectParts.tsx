// What a project knows beyond its chats: the user's part, the next step, the links and what
// changed. Agents keep it fresh; what the user wrote stays theirs.

import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { QueueRequestError } from "../queue/api";
import { classifySourceLink } from "../queue/links.logic";
import { DeadlinePart, SourceLinks } from "../queue/QueueCard";
import { PillButton, Section, TagPill } from "../ui";
import { fetchProjectLog } from "./api";
import { fixtureProjectLog } from "./fixtures";
import type { ProjectLogEntry, Space } from "./model";
import { isCurrent, loggedDate, workMessage } from "./projects.logic";
import { SpaceAge } from "./SpaceRows";
import { spaceUpdatesAtom } from "./updates";
import { useSpaceOperations } from "./useSpaceOperations";
import type { SpacesWorld } from "./world";

function useStatusLabel() {
  const gt = useGT();
  return (status: string): string | null => {
    switch (status) {
      case "active":
        return gt({ context: "a project's status" })`Active`;
      case "ongoing":
        return gt({ context: "a project's status" })`Keeps coming`;
      case "paused":
        return gt({ context: "a project's status" })`Paused`;
      case "done":
        return gt({ context: "a project's status" })`Done`;
      case "suggested":
        return gt({ context: "a project's status" })`Not confirmed`;
      case "dropped":
        return gt({ context: "a project's status" })`Not mine`;
      default:
        return null;
    }
  };
}

function usePart() {
  const gt = useGT();
  return ({ role, led_by }: Space): string | null =>
    role === "lead"
      ? gt`You lead`
      : led_by !== null
        ? gt`Helping ${{ name: led_by }}`
        : role === "helping"
          ? gt`You're helping`
          : null;
}

/** "You lead" or "Helping Robin", and the status when it is not plain active. */
export function ProjectTags({ space }: { space: Space }) {
  const part = usePart()(space);
  const status = useStatusLabel()(space.status);
  return (
    <>
      {part === null ? null : <TagPill>{part}</TagPill>}
      {space.status === "active" ? null : <TagPill>{status}</TagPill>}
    </>
  );
}

/** One line for a list: the next step and who has it, else where things stand. */
export function StepLine({ space }: { space: Space }) {
  const gt = useGT();
  if (space.next_step === null) return space.catchup ?? gt`No catch-up yet.`;
  return space.next_who === null
    ? space.next_step
    : gt`${{ who: space.next_who }}: ${{ step: space.next_step }}`;
}

/** What happens next, who has it and by when, with the buttons that move it. */
export function NextStep({
  world,
  space,
  onWork,
  onEdit,
}: {
  world: SpacesWorld;
  space: Space;
  /** Writes `text` in the message box below, for the user to read and send. */
  onWork: (text: string) => void;
  onEdit: () => void;
}) {
  const gt = useGT();
  const operations = useSpaceOperations(world);
  const [busy, setBusy] = useState(false);
  if (!isCurrent(space)) return null;
  const { next_step: step, next_who: who } = space;
  return (
    <section
      aria-label={gt`Next step`}
      className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card px-6 py-5"
    >
      <p className="flex min-h-6 flex-wrap items-center gap-x-2 text-meta text-muted-foreground">
        <span className="font-medium">
          {step === null
            ? gt`Next step`
            : who === null
              ? gt`Your next step`
              : gt`Next step, with ${{ who }}`}
        </span>
        {space.due === null ? null : (
          <>
            <span aria-hidden>·</span>
            <DeadlinePart deadline={space.due} now={world.now} />
            {space.due_what === null ? null : (
              <>
                <span aria-hidden>·</span>
                <span>{space.due_what}</span>
              </>
            )}
          </>
        )}
      </p>
      <p
        className={
          step === null
            ? "text-body text-muted-foreground"
            : "max-w-prose text-title font-medium text-pretty wrap-anywhere text-foreground"
        }
      >
        {step ?? <T>No next step yet. An agent looks for one, or you can write it.</T>}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {step === null ? null : (
          <>
            <PillButton variant="primary" onClick={() => onWork(workMessage(space))}>
              <T>Work on this</T>
            </PillButton>
            <PillButton
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void operations.finishStep(space).finally(() => setBusy(false));
              }}
            >
              <T>Done</T>
            </PillButton>
          </>
        )}
        <PillButton onClick={onEdit}>{step === null ? <T>Write it</T> : <T>Change</T>}</PillButton>
      </div>
    </section>
  );
}

const NO_THREADS = () => null;

/** Where the work lives: the plan, the board, the channels. */
export function ProjectLinks({ space, onOpen }: { space: Space; onOpen: (url: string) => void }) {
  if (space.links.length === 0) return null;
  return (
    <SourceLinks
      className="justify-start px-1"
      links={space.links.map(({ url, label }) => {
        const link = classifySourceLink(url);
        return label === null ? link : { ...link, label };
      })}
      env={{ lookupThread: NO_THREADS, openLink: (link) => onOpen(link.raw) }}
    />
  );
}

/** A project an agent found, why it thinks so, and the user's yes or no. */
export function SuggestedProject({ world, space }: { world: SpacesWorld; space: Space }) {
  const gt = useGT();
  const part = usePart()(space);
  const operations = useSpaceOperations(world);
  const [busy, setBusy] = useState(false);
  const answer = (yours: boolean) => {
    setBusy(true);
    void operations.confirm(space, yours).finally(() => setBusy(false));
  };
  return (
    <div
      role="group"
      aria-label={space.name}
      className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card px-5 py-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-title font-medium text-foreground">
          {space.name}
          {part === null ? null : (
            <span className="text-meta font-normal text-muted-foreground">{part}</span>
          )}
        </p>
        {space.catchup === null ? null : (
          <p className="max-w-prose text-body text-pretty text-muted-foreground">{space.catchup}</p>
        )}
      </div>
      <ProjectLinks space={space} onOpen={world.openLink} />
      <div className="flex flex-wrap gap-2">
        <PillButton
          variant="primary"
          disabled={busy}
          aria-label={gt`Yes, ${{ name: space.name }} is mine`}
          onClick={() => answer(true)}
        >
          <T>Yes, add it</T>
        </PillButton>
        <PillButton
          disabled={busy}
          aria-label={gt`No, ${{ name: space.name }} isn't mine`}
          onClick={() => answer(false)}
        >
          <T>No</T>
        </PillButton>
      </div>
    </div>
  );
}

const isQueueRequestError = Schema.is(QueueRequestError);

// Read on mount and on each `space.updated`, so the list grows while the page is open.
const projectLogAtom = Atom.family((spaceId: string) =>
  Atom.make((get) => {
    get(spaceUpdatesAtom);
    return Effect.tryPromise({
      try: () => fetchProjectLog(spaceId),
      catch: (cause) =>
        isQueueRequestError(cause)
          ? cause
          : new QueueRequestError({ reachable: true, status: null, detail: String(cause) }),
    });
  }).pipe(Atom.withLabel(`atelier-project-log:${spaceId}`)),
);

/** Lines shown before "Show N more". */
const LOG_ROWS = 5;

function LogText({ entry, onOpen }: { entry: ProjectLogEntry; onOpen: (url: string) => void }) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const { what, url } = entry;
  const date = what === "date" ? loggedDate(entry.text) : null;
  const text =
    what === "next"
      ? gt`Next step: ${{ text: entry.text }}`
      : what === "done"
        ? gt`Done: ${{ text: entry.text }}`
        : what === "goal"
          ? gt`Goal: ${{ text: entry.text }}`
          : what === "link"
            ? gt`Link added: ${{ text: entry.text }}`
            : what === "status"
              ? gt`Status: ${{ text: statusLabel(entry.text) ?? entry.text }}`
              : date === null
                ? entry.text
                : date.what === ""
                  ? gt`Date: ${{ date: date.date }}`
                  : gt`Date: ${{ date: date.date }}, ${{ what: date.what }}`;
  return url === null ? (
    <span className="min-w-0 wrap-anywhere">{text}</span>
  ) : (
    <button
      type="button"
      onClick={() => onOpen(url)}
      className="min-w-0 cursor-pointer rounded-sm text-start wrap-anywhere underline decoration-border underline-offset-4 outline-none transition-colors duration-150 hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {text}
    </button>
  );
}

function ProjectLog({ log, world }: { log: ReadonlyArray<ProjectLogEntry>; world: SpacesWorld }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  if (log.length === 0) return null;
  const hidden = log.length - LOG_ROWS;
  return (
    <div role="region" aria-label={gt`What changed`}>
      <Section title={<T>What changed</T>}>
        <ul className="flex flex-col gap-2 text-body text-foreground">
          {(all ? log : log.slice(0, LOG_ROWS)).map((entry) => (
            <li key={entry.id} className="flex list-none items-baseline gap-4">
              <span className="min-w-0 flex-1">
                <LogText entry={entry} onOpen={world.openLink} />
              </span>
              <span className="flex shrink-0 gap-1.5 text-meta text-muted-foreground">
                {entry.by === "user" ? gt`You` : gt({ context: "who changed it" })`Agent`}
                <span aria-hidden>·</span>
                <SpaceAge since={entry.at} now={world.now} long />
              </span>
            </li>
          ))}
        </ul>
        {hidden > 0 ? (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll(!all)}
            className="self-start rounded-md text-meta text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {all ? gt`Show fewer` : gt`Show ${{ count: hidden }} more`}
          </button>
        ) : null}
      </Section>
    </div>
  );
}

function LiveWhatChanged({ world, space }: { world: SpacesWorld; space: Space }) {
  const result = useAtomValue(projectLogAtom(space.id));
  return <ProjectLog log={result._tag === "Success" ? result.value : []} world={world} />;
}

/** The project's history: steps finished, dates moved, issues an agent created. */
export function WhatChanged({ world, space }: { world: SpacesWorld; space: Space }) {
  return world.fixtures ? (
    <ProjectLog log={fixtureProjectLog(space.id, Date.parse(world.now))} world={world} />
  ) : (
    <LiveWhatChanged world={world} space={space} />
  );
}
