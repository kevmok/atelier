import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { BotIcon, ChevronDownIcon, MessagesSquareIcon, SquarePenIcon } from "lucide-react";
import { useId, useState } from "react";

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
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { useHandoffTip } from "../home/tips";
import { cardCommand, type CardCommand } from "../home/cardParts";
import { CardError } from "../NeedsYouCard";
import { withDraftText } from "../queue/draftEdits";
import { normalizeThreadId } from "../queue/links.logic";
import type { QueueCard } from "../queue/model";
import { ThreadPicker } from "../spaces/ThreadPicker";
import { PillButton } from "../ui";
import { linkCardToThread } from "./api";
import {
  Field,
  LaunchFields,
  launchDraft,
  OpenThreadButton,
  useDescribeQueueError,
  useLaunchDraft,
  WorkDone,
  type LinkState,
} from "./fields";
import { usePromptCopy } from "./prompts";
import { buildCardPrompt, type WorkVia } from "./work.logic";
import type { WorkWorld } from "./world";
import { WorkWorldGate } from "./WorkWorldGate";

type Mode = "new" | "existing";

interface Done {
  readonly thread: ScopedThreadRef;
  /** The existing thread's title; a new thread's title is still being generated. */
  readonly threadTitle: string | null;
  readonly text: string;
  readonly via: WorkVia;
}

/** Links the card once the work started, and can try again if the queue said no. */
function useCardLink(world: WorkWorld, card: QueueCard) {
  const describe = useDescribeQueueError();
  const [link, setLink] = useState<LinkState | null>(null);
  const run = async (done: Done) => {
    setLink({ state: "linking" });
    try {
      const next = await linkCardToThread(world.queue, {
        cardId: card.id,
        threadId: done.thread.threadId,
        text: done.text,
        via: done.via,
      });
      world.cardChanged(next);
      setLink({ state: "linked" });
    } catch (cause) {
      setLink({ state: "failed", error: describe(cause) });
    }
  };
  return { link, run };
}

function NewThreadBody({
  world,
  card,
  busy,
  draft,
}: {
  world: WorkWorld;
  card: QueueCard;
  busy: boolean;
  draft: ReturnType<typeof useLaunchDraft>;
}) {
  const gt = useGT();
  return (
    <LaunchFields
      world={world}
      draft={draft}
      disabled={busy}
      messageLabel={gt`First message`}
      messageHint={
        card.space_id !== null && draft.space === null ? (
          <T>
            Sent exactly as written. This card's project isn't loaded, so pick one if it matters.
          </T>
        ) : (
          <T>Sent exactly as written when you confirm.</T>
        )
      }
    />
  );
}

function ExistingThreadBody({
  world,
  thread,
  onPick,
  text,
  onText,
  busy,
}: {
  world: WorkWorld;
  thread: EnvironmentThreadShell | null;
  onPick: (thread: EnvironmentThreadShell | null) => void;
  text: string;
  onText: (text: string) => void;
  busy: boolean;
}) {
  const gt = useGT();
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <Field
        label={gt`Thread`}
        htmlFor={`${id}-thread`}
        hint={
          thread ? (
            <T>
              Goes to{" "}
              <span className="text-foreground">
                <Var>{thread.title}</Var>
              </span>
              , queued after its current run.
            </T>
          ) : (
            <T>Pick the thread that should take this on.</T>
          )
        }
      >
        <ThreadPicker
          inputId={`${id}-thread`}
          label={gt`Thread`}
          threads={world.threads}
          multiple={false}
          selected={new Set(thread ? [thread.id] : [])}
          onToggle={(picked) => onPick(thread?.id === picked.id ? null : picked)}
        />
      </Field>
      <Field
        label={gt`Message`}
        htmlFor={`${id}-message`}
        hint={<T>Sent exactly as written when you confirm.</T>}
      >
        <Textarea
          id={`${id}-message`}
          rows={7}
          value={text}
          disabled={busy}
          onChange={(event) => onText(event.target.value)}
        />
      </Field>
    </div>
  );
}

function CardWorkDialog({
  world,
  card,
  mode,
  open,
  onOpenChange,
  onClosed,
}: {
  world: WorkWorld;
  card: QueueCard;
  mode: Mode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
}) {
  const gt = useGT();
  const copy = usePromptCopy();
  const describe = useDescribeQueueError();
  const prompt = buildCardPrompt(withDraftText(card), copy.card);
  const draft = useLaunchDraft(world, { text: prompt, spaceId: card.space_id });
  const ownThreadId = card.thread_id === null ? null : normalizeThreadId(card.thread_id);
  const [thread, setThread] = useState<EnvironmentThreadShell | null>(
    () => world.threads.find((candidate) => candidate.id === ownThreadId) ?? null,
  );
  const [message, setMessage] = useState(prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const { link, run: runLink } = useCardLink(world, card);
  const handoffTip = useHandoffTip();

  const text = mode === "new" ? draft.text.trim() : message.trim();
  const ready = text !== "" && (mode === "new" ? draft.project !== null : thread !== null);

  // Confirm is a click, never Enter in a field: nothing reaches a thread without it.
  const confirm = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    let next: Done | null = null;
    if (mode === "new") {
      const result = await launchDraft(world, draft, card.title, describe);
      if (result.ok) next = { thread: result.ref, threadTitle: null, text, via: "new-thread" };
      else setError(result.error ?? gt`Couldn't start the thread.`);
    } else if (thread !== null) {
      const result = await world.send(thread, text);
      if (result.ok) {
        next = {
          thread: { environmentId: thread.environmentId, threadId: thread.id },
          threadTitle: thread.title,
          text,
          via: "existing-thread",
        };
      } else if (result.error !== null) setError(result.error);
    }
    setBusy(false);
    if (next === null) return;
    setDone(next);
    handoffTip(world.fixtures);
    void runLink(next);
  };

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
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {done !== null ? (
              done.via === "new-thread" ? (
                <T>Thread started</T>
              ) : (
                <T>Message sent</T>
              )
            ) : mode === "new" ? (
              <T>Start a thread</T>
            ) : (
              <T>Send to a thread</T>
            )}
          </DialogTitle>
          <DialogDescription>{card.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {done !== null ? (
            <WorkDone
              title={
                done.threadTitle === null ? (
                  <T>The new thread is working on it.</T>
                ) : (
                  <T>
                    Queued in <Var>{done.threadTitle}</Var>.
                  </T>
                )
              }
              link={link}
              onRetryLink={() => void runLink(done)}
            />
          ) : mode === "new" ? (
            <NewThreadBody world={world} card={card} busy={busy} draft={draft} />
          ) : (
            <ExistingThreadBody
              world={world}
              thread={thread}
              onPick={setThread}
              text={message}
              onText={setMessage}
              busy={busy}
            />
          )}
          {error !== null ? (
            <div className="pt-1">
              <CardError>{error}</CardError>
            </div>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {done !== null ? (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                <T>Close</T>
              </Button>
              <OpenThreadButton
                world={world}
                thread={done.thread}
                onOpened={() => onOpenChange(false)}
              />
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                <T>Cancel</T>
              </Button>
              {/* The label stays put while busy, so the button doesn't change width. */}
              <Button type="button" disabled={busy || !ready} onClick={() => void confirm()}>
                {busy ? <Spinner aria-hidden /> : <BotIcon aria-hidden />}
                {mode === "new" ? <T>Confirm and start thread</T> : <T>Confirm and send</T>}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * "Work on this" for a queue card: start a new thread from it, or hand it to a thread that
 * exists. Either way the user edits and confirms the exact message, and the card is linked to the
 * thread after. The dialog and its data mount only once a choice is made.
 */
export function CardWorkMenu({
  card,
  primary = false,
  command,
}: {
  card: QueueCard;
  /** Filled, when it is the card's main choice. */
  primary?: boolean;
  /** Marks the trigger for Home's shortcuts, when it is the card's main action. */
  command?: CardCommand | undefined;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [open, setOpen] = useState(false);
  const choose = (next: Mode) => {
    setMode(next);
    setOpen(true);
  };
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <PillButton
              variant={primary ? "primary" : "default"}
              icon={<BotIcon aria-hidden />}
              {...(command === undefined ? {} : cardCommand(command))}
            />
          }
        >
          <T>Work on this</T>
          <ChevronDownIcon aria-hidden className="opacity-60" />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuItem onClick={() => choose("new")}>
            <SquarePenIcon aria-hidden />
            <T>Start a new thread…</T>
          </MenuItem>
          <MenuItem onClick={() => choose("existing")}>
            <MessagesSquareIcon aria-hidden />
            <T>Send to a thread…</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      {mode !== null ? (
        <WorkWorldGate
          render={(world) => (
            <CardWorkDialog
              // A new choice starts a fresh draft from the card.
              key={mode}
              world={world}
              card={card}
              mode={mode}
              open={open}
              onOpenChange={setOpen}
              onClosed={() => setMode(null)}
            />
          )}
        />
      ) : null}
    </>
  );
}
