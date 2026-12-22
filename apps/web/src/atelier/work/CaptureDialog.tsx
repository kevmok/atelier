import { hasIntegration } from "../config";
import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ArrowLeftIcon, BotIcon, InboxIcon, ListTodoIcon } from "lucide-react";
import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { randomUUID } from "../../lib/utils";
import { CardError } from "../NeedsYouCard";
import {
  Field,
  LaunchFields,
  launchDraft,
  OpenThreadButton,
  SpaceSelect,
  useDescribeQueueError,
  useLaunchDraft,
  WorkDone,
} from "./fields";
import { usePromptCopy } from "./prompts";
import {
  buildCapturePrompt,
  buildLinearPrompt,
  captureCardBody,
  DEFAULT_LINEAR_TEAM,
  deriveTitle,
  linearFieldsReady,
  workspaceProject,
} from "./work.logic";
import type { WorkWorld } from "./world";
import { WorkWorldGate } from "./WorkWorldGate";

type Step = "compose" | "thread" | "linear";

interface CaptureState {
  readonly text: string;
  readonly spaceId: string | null;
}

export interface CaptureDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** After the close animation; unmount the dialog here. */
  readonly onClosed: () => void;
  /** The task was queued or a thread started, so the text that opened it can go. */
  readonly onCaptured?: () => void;
  readonly initialText: string;
  readonly initialSpaceId: string | null;
}

function StepFooter({
  onBack,
  busy,
  children,
}: {
  onBack: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  return (
    <DialogFooter>
      <Button type="button" variant="ghost" className="sm:me-auto" disabled={busy} onClick={onBack}>
        <ArrowLeftIcon aria-hidden />
        <T>Back</T>
      </Button>
      {children}
    </DialogFooter>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error === null ? null : (
    <div className="pt-1">
      <CardError>{error}</CardError>
    </div>
  );
}

function ComposeStep({
  world,
  capture,
  onChange,
  onThread,
  onLinear,
  onQueued,
  busy,
  setBusy,
}: {
  world: WorkWorld;
  capture: CaptureState;
  onChange: (next: CaptureState) => void;
  onThread: () => void;
  onLinear: () => void;
  onQueued: () => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  const describe = useDescribeQueueError();
  const [error, setError] = useState<string | null>(null);
  const space = world.spaces.find((candidate) => candidate.id === capture.spaceId) ?? null;
  const empty = capture.text.trim() === "";

  // Queuing writes only to the user's own queue, so it is the form's submit (and Cmd+Enter).
  const queue = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || empty) return;
    setBusy(true);
    setError(null);
    // No `finally`: React Compiler can't lower it yet.
    try {
      const card = await world.queue.createCard(
        captureCardBody({
          text: capture.text,
          spaceId: space?.id ?? null,
          captureId: randomUUID(),
        }),
      );
      setBusy(false);
      world.cardChanged(card);
      toastManager.add({
        type: "success",
        title: gt`Added to your queue`,
        description: card.title,
      });
      onQueued();
    } catch (cause) {
      setBusy(false);
      setError(describe(cause));
    }
  };

  const submitOnModEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <form className="flex min-h-0 flex-col" onSubmit={(event) => void queue(event)}>
      <DialogHeader>
        <DialogTitle>
          <T>Capture a task</T>
        </DialogTitle>
        <DialogDescription>
          {hasIntegration("linear") ? (
            <T>Write it down, then start a thread on it, queue it, or track it in Linear.</T>
          ) : (
            <T>Write it down, then start a thread on it or add it to your queue.</T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <Field label={gt`Task`} htmlFor={`${id}-task`}>
            <Textarea
              id={`${id}-task`}
              autoFocus
              rows={4}
              disabled={busy}
              placeholder={gt`Send the release outline before Friday`}
              value={capture.text}
              onChange={(event) => onChange({ ...capture, text: event.target.value })}
              onKeyDown={submitOnModEnter}
            />
          </Field>
          {world.spaces.length > 0 ? (
            <Field
              label={gt`Project`}
              htmlFor={`${id}-space`}
              hint={<T>Optional. A queued card or a new thread files under it.</T>}
            >
              <SpaceSelect
                id={`${id}-space`}
                spaces={world.spaces}
                value={space}
                disabled={busy}
                onChange={(spaceId) => onChange({ ...capture, spaceId })}
              />
            </Field>
          ) : null}
          <ErrorLine error={error} />
        </div>
      </DialogPanel>
      <DialogFooter>
        {hasIntegration("linear") ? (
          <Button
            type="button"
            variant="ghost"
            className="sm:me-auto"
            disabled={busy || empty}
            onClick={onLinear}
          >
            <ListTodoIcon aria-hidden />
            <T>Track in Linear…</T>
          </Button>
        ) : null}
        <Button type="button" variant="outline" disabled={busy || empty} onClick={onThread}>
          <BotIcon aria-hidden />
          <T>Start a thread…</T>
        </Button>
        <Button type="submit" disabled={busy || empty}>
          {busy ? <Spinner aria-hidden /> : <InboxIcon aria-hidden />}
          <T>Add to my queue</T>
        </Button>
      </DialogFooter>
    </form>
  );
}

function ThreadStep({
  world,
  capture,
  onBack,
  onStarted,
  busy,
  setBusy,
}: {
  world: WorkWorld;
  capture: CaptureState;
  onBack: () => void;
  onStarted: (thread: ScopedThreadRef) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const gt = useGT();
  const copy = usePromptCopy();
  const describe = useDescribeQueueError();
  const draft = useLaunchDraft(world, {
    text: buildCapturePrompt(capture.text, copy.card),
    spaceId: capture.spaceId,
  });
  const [error, setError] = useState<string | null>(null);
  const ready = draft.text.trim() !== "" && draft.project !== null;
  // Confirm is a click, never Enter in a field: nothing reaches a thread without it.
  const confirm = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    const result = await launchDraft(world, draft, deriveTitle(capture.text), describe);
    setBusy(false);
    if (result.ok) onStarted(result.ref);
    else setError(result.error ?? gt`Couldn't start the thread.`);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Start a thread</T>
        </DialogTitle>
        <DialogDescription>
          <T>Check the first message and where it runs. Nothing is sent until you confirm.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <LaunchFields
          world={world}
          draft={draft}
          disabled={busy}
          messageLabel={gt`First message`}
          messageHint={<T>Sent exactly as written.</T>}
          autoFocusMessage
        />
        <ErrorLine error={error} />
      </DialogPanel>
      <StepFooter onBack={onBack} busy={busy}>
        <Button type="button" disabled={busy || !ready} onClick={() => void confirm()}>
          {busy ? <Spinner aria-hidden /> : <BotIcon aria-hidden />}
          <T>Confirm and start thread</T>
        </Button>
      </StepFooter>
    </>
  );
}

function LinearStep({
  world,
  capture,
  onBack,
  onStarted,
  busy,
  setBusy,
}: {
  world: WorkWorld;
  capture: CaptureState;
  onBack: () => void;
  onStarted: (thread: ScopedThreadRef) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  const copy = usePromptCopy();
  const [team, setTeam] = useState(DEFAULT_LINEAR_TEAM);
  const [title, setTitle] = useState(() => deriveTitle(capture.text));
  const [description, setDescription] = useState(capture.text.trim());
  const [model, setModel] = useState<ModelSelection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const project = workspaceProject(world.projects, undefined, world.primaryEnvironmentId);
  const fields = { team, title, description };
  const ready = linearFieldsReady(fields) && project !== null;
  const prompt = buildLinearPrompt(fields, copy.linear);
  const { ModelField } = world;

  // Confirm is a click, never Enter in a field: the issue is filed only after it.
  const confirm = async () => {
    if (busy || !ready || project === null) return;
    setBusy(true);
    setError(null);
    const result = await world.launch({
      project,
      modelSelection: model,
      group: null,
      text: prompt,
      title: gt`Linear: ${{ title: title.trim() }}`,
    });
    setBusy(false);
    if (result.ok) onStarted(result.ref);
    else setError(result.error ?? gt`Couldn't start the thread.`);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Track in Linear</T>
        </DialogTitle>
        <DialogDescription>
          {project ? (
            <T>
              A short thread in <Var>{project.title}</Var> files the issue with these fields and
              replies with its ID. Nothing goes to Linear from here.
            </T>
          ) : (
            <T>Open your configured Atelier workspace in T3 to file the issue.</T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <Field label={gt`Team`} htmlFor={`${id}-team`}>
              <Input
                id={`${id}-team`}
                value={team}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setTeam(event.target.value)}
              />
            </Field>
            <Field label={gt`Title`} htmlFor={`${id}-title`}>
              <Input
                id={`${id}-title`}
                // The step's own buttons unmount on the way in, so focus starts here.
                autoFocus
                value={title}
                disabled={busy}
                maxLength={255}
                onChange={(event) => setTitle(event.target.value.replace(/\r?\n/g, " "))}
              />
            </Field>
          </div>
          <Field label={gt`Description`} htmlFor={`${id}-description`}>
            <Textarea
              id={`${id}-description`}
              rows={4}
              value={description}
              disabled={busy}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <Field label={gt`Assignee`}>
              <p className="flex h-8 items-center text-sm text-muted-foreground">
                <T>
                  <span className="sr-only">Assignee: </span>You
                </T>
              </p>
            </Field>
            <Field label={gt`Model`}>
              {project !== null ? (
                <ModelField project={project} value={model} disabled={busy} onChange={setModel} />
              ) : null}
            </Field>
          </div>
          <Field
            label={gt`The thread's first message`}
            hint={<T>This exact text is sent when you confirm.</T>}
          >
            {/* It scrolls, so it takes focus: the keyboard can read all of it before confirming. */}
            <pre
              role="region"
              tabIndex={0}
              aria-label={gt`The thread's first message`}
              className="max-h-48 overflow-y-auto rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-xs/5 break-words whitespace-pre-wrap text-muted-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/24 focus-visible:ring-inset"
            >
              {prompt}
            </pre>
          </Field>
          <ErrorLine error={error} />
        </div>
      </DialogPanel>
      <StepFooter onBack={onBack} busy={busy}>
        <Button type="button" disabled={busy || !ready} onClick={() => void confirm()}>
          {busy ? <Spinner aria-hidden /> : <ListTodoIcon aria-hidden />}
          <T>Confirm and start thread</T>
        </Button>
      </StepFooter>
    </>
  );
}

function CaptureDialogView({
  world,
  open,
  onOpenChange,
  onClosed,
  onCaptured,
  initialText,
  initialSpaceId,
}: CaptureDialogProps & { readonly world: WorkWorld }) {
  const [capture, setCapture] = useState<CaptureState>({
    text: initialText,
    spaceId: initialSpaceId,
  });
  const [step, setStep] = useState<Step>("compose");
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState<{
    readonly thread: ScopedThreadRef;
    readonly kind: "thread" | "linear";
  } | null>(null);
  const close = () => onOpenChange(false);
  const start = (kind: "thread" | "linear") => (thread: ScopedThreadRef) => {
    setStarted({ thread, kind });
    onCaptured?.();
  };

  let body: ReactNode;
  if (started !== null) {
    body = (
      <>
        <DialogHeader>
          <DialogTitle>
            <T>Thread started</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <WorkDone
            title={
              started.kind === "linear" ? (
                <T>The thread is filing the issue.</T>
              ) : (
                <T>The new thread is working on it.</T>
              )
            }
            detail={
              started.kind === "linear" ? <T>It replies with the issue ID when it's done.</T> : null
            }
            link={null}
          />
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            <T>Close</T>
          </Button>
          <OpenThreadButton world={world} thread={started.thread} onOpened={close} />
        </DialogFooter>
      </>
    );
  } else if (step === "thread") {
    body = (
      <ThreadStep
        world={world}
        capture={capture}
        onBack={() => setStep("compose")}
        onStarted={start("thread")}
        busy={busy}
        setBusy={setBusy}
      />
    );
  } else if (step === "linear") {
    body = (
      <LinearStep
        world={world}
        capture={capture}
        onBack={() => setStep("compose")}
        onStarted={start("linear")}
        busy={busy}
        setBusy={setBusy}
      />
    );
  } else {
    body = (
      <ComposeStep
        world={world}
        capture={capture}
        onChange={setCapture}
        onThread={() => setStep("thread")}
        onLinear={() => setStep("linear")}
        onQueued={() => {
          onCaptured?.();
          close();
        }}
        busy={busy}
        setBusy={setBusy}
      />
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClosed();
      }}
    >
      {/* One width for every step, so moving between them doesn't resize the dialog. */}
      <DialogPopup className="sm:max-w-xl">{body}</DialogPopup>
    </Dialog>
  );
}

/**
 * Quick capture: a task in the user's words, an optional Space, then one of three ways forward. A
 * thread (to do it now or to file a Linear issue) starts only after the user confirms its exact
 * message; queuing writes a card to the user's queue.
 */
export function CaptureDialog(props: CaptureDialogProps) {
  return <WorkWorldGate render={(world) => <CaptureDialogView world={world} {...props} />} />;
}
