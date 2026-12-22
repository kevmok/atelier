import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, RotateCcwIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { CardError } from "../NeedsYouCard";
import { QueueRequestError } from "../queue/api";
import type { Space } from "../spaces/model";
import { isCurrent } from "../spaces/projects.logic";
import type { LaunchResult } from "./launcher";
import { defaultProjectKey, type WorkProject } from "./work.logic";
import type { WorkWorld } from "./world";

const isQueueRequestError = Schema.is(QueueRequestError);

/** A queue failure in words: unreachable reads as such, anything else as the server said it. */
export function useDescribeQueueError() {
  const gt = useGT();
  return (cause: unknown): string =>
    isQueueRequestError(cause) && !cause.reachable
      ? gt`The queue server isn't reachable.`
      : cause instanceof Error && cause.message
        ? cause.message
        : gt`An error occurred.`;
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  /** The control's id, so clicking the label focuses it. Omit for controls that name themselves. */
  htmlFor?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {htmlFor ? (
        <Label htmlFor={htmlFor}>{label}</Label>
      ) : (
        <span aria-hidden className="text-base/4.5 font-medium text-foreground sm:text-sm/4">
          {label}
        </span>
      )}
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function ProjectSelect({
  id,
  projects,
  value,
  onChange,
  disabled,
}: {
  id: string;
  projects: ReadonlyArray<WorkProject>;
  value: WorkProject | null;
  onChange: (key: string) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  return (
    <Select
      value={value?.key ?? null}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next);
      }}
    >
      <SelectTrigger id={id} aria-label={gt`Folder`} className="w-full">
        <SelectValue placeholder={projects.length ? gt`Choose a folder` : gt`No folders`}>
          {value?.title}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {projects.map((project) => (
          <SelectItem key={project.key} value={project.key}>
            {project.title}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

const NO_SPACE = "";

export function SpaceSelect({
  id,
  spaces,
  value,
  onChange,
  disabled,
}: {
  id: string;
  spaces: ReadonlyArray<Space>;
  value: Space | null;
  onChange: (spaceId: string | null) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const none = gt({ context: "a task filed under no project" })`No project`;
  return (
    <Select
      value={value?.id ?? NO_SPACE}
      disabled={disabled}
      onValueChange={(next) =>
        onChange(typeof next === "string" && next !== NO_SPACE ? next : null)
      }
    >
      <SelectTrigger id={id} aria-label={gt`Project`} className="w-full">
        <SelectValue>{value?.name ?? none}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value={NO_SPACE}>{none}</SelectItem>
        {spaces
          .filter((space) => isCurrent(space) || space.id === value?.id)
          .map((space) => (
            <SelectItem key={space.id} value={space.id}>
              {space.name}
            </SelectItem>
          ))}
      </SelectPopup>
    </Select>
  );
}

/** A new thread's message, project, model and Space, before the user confirms. */
export interface LaunchDraft {
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly space: Space | null;
  readonly setSpaceId: (spaceId: string | null) => void;
  readonly project: WorkProject | null;
  readonly setProjectKey: (key: string) => void;
  readonly model: ModelSelection | null;
  readonly setModel: (selection: ModelSelection) => void;
}

/**
 * The project follows the Space's lead until the user picks one, and a picked model belongs to the
 * project it was picked for: another project starts again from its own default.
 */
export function useLaunchDraft(
  world: WorkWorld,
  initial: { readonly text: string; readonly spaceId: string | null },
): LaunchDraft {
  const [text, setText] = useState(initial.text);
  const [spaceId, setSpaceId] = useState(initial.spaceId);
  const [pickedProject, setPickedProject] = useState<string | null>(null);
  const [pickedModel, setPickedModel] = useState<{
    readonly projectKey: string;
    readonly selection: ModelSelection;
  } | null>(null);
  const space = world.spaces.find((candidate) => candidate.id === spaceId) ?? null;
  const key =
    pickedProject !== null && world.projects.some((project) => project.key === pickedProject)
      ? pickedProject
      : defaultProjectKey({
          projects: world.projects,
          space,
          threads: world.threads,
          primaryEnvironmentId: world.primaryEnvironmentId,
        });
  const project = world.projects.find((candidate) => candidate.key === key) ?? null;
  return {
    text,
    setText,
    space,
    setSpaceId,
    project,
    setProjectKey: setPickedProject,
    model: pickedModel !== null && pickedModel.projectKey === key ? pickedModel.selection : null,
    setModel: (selection) => {
      if (key !== null) setPickedModel({ projectKey: key, selection });
    },
  };
}

/** Starts the drafted thread, in the Space's group when it has a Space. */
export async function launchDraft(
  world: WorkWorld,
  draft: LaunchDraft,
  title: string,
  describeQueueError: (cause: unknown) => string,
): Promise<LaunchResult> {
  if (draft.project === null) return { ok: false, error: null };
  let group = null;
  if (draft.space !== null) {
    try {
      group = await world.groupFor(draft.space);
    } catch (cause) {
      return { ok: false, error: describeQueueError(cause) };
    }
  }
  return world.launch({
    project: draft.project,
    modelSelection: draft.model,
    group,
    text: draft.text.trim(),
    title,
  });
}

export function LaunchFields({
  world,
  draft,
  disabled,
  messageLabel,
  messageHint,
  showSpace = true,
  autoFocusMessage = false,
}: {
  world: WorkWorld;
  draft: LaunchDraft;
  disabled: boolean;
  messageLabel: string;
  messageHint?: ReactNode;
  showSpace?: boolean;
  /** For a step inside an open dialog, where the dialog's own initial focus has already run. */
  autoFocusMessage?: boolean;
}) {
  const id = useId();
  const gt = useGT();
  const { ModelField } = world;
  return (
    <div className="flex flex-col gap-4">
      <Field label={messageLabel} htmlFor={`${id}-message`} hint={messageHint}>
        <Textarea
          id={`${id}-message`}
          rows={8}
          autoFocus={autoFocusMessage}
          value={draft.text}
          disabled={disabled}
          onChange={(event) => draft.setText(event.target.value)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={gt`Folder`} htmlFor={`${id}-project`}>
          <ProjectSelect
            id={`${id}-project`}
            projects={world.projects}
            value={draft.project}
            disabled={disabled}
            onChange={draft.setProjectKey}
          />
        </Field>
        <Field label={gt`Model`}>
          {draft.project !== null ? (
            <ModelField
              project={draft.project}
              value={draft.model}
              disabled={disabled}
              onChange={draft.setModel}
            />
          ) : (
            <p className="flex h-8 items-center text-xs text-muted-foreground">
              <T>Pick a folder first.</T>
            </p>
          )}
        </Field>
      </div>
      {showSpace && world.spaces.length > 0 ? (
        <Field
          label={gt`Project`}
          htmlFor={`${id}-space`}
          hint={
            draft.space !== null ? (
              <T>
                The thread joins the <Var>{draft.space.name}</Var> group.
              </T>
            ) : (
              <T>Optional. Pick one to file the thread under it.</T>
            )
          }
        >
          <SpaceSelect
            id={`${id}-space`}
            spaces={world.spaces}
            value={draft.space}
            disabled={disabled}
            onChange={draft.setSpaceId}
          />
        </Field>
      ) : null}
    </div>
  );
}

export type LinkState =
  | { readonly state: "linking" }
  | { readonly state: "linked" }
  | { readonly state: "failed"; readonly error: string };

/** After the thread started or the message went: what happened, the card link, and the way in. */
export function WorkDone({
  title,
  detail,
  link,
  onRetryLink,
}: {
  title: ReactNode;
  detail?: ReactNode;
  link: LinkState | null;
  onRetryLink?: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 motion-safe:animate-step-in">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-success/16 text-success">
          <CheckIcon aria-hidden className="size-3.5" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm font-medium text-foreground">{title}</p>
          {detail ? <p className="text-xs break-words text-muted-foreground">{detail}</p> : null}
        </div>
      </div>
      {/* Always mounted, so a screen reader hears linking turn into linked or failed. */}
      <div aria-live="polite" className="empty:hidden">
        {link === null ? null : link.state === "linking" ? (
          <p className="flex items-center gap-1.5 ps-7.5 text-xs text-muted-foreground">
            <Spinner aria-hidden size="xs" />
            <T>Linking the card to the thread…</T>
          </p>
        ) : link.state === "linked" ? (
          <p className="ps-7.5 text-xs text-muted-foreground">
            <T>The card now points at this thread.</T>
          </p>
        ) : (
          <div className="flex flex-col items-start gap-1.5 ps-7.5">
            <CardError>
              <T>
                Couldn't link the card: <Var>{link.error}</Var>
              </T>
            </CardError>
            {onRetryLink ? (
              <Button size="xs" variant="outline" onClick={onRetryLink}>
                <RotateCcwIcon aria-hidden />
                <T>Retry link</T>
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

export function OpenThreadButton({
  world,
  thread,
  onOpened,
}: {
  world: WorkWorld;
  thread: ScopedThreadRef;
  onOpened: () => void;
}) {
  return (
    <Button
      type="button"
      data-slot="dialog-action"
      // The confirm button it replaces unmounts; without this, focus falls to the page.
      autoFocus
      onClick={() => {
        world.openThread(thread);
        onOpened();
      }}
    >
      <ArrowUpRightIcon aria-hidden />
      <T>Open thread</T>
    </Button>
  );
}
