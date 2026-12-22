import { profile } from "../profile";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  CalendarCheckIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleSlashIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileIcon,
  HashIcon,
  LinkIcon,
  ListTodoIcon,
  MessageCircleQuestionIcon,
  MessageSquareReplyIcon,
  MessagesSquareIcon,
  PauseIcon,
  PlayIcon,
  SendHorizontalIcon,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { Textarea } from "../../components/ui/textarea";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useNowMinute } from "../../hooks/useNowMinute";
import { observeResize } from "../../lib/observeResize";
import { cn } from "~/lib/utils";
import { PlanTools } from "../home/DayPlan";
import {
  hasDraft,
  queueCrumbKind,
  queuePanel,
  queuePrimary,
  spaceForCard,
} from "../home/cardMeta.logic";
import {
  CARD_ANCHOR_CLASS,
  CardGlyph,
  cardCommand,
  DoneAction,
  ReplyField,
  ReplyPill,
  SnoozeAction,
  useCardSpaces,
  useReplyDisclosure,
} from "../home/cardParts";
import type { CardActionResult } from "../NeedsYouCard";
import { CardError, CrumbParts, OpenChatPill } from "../NeedsYouCard";
import {
  CardShell,
  ClampedText,
  Crumb,
  IconAction,
  InsetPanel,
  MORE_CLASS,
  PillButton,
} from "../ui";
import { CardWorkMenu } from "../work/CardWorkMenu";
import { agentVerb, type AgentVerb } from "./card.logic";
import { draftText, useDraftEdits } from "./draftEdits";
import {
  classifySourceLink,
  firstSlackLink,
  normalizeThreadId,
  sourceChipLinks,
  type SourceLink,
} from "./links.logic";
import { DISMISS_REASONS, type DismissReason, type QueueCard, type QueueCardKind } from "./model";
import {
  defaultSpot,
  draftTarget,
  namesMessage,
  useSlackPlace,
  type SlackApp,
  type SlackPlace,
  type SlackSpot,
} from "./slack";
import { centralDate, describeDeadline, type DeadlineInfo } from "./time.logic";

export interface QueueThreadInfo {
  readonly title: string;
}

/** Where a card's links and threads go, so fixtures and tests can stand in for the app. */
export interface QueueCardEnv {
  /** Opens Slack links in the app and sends drafts; null when this computer has no helper. */
  readonly slack: SlackApp | null;
  readonly lookupThread: (threadId: string) => QueueThreadInfo | null;
  readonly openThread: (threadId: string) => void;
  readonly openLink: (link: SourceLink) => void;
}

/** Where a draft goes, as the user saw it on the button. */
export interface SlackTarget {
  readonly url: string;
  readonly spot: SlackSpot;
  readonly name: string | null;
}

/** What a card's buttons do. Removing actions are optimistic and offer Undo (QueueCardList). */
export interface QueueCardActions {
  readonly done: (card: QueueCard) => void;
  readonly snooze: (card: QueueCard, until: string) => void;
  readonly dismiss: (card: QueueCard, reason: DismissReason, note: string | null) => void;
  /** A date (YYYY-MM-DD) or null for none. The card stays, so this only offers Undo. */
  readonly due: (card: QueueCard, deadline: string | null) => void;
  /** Out of the way until the user brings it back. */
  readonly hold: (card: QueueCard) => void;
  readonly resume: (card: QueueCard) => void;
  /** The user's answer to "did you agree to this?". */
  readonly answerPromise: (card: QueueCard, answer: "yes" | "hold" | "no") => void;
  /** Puts a card an agent closed back on the list. */
  readonly reopen: (card: QueueCard) => void;
  /** Shows and saves the user's words. `base` is the agent's draft they started from. */
  readonly editDraft: (card: QueueCard, text: string, base: string | null) => void;
  /** Back to the agent's draft, with Undo. */
  readonly resetDraft: (card: QueueCard) => void;
  readonly draftCopied: (card: QueueCard, text: string) => void;
  /** Posts the draft in Slack as the user after a few seconds to undo, then marks the card done. */
  readonly sendDraft: (card: QueueCard, text: string, to: SlackTarget) => void;
  readonly instruct: (card: QueueCard, threadId: string, text: string) => Promise<CardActionResult>;
}

export function QueueKindIcon({ kind, className }: { kind: QueueCardKind; className?: string }) {
  switch (kind) {
    case "unsent_draft":
      return <MessageSquareReplyIcon aria-hidden className={cn(className, "text-info")} />;
    case "ask":
      return <MessageCircleQuestionIcon aria-hidden className={cn(className, "text-info")} />;
    case "action":
      return <ListTodoIcon aria-hidden className={cn(className, "text-muted-foreground")} />;
    case "meeting_followup":
      return <CalendarCheckIcon aria-hidden className={cn(className, "text-muted-foreground")} />;
  }
}

/** The kind in words, the first part of the crumb's state. */
function KindLabel({ card }: { card: QueueCard }) {
  const gt = useGT();
  switch (queueCrumbKind(card.kind)) {
    case "draft":
      return hasDraft(card)
        ? gt({ context: "decision card kind" })`Draft ready`
        : gt({ context: "decision card kind" })`Draft reply`;
    case "decision":
      return gt({ context: "decision card kind" })`Decision`;
    case "action":
      return gt({ context: "decision card kind" })`To do`;
    case "meeting":
      return gt({ context: "decision card kind" })`Meeting follow-up`;
  }
}

function useDeadlineLabel() {
  const gt = useGT();
  return (info: DeadlineInfo): string => {
    const time = info.time;
    let when: string;
    switch (info.day) {
      case "today":
        when = time ? gt`today ${{ time }}` : gt`today`;
        break;
      case "tomorrow":
        when = time ? gt`tomorrow ${{ time }}` : gt`tomorrow`;
        break;
      case "yesterday":
        when = time ? gt`yesterday ${{ time }}` : gt`yesterday`;
        break;
      default:
        when = time ? `${info.dayName} ${time}` : info.dayName;
    }
    return info.overdue ? gt`overdue · ${{ when }}` : gt`due ${{ when }}`;
  };
}

/** "due today 11:59pm" in the crumb; colored only when it is close or missed. */
export function DeadlinePart({ deadline, now }: { deadline: string; now?: string }) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const label = useDeadlineLabel();
  const info = describeDeadline(deadline, Date.parse(now ?? `${nowMinute}:00.000Z`));
  if (info === null) return null;
  const when = label(info);
  return (
    <span
      className={cn(
        info.overdue
          ? "text-destructive-foreground"
          : info.soon
            ? "text-warning-foreground"
            : undefined,
      )}
    >
      <span aria-hidden>{when}</span>
      <span className="sr-only">{gt`${{ when }}, ${{ zone: profile.timeZone }}`}</span>
    </span>
  );
}

function SourceIcon({ link }: { link: SourceLink }) {
  switch (link.type) {
    case "slack":
      return <HashIcon aria-hidden />;
    case "linear":
      return <ListTodoIcon aria-hidden />;
    case "t3":
      return <MessagesSquareIcon aria-hidden />;
    case "file":
      return <FileIcon aria-hidden />;
    case "url":
      return <LinkIcon aria-hidden />;
  }
}

const SOURCE_CLASS =
  "inline-flex max-w-64 items-center gap-1 rounded-sm text-sm [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:opacity-70";

/** Where the card came from, as quiet text links. */
export function SourceLinks({
  links,
  env,
  className,
}: {
  links: ReadonlyArray<SourceLink>;
  env: Pick<QueueCardEnv, "lookupThread" | "openLink">;
  className?: string;
}) {
  const gt = useGT();
  const text = (link: SourceLink) => {
    if (link.type === "t3") {
      const threadTitle =
        link.open.via === "thread" ? env.lookupThread(link.open.threadId)?.title : null;
      return threadTitle ?? gt`T3 thread`;
    }
    if (link.label) return link.label;
    if (link.type === "slack") return gt({ context: "product name" })`Slack`;
    if (link.type === "linear") return gt({ context: "product name" })`Linear`;
    return link.raw;
  };
  return (
    <ul
      aria-label={gt`Sources`}
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className ?? "justify-end")}
    >
      {links.map((link) => {
        const label = text(link);
        const openable =
          link.open.via !== "none" &&
          (link.open.via !== "thread" || env.lookupThread(link.open.threadId) !== null);
        return (
          <li key={link.raw} className="min-w-0 list-none">
            {openable ? (
              <button
                type="button"
                className={cn(
                  SOURCE_CLASS,
                  "cursor-pointer text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
                )}
                onClick={() => env.openLink(link)}
              >
                <SourceIcon link={link} />
                <span className="truncate">{label}</span>
              </button>
            ) : (
              <span className={cn(SOURCE_CLASS, "text-muted-foreground/70")}>
                <SourceIcon link={link} />
                <span className="truncate">{label}</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const TEXT_BUTTON_CLASS =
  "min-h-7 rounded-sm underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none pointer-coarse:min-h-11";

/** Lines of a draft shown before "More"; the field's `max-h-[3lh]` says the same in CSS. */
const DRAFT_LINES = 3;

/**
 * The draft's field: three lines, then "More" over a fade, like ClampedText. More, a click in the
 * text or tabbing in opens the whole draft, so editing never happens in a three-line window.
 * Measured on resize, so More shows only when the draft is longer than three lines.
 */
function DraftField({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const measure = (node: HTMLTextAreaElement | null) => {
    if (node === null) return;
    // scrollHeight is the text's full height, clamped or not.
    const update = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
      setLong(node.scrollHeight > lineHeight * DRAFT_LINES + 1);
    };
    update();
    return observeResize(node, update);
  };
  return (
    <div className="relative flex flex-col">
      <textarea
        ref={measure}
        value={value}
        aria-label={label}
        data-card-draft=""
        onFocus={() => setOpen(true)}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={cn(
          "block w-full resize-none bg-transparent p-0 text-foreground outline-none field-sizing-content wrap-anywhere",
          !open && "max-h-[3lh] overflow-hidden",
        )}
      />
      {/* One button for both, so focus stays on it when More turns into Less. */}
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          className={cn(
            MORE_CLASS,
            open
              ? "mt-1 self-end"
              : "absolute end-0 bottom-0 bg-linear-to-r from-transparent via-inset via-35% to-inset ps-10",
          )}
          onClick={() => setOpen(!open)}
        >
          {open ? <T>Less</T> : <T>More</T>}
        </button>
      ) : null}
    </div>
  );
}

/** Send, saying where it goes, with the other place in the same conversation under the arrow. */
function SendButton({
  place,
  url,
  disabled,
  onSend,
}: {
  place: SlackPlace;
  url: string;
  disabled: boolean;
  onSend: (spot: SlackSpot) => void;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState<SlackSpot | null>(null);
  const spot = picked ?? defaultSpot(place, url);
  const { name } = place;
  const reply = name ? gt`Reply in ${{ name }}` : gt`Reply in the Slack thread`;
  const message = name ? gt`Send to ${{ name }}` : gt`Send in Slack`;
  return (
    <div className="flex max-w-full min-w-0 items-center">
      <PillButton
        variant="primary"
        disabled={disabled}
        className={cn("min-w-0 shrink", namesMessage(url) && "rounded-e-none pe-2.5")}
        icon={<SendHorizontalIcon aria-hidden />}
        onClick={() => onSend(spot)}
      >
        <span className="truncate">{spot === "thread" ? reply : message}</span>
      </PillButton>
      {namesMessage(url) ? (
        <Menu>
          <MenuTrigger
            disabled={disabled}
            render={
              <PillButton
                variant="primary"
                aria-label={gt`Where to send it`}
                className="rounded-s-none border-s border-background/25 px-1.5"
              />
            }
          >
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuItem onClick={() => setPicked("thread")}>
              <T>Reply in the thread</T>
            </MenuItem>
            <MenuItem onClick={() => setPicked("message")}>
              <T>Send as a new message</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

/**
 * A draft reply: the editable text in the inset panel, then the row with Copy draft filled and
 * Open in Slack beside it. Copying the same text twice is one decision, so it logs once.
 */
function DraftSection({
  card,
  slackLink,
  slack,
  actions,
  onOpenSlack,
  sources,
  trailing,
}: {
  card: QueueCard;
  slackLink: SourceLink | null;
  slack: SlackApp | null;
  actions: QueueCardActions;
  onOpenSlack: (link: SourceLink) => void;
  /** Source links, at the row's end, where every card shows them. */
  sources: ReactNode;
  /** The rest of the card's row (Work on this, Reply, Open chat). */
  trailing: ReactNode;
}) {
  const gt = useGT();
  const edit = useDraftEdits((edits) => edits[card.id]);
  const text = draftText(card, edit);
  const edited = text !== (card.draft ?? "");
  const saved = card.user_draft === null ? card.draft : card.user_draft_base;
  const base = edit === undefined ? saved : edit.base;
  const url = draftTarget(card);
  const place = useSlackPlace(slack, url);
  // An agent rewrote the draft after the user changed it. Theirs stays until they choose.
  const newer = edited && base !== card.draft;
  const [copyFailed, setCopyFailed] = useState(false);
  const [loggedText, setLoggedText] = useState<string | null>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<string>({
    onCopy: (copied) => {
      setCopyFailed(false);
      if (copied === loggedText) return;
      setLoggedText(copied);
      actions.draftCopied(card, copied);
    },
    onError: () => setCopyFailed(true),
  });
  return (
    <>
      <InsetPanel
        className="transition-colors duration-150 has-[textarea:focus]:border-ring/60"
        label={
          <>
            <T>Draft</T>
            {edited ? (
              <span className="font-normal">
                {edit?.failed ? (
                  <T>· edited, not saved</T>
                ) : edit !== undefined ? (
                  <T>· edited</T>
                ) : (
                  <T>· edited and saved</T>
                )}
              </span>
            ) : null}
          </>
        }
      >
        <DraftField
          value={text}
          label={
            card.kind === "unsent_draft"
              ? gt`Draft reply for ${{ title: card.title }}`
              : gt`Draft for ${{ title: card.title }}`
          }
          onChange={(value) => actions.editDraft(card, value, base)}
        />
      </InsetPanel>
      {edited ? (
        <div className="-mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {newer ? (
            <span className="text-foreground">
              <T>There is a newer draft.</T>
            </span>
          ) : null}
          <button
            type="button"
            className={TEXT_BUTTON_CLASS}
            onClick={() => actions.resetDraft(card)}
          >
            {newer ? <T>Use the new one</T> : <T>Undo my changes</T>}
          </button>
          {newer ? (
            <button
              type="button"
              className={TEXT_BUTTON_CLASS}
              onClick={() => actions.editDraft(card, text, card.draft)}
            >
              <T>Keep mine</T>
            </button>
          ) : null}
        </div>
      ) : null}
      {copyFailed ? (
        <CardError>
          <T>Couldn't copy the draft. Select the text and copy it by hand.</T>
        </CardError>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {place !== null && url !== null ? (
          <SendButton
            place={place}
            url={url}
            disabled={text.trim().length === 0}
            onSend={(spot) => actions.sendDraft(card, text, { url, spot, name: place.name })}
          />
        ) : null}
        <PillButton
          variant={place === null ? "primary" : "default"}
          disabled={profile.demo || text.trim().length === 0}
          icon={isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
          onClick={() => copyToClipboard(text, text)}
          {...cardCommand("copy")}
        >
          {profile.demo ? (
            <T>Copy disabled in demo</T>
          ) : isCopied ? (
            <T>Copied</T>
          ) : (
            <T>Copy draft</T>
          )}
        </PillButton>
        {slackLink !== null ? (
          <PillButton
            icon={<ExternalLinkIcon aria-hidden />}
            onClick={() => onOpenSlack(slackLink)}
          >
            <T>Open in Slack</T>
          </PillButton>
        ) : null}
        {trailing}
        {sources}
      </div>
    </>
  );
}

function useAgentInstruction() {
  const gt = useGT();
  return (card: QueueCard, verb: AgentVerb): string => {
    const title = card.title;
    const ask =
      verb === "prepare"
        ? gt`Please prepare this: ${{ title }}`
        : verb === "write"
          ? gt`Please write a first draft: ${{ title }}`
          : verb === "review"
            ? gt`Please review this and tell me what needs my attention: ${{ title }}`
            : verb === "update"
              ? gt`Please make this update: ${{ title }}`
              : gt`Please draft this for me to send: ${{ title }}`;
    const parts = [ask];
    if (card.body) parts.push(card.body);
    if (card.source_links.length > 0) {
      parts.push([gt`Sources:`, ...card.source_links.map((link) => `- ${link}`)].join("\n"));
    }
    parts.push(
      gt`From my Atelier queue. Draft messages here and wait for my approval before posting or sending them.`,
    );
    return parts.join("\n\n");
  };
}

function SendToThread({
  threadTitle,
  initialText,
  onCancel,
  onSend,
}: {
  threadTitle: string;
  initialText: string;
  onCancel: () => void;
  onSend: (text: string) => Promise<CardActionResult>;
}) {
  const gt = useGT();
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    const result = await onSend(text.trim());
    setBusy(false);
    if (!result.ok && result.error !== null) setError(result.error);
  };
  return (
    <InsetPanel
      icon={<BotIcon aria-hidden />}
      label={
        <T>
          To <Var>{threadTitle}</Var>, queued after its current run
        </T>
      }
    >
      <Textarea
        size="sm"
        value={text}
        aria-label={gt`Instruction for ${{ title: threadTitle }}`}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <div className="flex items-center justify-end gap-2 pt-1">
        <PillButton disabled={busy} onClick={onCancel}>
          <T>Cancel</T>
        </PillButton>
        <PillButton
          variant="primary"
          disabled={busy || text.trim().length === 0}
          onClick={() => void send()}
        >
          {busy ? <T>Sending…</T> : <T>Confirm and send</T>}
        </PillButton>
      </div>
      {error !== null ? <CardError>{error}</CardError> : null}
    </InsetPanel>
  );
}

function DismissAction({
  onDismiss,
}: {
  onDismiss: (reason: DismissReason, note: string | null) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const reasonLabel = (reason: DismissReason): string => {
    switch (reason) {
      case "already_handled":
        return gt({ context: "reason to dismiss a decision card" })`Already handled`;
      case "stale":
        return gt({ context: "reason to dismiss a decision card" })`Stale`;
      case "not_relevant":
        return gt({ context: "reason to dismiss a decision card" })`Not relevant`;
      case "wrong_context":
        return gt({ context: "reason to dismiss a decision card" })`Wrong context`;
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <IconAction
            label={gt`Dismiss`}
            icon={<CircleSlashIcon className="size-4" />}
            {...cardCommand("dismiss")}
          />
        }
      >
        <CircleSlashIcon className="size-4" />
      </PopoverTrigger>
      <PopoverPopup align="end" padding="compact" width="sm">
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-medium text-foreground">
              <T>Why dismiss it?</T>
            </p>
            <p className="text-xs text-muted-foreground">
              <T>Cards like this rank lower next time.</T>
            </p>
          </div>
          <Input
            size="sm"
            value={note}
            aria-label={gt`Dismiss note`}
            placeholder={gt`Note (optional)`}
            onChange={(event) => setNote(event.currentTarget.value)}
          />
          <div className="flex flex-col gap-0.5">
            {DISMISS_REASONS.map((reason) => (
              <Button
                key={reason}
                size="xs"
                variant="ghost"
                className="justify-start"
                onClick={() => {
                  // Closed first, so the popover leaves with the card instead of after it.
                  setOpen(false);
                  onDismiss(reason, note.trim() || null);
                }}
              >
                {reasonLabel(reason)}
              </Button>
            ))}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Sets, moves or removes the card's date. */
function DueTool({
  deadline,
  onDue,
}: {
  deadline: string | null;
  onDue: (deadline: string | null) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const today = centralDate(Date.parse(`${useNowMinute()}:00.000Z`));
  const change = (next: string | null) => {
    setOpen(false);
    setDate("");
    onDue(next);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="inline-flex min-h-7 items-center pointer-coarse:min-h-11">
        <CalendarIcon aria-hidden className="me-1 size-3.5 shrink-0" />
        {deadline === null ? <T>Set due date</T> : <T>Change due date</T>}
      </PopoverTrigger>
      <PopoverPopup align="start" padding="compact" width="sm">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (date >= today) change(date);
          }}
        >
          <label className="text-sm">
            <T>Due</T>
            <Input
              type="date"
              min={today}
              required
              value={date}
              onChange={(event) => setDate(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={date < today}>
              {gt`Save`}
            </Button>
            {deadline !== null ? (
              <Button type="button" size="sm" variant="ghost-muted" onClick={() => change(null)}>
                <T>Remove date</T>
              </Button>
            ) : null}
          </div>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

/** How long a card takes to fold away after Done, Snooze or Dismiss. */
const EXIT_MS = 200;

/**
 * Folds the card away, then runs the removing action. The action still runs if the card unmounts
 * first: the user already decided. Reduced motion skips the fold.
 */
function useCardExit() {
  const [leaving, setLeaving] = useState(false);
  const leave = (remove: () => void) => {
    if (leaving) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      remove();
      return;
    }
    setLeaving(true);
    window.setTimeout(remove, EXIT_MS);
  };
  return { leaving, leave };
}

export function QueueCardView({
  card,
  env,
  actions,
  anchorId,
}: {
  card: QueueCard;
  env: QueueCardEnv;
  actions: QueueCardActions;
  /** DOM id, so Home's index can scroll to the card. */
  anchorId?: string | undefined;
}) {
  const gt = useGT();
  const spaces = useCardSpaces();
  const instruction = useAgentInstruction();
  const { leaving, leave } = useCardExit();
  const [confirming, setConfirming] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { open: replyOpen, inputRef: replyRef, openReply, closeReply } = useReplyDisclosure();
  const [reply, setReply] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const threadId = card.thread_id === null ? null : normalizeThreadId(card.thread_id);
  const thread = threadId === null ? null : env.lookupThread(threadId);
  const verb = agentVerb(card);
  const links = sourceChipLinks(card.source_links);
  const slackLink =
    firstSlackLink(links) ?? (card.send_to === null ? null : classifySourceLink(card.send_to));
  const space = spaceForCard(card, spaces);
  const panel = queuePanel(card);
  const [expanded, setExpanded] = useState(false);
  const compact = card.kind === "action" && card.urgency !== "urgent" && card.urgency !== "high";
  // A draft's "Open in Slack" pill already covers its Slack link.
  const listed = panel.type === "draft" ? links.filter((link) => link !== slackLink) : links;
  // At the end of the action row, pushed right; they wrap under the buttons when space runs out.
  const sources =
    listed.length > 0 ? (
      <div className="ms-auto min-w-0 ps-2">
        <SourceLinks links={listed} env={env} />
      </div>
    ) : null;
  const canSendToThread = verb !== null && thread !== null;
  const primary = queuePrimary({ card, canSendToThread });

  const crumbParts: { key: string; node: ReactNode }[] = [
    { key: "kind", node: <KindLabel card={card} /> },
  ];
  if (card.kind !== "unsent_draft" && hasDraft(card)) {
    crumbParts.push({
      key: "draft",
      node: (
        <span className="text-foreground">
          <T>draft ready</T>
        </span>
      ),
    });
  }
  if (card.reopened_at !== null) {
    crumbParts.push({ key: "reopened", node: <T>you reopened it</T> });
  }
  if (card.held_at !== null) {
    crumbParts.push({
      key: "held",
      node: (
        <span className="text-foreground">
          <T>on hold</T>
        </span>
      ),
    });
  }
  if (card.from_person) crumbParts.push({ key: "from", node: card.from_person });
  if (card.deadline) {
    crumbParts.push({ key: "deadline", node: <DeadlinePart deadline={card.deadline} /> });
  }
  if (card.urgency === "urgent") {
    crumbParts.push({
      key: "urgency",
      node: (
        <span className="text-destructive-foreground">
          {gt({ context: "decision card urgency" })`urgent`}
        </span>
      ),
    });
  }
  if (card.asked_twice) {
    crumbParts.push({
      key: "asked-twice",
      node: (
        <span className="text-warning-foreground">
          <T>asked twice</T>
        </span>
      ),
    });
  }

  const onSubmitReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = reply.trim();
    if (text.length === 0 || replyBusy || threadId === null || thread === null) return;
    setReplyBusy(true);
    setReplyError(null);
    const result = await actions.instruct(card, threadId, text);
    setReplyBusy(false);
    if (result.ok) {
      setReply("");
      closeReply();
      setSentTo(thread.title);
    } else if (result.error !== null) {
      setReplyError(result.error);
    }
  };

  // Work on this, Reply and Open chat close every row; a draft's row starts with Copy draft.
  const trailing = (
    <>
      {primary === "send-to-thread" && !confirming ? (
        <PillButton
          variant="primary"
          icon={<BotIcon aria-hidden />}
          onClick={() => setConfirming(true)}
          {...cardCommand("work")}
        >
          <T>Send to thread</T>
        </PillButton>
      ) : null}
      <CardWorkMenu
        card={card}
        primary={primary === "work"}
        command={primary === "send-to-thread" && !confirming ? undefined : "work"}
      />
      {thread !== null && threadId !== null ? (
        <>
          <ReplyPill expanded={replyOpen} disabled={replyBusy} onOpen={openReply} />
          <OpenChatPill onOpen={() => env.openThread(threadId)} />
        </>
      ) : null}
    </>
  );

  return (
    // The grid row folds to zero height as the card fades, so the cards below close up instead of
    // jumping. The negative margin takes back the list's gap on the way. grid-cols-1 is
    // minmax(0, 1fr): without it the column sizes to the card's unwrapped title and the card
    // spills out of its column.
    <div
      data-leaving={leaving ? "" : undefined}
      className="grid grid-cols-1 grid-rows-[1fr] transition-[grid-template-rows,margin-bottom,opacity] duration-200 ease-out data-leaving:pointer-events-none data-leaving:-mb-4 data-leaving:grid-rows-[0fr] data-leaving:opacity-0 motion-reduce:transition-none"
    >
      <div className={cn("min-h-0", leaving && "overflow-hidden")}>
        <CardShell
          id={anchorId}
          aria-label={card.title}
          data-kind={card.kind}
          compact={compact}
          tabIndex={anchorId === undefined ? undefined : -1}
          className={CARD_ANCHOR_CLASS}
          glyph={<CardGlyph space={space} icon={<QueueKindIcon kind={card.kind} />} />}
          title={card.title}
          actions={
            <>
              <SnoozeAction onSnooze={(until) => leave(() => actions.snooze(card, until))} />
              <DismissAction
                onDismiss={(reason, note) => leave(() => actions.dismiss(card, reason, note))}
              />
              <DoneAction onDone={() => leave(() => actions.done(card))} />
            </>
          }
        >
          <Crumb
            space={space?.name ?? null}
            state={<CrumbParts parts={crumbParts} since={card.created_at} />}
          />
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 empty:hidden">
            <PlanTools card={card} />
            <div className="text-xs text-muted-foreground">
              <DueTool deadline={card.deadline} onDue={(date) => actions.due(card, date)} />
            </div>
            {card.confirm === "asked" ? null : (
              <button
                type="button"
                className="inline-flex min-h-7 items-center gap-1 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
                onClick={() => (card.held_at === null ? actions.hold(card) : actions.resume(card))}
              >
                {card.held_at === null ? (
                  <>
                    <PauseIcon aria-hidden className="size-3.5 shrink-0" />
                    <T>Put on hold</T>
                  </>
                ) : (
                  <>
                    <PlayIcon aria-hidden className="size-3.5 shrink-0" />
                    <T>Bring it back</T>
                  </>
                )}
              </button>
            )}
            {panel.type === "body" && compact && card.body ? (
              <button
                type="button"
                aria-expanded={expanded}
                className="min-h-7 text-xs pointer-coarse:min-h-11 text-muted-foreground hover:underline"
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? gt`Hide details` : gt`Show details`}
              </button>
            ) : null}
          </div>
          {/* Two lines, plain: the crumb already names the kind, and "More" opens the rest. The
              inset panel is kept for what the user acts on, like a draft. */}
          {panel.type === "draft" && panel.context !== null ? (
            <ClampedText className="text-body text-muted-foreground">{panel.context}</ClampedText>
          ) : null}
          {panel.type === "body" && (!compact || expanded) ? (
            <ClampedText className="text-body text-foreground/80">{card.body}</ClampedText>
          ) : null}
          {confirming && threadId !== null && thread !== null && verb !== null ? (
            <SendToThread
              threadTitle={thread.title}
              initialText={instruction(card, verb)}
              onCancel={() => setConfirming(false)}
              onSend={async (text) => {
                const result = await actions.instruct(card, threadId, text);
                if (result.ok) {
                  setConfirming(false);
                  setSentTo(thread.title);
                }
                return result;
              }}
            />
          ) : null}
          {sentTo !== null && !confirming ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground motion-safe:animate-step-in">
              <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
              <span className="truncate">
                <T>
                  Sent to{" "}
                  <span className="text-foreground">
                    <Var>{sentTo}</Var>
                  </span>
                </T>
              </span>
            </p>
          ) : null}
          {panel.type === "draft" ? (
            <DraftSection
              card={card}
              slackLink={slackLink}
              slack={env.slack}
              actions={actions}
              onOpenSlack={env.openLink}
              sources={sources}
              trailing={trailing}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {trailing}
              {sources}
            </div>
          )}
          {replyOpen && thread !== null ? (
            <ReplyField
              inputRef={replyRef}
              value={reply}
              label={gt`Message to ${{ title: thread.title }}`}
              placeholder={gt`Message ${{ title: thread.title }}…`}
              disabled={false}
              busy={replyBusy}
              onChange={setReply}
              onSubmit={(event) => void onSubmitReply(event)}
              onClose={closeReply}
            />
          ) : null}
          {replyError !== null ? <CardError>{replyError}</CardError> : null}
        </CardShell>
      </div>
    </div>
  );
}
