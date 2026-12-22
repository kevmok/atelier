import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  RuntimeRequestId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var, msg, plural, part } from "gt-react";
import {
  CheckIcon,
  CircleAlertIcon,
  EllipsisIcon,
  FilePenIcon,
  FileSearchIcon,
  GaugeIcon,
  KeyRoundIcon,
  MessageCircleQuestionIcon,
  PlugIcon,
  ShieldQuestionIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
  UserRoundIcon,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { createStore, useStore } from "zustand";
import { profile } from "./profile";
import { ApprovalText } from "../components/chat/ApprovalText";
import { PushHooksApprovalDetails } from "../components/chat/PushHooksApprovalDetails";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useNowMinute } from "../hooks/useNowMinute";
import { usePendingUserInputAnswers } from "../questionAttachments";
import { formatRelativeTime } from "../timestampFormat";
import { cn } from "~/lib/utils";
import {
  canAnswerQuestion,
  optionValue,
  pendingRequestIds,
  planOptionToggle,
  planReplyAnswer,
  resolveReplyMode,
  seededDrafts,
  type CardApproval,
  type CardQuestion,
  type CardRequests,
  type DraftAnswers,
  type ReplyMode,
  type SubmittedAnswers,
} from "./cardRequests.logic";
import {
  approvalChoices,
  approvalPanelKind,
  spaceForThread,
  threadCrumbState,
  type ApprovalPanelKind,
} from "./home/cardMeta.logic";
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
  type CardCommand,
} from "./home/cardParts";
import { isUserOnlyRequest, type AttentionStatus, type NeedsYouEntry } from "./needsYou.logic";
import {
  activeReceipt,
  receiptCollapsesCard,
  recordSentReceipt,
  useSentReceipt,
  type SentReceipt,
} from "./receipts";
import { CardShell, ClampedText, CodeBlock, Crumb, InsetPanel, PillButton } from "./ui";
import { track } from "./usage";

/** `error: null` means the send was interrupted and there is nothing to show. */
export type CardActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string | null };

/** What a card does, so fixtures can stand in for live threads. */
export interface CardActions {
  readonly canOperate: boolean;
  readonly respondToApproval: (
    approval: CardApproval,
    decision: ProviderApprovalDecision,
  ) => Promise<CardActionResult>;
  readonly respondToUserInput: (
    question: CardQuestion,
    answers: SubmittedAnswers,
  ) => Promise<CardActionResult>;
  readonly sendMessage: (text: string) => Promise<CardActionResult>;
  readonly openThread: () => void;
  /** T3's thread snooze, until an ISO time. Absent where the page offers no triage. */
  readonly snooze?: (until: string) => void;
  /** T3's settle ("done"). Absent where the page offers no triage. */
  readonly settle?: () => void;
}

export interface NeedsYouCardProps {
  readonly entry: NeedsYouEntry;
  readonly sample?: boolean;
  readonly projectName: string | null;
  /** The card holds a detail subscription; `requests` is null until it loads. */
  readonly live: boolean;
  readonly requests: CardRequests | null;
  readonly actions: CardActions;
  /** DOM id, so Home's index can scroll to the card. */
  readonly anchorId?: string | undefined;
}

const EMPTY_DRAFTS: DraftAnswers = {};
// Sample answers never enter T3's pending-answer store, even if a request ID is reused.
const sampleAnswers = createStore<Record<string, DraftAnswers>>(() => ({}));
// Select a vanilla store before subscribing so demo cards never read or write live drafts.
const liveAnswers: typeof sampleAnswers = {
  getState: usePendingUserInputAnswers.getState,
  getInitialState: usePendingUserInputAnswers.getInitialState,
  subscribe: usePendingUserInputAnswers.subscribe,
  setState: usePendingUserInputAnswers.setState,
};

function summarizeAnswers(answers: SubmittedAnswers): string {
  return Object.values(answers)
    .map((answer) => (typeof answer === "string" ? answer : answer.join(", ")))
    .filter((answer) => answer.length > 0)
    .join(" · ");
}

export function StatusIcon({ status, className }: { status: AttentionStatus; className?: string }) {
  switch (status) {
    case "approval":
      return <ShieldQuestionIcon aria-hidden className={cn(className, "text-warning")} />;
    case "input":
    case "asked":
      return <MessageCircleQuestionIcon aria-hidden className={cn(className, "text-attention")} />;
    case "request":
      return <UserRoundIcon aria-hidden className={cn(className, "text-info")} />;
    case "failed":
      return <CircleAlertIcon aria-hidden className={cn(className, "text-destructive")} />;
    case "limited":
      return <GaugeIcon aria-hidden className={cn(className, "text-warning")} />;
  }
}

/** The crumb's state in words: "needs your ok", "asked a question", "failed". */
export function CrumbState({ status }: { status: AttentionStatus }) {
  const gt = useGT();
  switch (threadCrumbState(status)) {
    case "needs-ok":
      return gt({ context: "thread status in a card's crumb" })`needs your ok`;
    case "asked":
      return gt({ context: "thread status in a card's crumb" })`asked a question`;
    case "guest":
      return gt({ context: "thread status in a card's crumb" })`has a guest message`;
    case "failed":
      return (
        <span className="text-destructive-foreground">
          {gt({ context: "thread status in a card's crumb" })`failed`}
        </span>
      );
    case "limited":
      return (
        <span className="text-warning-foreground">
          {gt({ context: "thread status in a card's crumb" })`hit a usage limit`}
        </span>
      );
  }
}

/** A failed send, said with an icon as well as color. Queue cards use it too. */
export function CardError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive-foreground">
      <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Ticks on the shared minute clock, so only the label re-renders. */
export function AgeLabel({
  since,
  separated = false,
}: {
  since: string;
  /** Leads with a crumb's "·", shown only when there is an age to show. */
  separated?: boolean;
}) {
  const nowMinute = useNowMinute();
  const resolve = useMessages();
  const parts = formatRelativeTime(since, Date.parse(`${nowMinute}:00.000Z`), resolve);
  if (parts === null) return null;
  const age = (
    <span className="shrink-0 tabular-nums">
      {parts.suffix === null ? resolve(msg({ context: "relative time" })`now`) : parts.value}
    </span>
  );
  if (!separated) return age;
  return (
    <span className="inline-flex items-center gap-x-1.5">
      <span aria-hidden>·</span>
      {age}
    </span>
  );
}

/** "To do · Alex · due Wed · 5h": the state half of a crumb, the card's age always last. */
export function CrumbParts({
  parts,
  since,
}: {
  parts: ReadonlyArray<{ readonly key: string; readonly node: ReactNode }>;
  since: string;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      {parts.map((part, index) => (
        <span key={part.key} className="inline-flex items-center gap-x-1.5">
          {index > 0 ? <span aria-hidden>·</span> : null}
          {part.node}
        </span>
      ))}
      <AgeLabel since={since} separated={parts.length > 0} />
    </span>
  );
}

/** "Open chat": last in every card's row. */
export function OpenChatPill({
  onOpen,
  primary = false,
  command,
  children,
}: {
  onOpen: () => void;
  primary?: boolean;
  /** The card's main action, for Home's Enter shortcut. */
  command?: CardCommand | undefined;
  children?: ReactNode;
}) {
  return (
    <PillButton
      variant={primary ? "primary" : "default"}
      onClick={onOpen}
      {...(command === undefined ? {} : cardCommand(command))}
    >
      {children ?? <T>Open chat</T>}
    </PillButton>
  );
}

function ReceiptCard({
  entry,
  crumbSpace,
  glyph,
  receipt,
  arrived,
  anchorId,
  onOpen,
}: {
  entry: NeedsYouEntry;
  crumbSpace: string | null;
  glyph: ReactNode;
  receipt: SentReceipt;
  /** Sent while the card was on screen, so the swap eases in; a receipt from before shows still. */
  arrived: boolean;
  anchorId?: string | undefined;
  onOpen: () => void;
}) {
  const gt = useGT();
  return (
    <CardShell
      id={anchorId}
      aria-label={gt`Sent to ${{ title: entry.thread.title }}`}
      data-receipt={receipt.kind}
      tabIndex={anchorId === undefined ? undefined : -1}
      className={cn(CARD_ANCHOR_CLASS, arrived && "motion-safe:animate-step-in")}
      muted
      glyph={glyph}
      title={entry.thread.title}
    >
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <Crumb
            space={crumbSpace}
            state={
              <span className="inline-flex items-center gap-1.5">
                <CheckIcon aria-hidden className="size-3.5 text-success" />
                {receipt.kind === "approval"
                  ? gt`Decision sent`
                  : receipt.kind === "answer"
                    ? gt`Answer sent`
                    : gt`Message queued`}
              </span>
            }
          />
          {receipt.text ? (
            <p className="mt-1 truncate text-sm text-muted-foreground">{receipt.text}</p>
          ) : null}
        </div>
        <OpenChatPill onOpen={onOpen} command="work" />
      </div>
    </CardShell>
  );
}

function ApprovalLabel({ kind }: { kind: ApprovalPanelKind }) {
  const gt = useGT();
  switch (kind) {
    case "push-hooks":
      return gt({ context: "label above an approval request" })`Run push hooks`;
    case "command":
      return gt({ context: "label above an approval request" })`Run command`;
    case "file-change":
      return gt({ context: "label above an approval request" })`Edit files`;
    case "file-read":
      return gt({ context: "label above an approval request" })`Read files`;
    case "tool":
      return gt({ context: "label above an approval request" })`Use a tool`;
    case "permission":
      return gt({ context: "label above an approval request" })`Permission`;
  }
}

function ApprovalIcon({ kind }: { kind: ApprovalPanelKind }) {
  switch (kind) {
    case "push-hooks":
    case "command":
      return <SquareTerminalIcon aria-hidden />;
    case "file-change":
      return <FilePenIcon aria-hidden />;
    case "file-read":
      return <FileSearchIcon aria-hidden />;
    case "tool":
      return <PlugIcon aria-hidden />;
    case "permission":
      return <KeyRoundIcon aria-hidden />;
  }
}

/** "· from Explore subagent" after a panel's label, when a child thread asks. */
function FromChild({ from }: { from: string | null }) {
  if (from === null) return null;
  return (
    <span className="font-normal">
      <T>
        · from <Var>{from}</Var>
      </T>
    </span>
  );
}

/** What the approval asks to run, in a darker panel: label, the command, one line on it. */
function ApprovalPanel({ entry }: { entry: CardApproval }) {
  const messages = useMessages();
  const { approval } = entry;
  const kind = approvalPanelKind(approval);
  return (
    <InsetPanel
      icon={<ApprovalIcon kind={kind} />}
      label={
        <>
          <ApprovalLabel kind={kind} />
          <FromChild from={entry.from} />
        </>
      }
    >
      {approval.pushHooks ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p>{messages(PUSH_HOOKS_APPROVAL_QUESTION)}</p>
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </div>
      ) : (
        <CodeBlock>
          <ApprovalText text={approval.detail || approval.requestKind} className="text-meta" />
        </CodeBlock>
      )}
      {approval.reason ? <p className="text-sm text-muted-foreground">{approval.reason}</p> : null}
      {approval.appName ? (
        <p className="text-sm text-muted-foreground">{approval.appName}</p>
      ) : null}
      {approval.fullAccessOverride ? (
        <p className="text-sm text-muted-foreground">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, messages)}
        </p>
      ) : null}
      {approval.responseCapability === "live" ? null : (
        <p className="text-sm text-warning-foreground">
          <T>The provider process is gone. Open the chat to restart it.</T>
        </p>
      )}
    </InsetPanel>
  );
}

const DEFAULT_APPROVAL_OPTIONS = [
  { decision: "accept", label: msg({ context: "verb, response to an approval request" })`Approve` },
  { decision: "acceptForSession", label: msg("Allow for session") },
  {
    decision: "decline",
    label: msg({ context: "verb, response to an approval request" })`Decline`,
  },
  { decision: "cancel", label: msg({ context: "verb, response to an approval request" })`Cancel` },
] as const;

/** Approve (filled), the allow choices and Decline as pills; Cancel behind "more". */
function ApprovalPills({
  approval,
  disabled,
  onRespond,
}: {
  approval: CardApproval["approval"];
  disabled: boolean;
  onRespond: (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  // Provider options carry server-authored labels; only the built-in defaults are translated.
  const options: ReadonlyArray<ProviderApprovalOption> =
    approval.options ??
    DEFAULT_APPROVAL_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const { pills, more } = approvalChoices(options);
  const off = disabled || approval.responseCapability !== "live";
  return (
    <>
      {pills.map((option, index) => {
        const pill = (
          <PillButton
            key={option.decision}
            variant={index === 0 ? "primary" : "default"}
            disabled={off}
            aria-description={option.warning}
            icon={option.warning ? <TriangleAlertIcon aria-hidden /> : undefined}
            onClick={() => onRespond(approval.requestId, option.decision)}
          >
            {option.label}
          </PillButton>
        );
        return option.warning ? (
          <SharedTooltipTrigger key={option.decision} render={pill} label={option.warning} />
        ) : (
          pill
        );
      })}
      {more.length > 0 ? (
        <Menu>
          <MenuTrigger
            disabled={off}
            render={
              <PillButton
                aria-label={gt`More approval options`}
                className="px-2"
                icon={<EllipsisIcon aria-hidden />}
              />
            }
          />
          <MenuPopup align="start" width="content">
            {more.map((option) => (
              <MenuItem
                key={option.decision}
                disabled={off}
                aria-description={option.warning}
                onClick={() => onRespond(approval.requestId, option.decision)}
              >
                {option.warning ? (
                  <TriangleAlertIcon aria-hidden className="size-3 text-warning" />
                ) : null}
                <span className="min-w-0 whitespace-normal wrap-break-word">{option.label}</span>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
}

/** One option of a question, as a pill that shows whether it is picked. */
function OptionPill({
  label,
  description,
  pressed,
  primary,
  disabled,
  onToggle,
}: {
  label: string;
  description: string | undefined;
  pressed: boolean;
  primary: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const pill = (
    <PillButton
      variant={pressed || primary ? "primary" : "default"}
      aria-pressed={pressed}
      aria-description={description}
      disabled={disabled}
      onClick={onToggle}
    >
      {label}
    </PillButton>
  );
  return description ? <SharedTooltipTrigger render={pill} label={description} /> : pill;
}

/** Whether a question shows Send: only for an answer no single click gives. */
function needsSendButton(question: CardQuestion, drafts: DraftAnswers): boolean {
  const { questions } = question.input;
  const complete = buildPendingUserInputAnswers(questions, drafts) !== null;
  // A single choice sends on the click that picks it, so it shows Send only for an answer no
  // click gives: a suggested or typed one, or a skip. The rest always wait for Send.
  const picked = questions.some((entry) =>
    entry.options.some((option) =>
      isPendingUserInputOptionSelected(entry, drafts[entry.id], optionValue(option)),
    ),
  );
  return (
    questions.length > 1 || questions.some((entry) => entry.multiSelect) || (complete && !picked)
  );
}

function replyPlaceholder(mode: ReplyMode, status: AttentionStatus, gt: ReturnType<typeof useGT>) {
  if (mode.type === "answer") return gt`Answer…`;
  if (mode.type === "message") {
    return status === "approval" ? gt`Queue a message…` : gt`Reply…`;
  }
  switch (mode.reason) {
    case "user-only":
      return gt`Open the chat to answer this`;
    case "pick-option":
      return gt`Answer with the options above`;
    case "loading":
      return gt`Loading the request…`;
    case "open-thread":
      return gt`Open the chat to answer`;
  }
}

/** One thread that needs the user: where it is, what it asks, and one row of answers. */
export function NeedsYouCard({
  entry,
  sample = profile.demo,
  projectName,
  live,
  requests,
  actions,
  anchorId,
}: NeedsYouCardProps) {
  const gt = useGT();
  const spaces = useCardSpaces();
  const [reply, setReply] = useState("");
  const { open: replyOpen, inputRef: replyRef, openReply, closeReply } = useReplyDisclosure();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const question = requests?.questions.find(canAnswerQuestion) ?? null;
  const draftKey =
    question === null
      ? null
      : userInputDraftKey(
          question.target.environmentId,
          question.target.threadId,
          question.input.requestId,
        );
  const answerStore = sample ? sampleAnswers : liveAnswers;
  const storedDrafts = useStore(answerStore, (state) =>
    draftKey === null ? EMPTY_DRAFTS : (state[draftKey] ?? EMPTY_DRAFTS),
  );
  const receiptKey = sample ? "sample:" + entry.key : entry.key;
  const storedReceipt = useSentReceipt(receiptKey);
  const drafts = question === null ? EMPTY_DRAFTS : seededDrafts(question.input, storedDrafts);
  const pendingIds = pendingRequestIds(requests);
  const receipt = activeReceipt(storedReceipt, entry.signature, pendingIds);
  // The receipt the card mounted with. A different one was sent from here, so it may ease in.
  const [mountedReceipt] = useState(receipt);
  const receiptArrived = receipt !== null && receipt !== mountedReceipt;
  const replyMode = resolveReplyMode({
    status: entry.status,
    userOnly: isUserOnlyRequest(entry.thread),
    requests,
    live,
    drafts,
  });
  const approval = requests?.approvals[0] ?? null;
  const moreApprovals = Math.max(0, (requests?.approvals.length ?? 0) - 1);
  const unanswerableQuestion = requests?.questions.find(
    (candidate) => !canAnswerQuestion(candidate),
  );
  const nothingToAnswer =
    live &&
    requests !== null &&
    approval === null &&
    question === null &&
    (entry.status === "approval" || entry.status === "input");

  const space = spaceForThread(entry.thread, spaces);
  const crumbSpace = space?.name ?? projectName;
  const glyph = (
    <CardGlyph space={space} icon={<StatusIcon status={entry.status} className="size-4" />} />
  );

  const writeDraft = (questionId: string, draft: PendingUserInputDraftAnswer) => {
    if (draftKey === null) return;
    answerStore.setState((existing) => ({
      ...existing,
      [draftKey]: { ...existing[draftKey], [questionId]: draft },
    }));
  };

  const recordSent = (sent: Omit<SentReceipt, "at">) => {
    recordSentReceipt(receiptKey, sent);
    if (!sample) track("agent." + sent.kind, { card: entry.key });
  };

  const submitAnswers = async (
    target: CardQuestion,
    answers: SubmittedAnswers,
    text: string | null,
  ) => {
    setBusy(target.input.requestId);
    setError(null);
    const result = await actions.respondToUserInput(target, answers);
    setBusy(null);
    if (result.ok) {
      recordSent({
        signature: entry.signature,
        kind: "answer",
        requestId: target.input.requestId,
        text: text ?? summarizeAnswers(answers),
      });
      return true;
    }
    if (result.error !== null) setError(result.error);
    return false;
  };

  const onToggleOption = (questionId: string, value: string) => {
    if (question === null || busy !== null) return;
    const plan = planOptionToggle(question.input, drafts, questionId, value);
    if (plan === null) return;
    writeDraft(questionId, plan.draft);
    if (plan.submit !== null) void submitAnswers(question, plan.submit, null);
  };

  const onSendDrafts = () => {
    if (question === null || busy !== null) return;
    const answers = buildPendingUserInputAnswers(question.input.questions, drafts);
    if (answers !== null) void submitAnswers(question, answers, null);
  };

  const onRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => {
    const target = requests?.approvals.find(
      (candidate) => candidate.approval.requestId === requestId,
    );
    if (target === undefined || busy !== null) return;
    setBusy(requestId);
    setError(null);
    const result = await actions.respondToApproval(target, decision);
    setBusy(null);
    if (result.ok) {
      recordSent({
        signature: entry.signature,
        kind: "approval",
        requestId,
        text: null,
      });
    } else if (result.error !== null) {
      setError(result.error);
    }
  };

  const onSubmitReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = reply.trim();
    if (text.length === 0 || busy !== null || !actions.canOperate) return;
    if (replyMode.type === "answer") {
      const plan = planReplyAnswer(replyMode.question.input, drafts, reply);
      if (plan.type === "blocked") return;
      if (plan.type === "draft") {
        writeDraft(plan.questionId, plan.draft);
        setReply("");
        closeReply();
        return;
      }
      if (await submitAnswers(replyMode.question, plan.answers, text)) {
        setReply("");
        closeReply();
      }
      return;
    }
    if (replyMode.type !== "message") return;
    setBusy("reply");
    setError(null);
    const result = await actions.sendMessage(text);
    setBusy(null);
    if (result.ok) {
      setReply("");
      closeReply();
      recordSent({
        signature: entry.signature,
        kind: "message",
        requestId: null,
        text,
      });
    } else if (result.error !== null) {
      setError(result.error);
    }
  };

  if (
    receipt !== null &&
    receiptCollapsesCard(receipt, requests === null ? null : pendingIds, entry.status)
  ) {
    return (
      <ReceiptCard
        entry={entry}
        crumbSpace={crumbSpace}
        glyph={glyph}
        receipt={receipt}
        arrived={receiptArrived}
        anchorId={anchorId}
        onOpen={actions.openThread}
      />
    );
  }

  const thread = entry.thread;
  const preview = thread.source.latestVisibleMessage?.text.trim() ?? "";
  const replyBlocked = replyMode.type === "blocked" || !actions.canOperate;
  const opensToRespond =
    nothingToAnswer || (!live && (entry.status === "approval" || entry.status === "input"));
  const operating = busy !== null || !actions.canOperate;

  // A single question puts its options in the card's row, like Glasshouse; several questions
  // keep each one's options under it, and the row holds Send.
  const single = question !== null && question.input.questions.length === 1 ? question : null;
  const singleLayout = single?.input.questions[0] ?? null;
  const showSend = question !== null && needsSendButton(question, drafts);
  const complete =
    question !== null && buildPendingUserInputAnswers(question.input.questions, drafts) !== null;

  const otherPill = (questionId: string, allowCustomAnswer: boolean | undefined) => {
    if (allowCustomAnswer === false) return null;
    const custom = drafts[questionId]?.customAnswer?.trim() ?? "";
    return (
      <ReplyPill
        key={`other-${questionId}`}
        expanded={replyOpen}
        pressed={custom.length > 0}
        disabled={operating}
        onOpen={openReply}
        label={
          custom.length > 0 ? (
            <span className="max-w-48 truncate">{custom}</span>
          ) : (
            gt({ context: "write your own answer" })`Other…`
          )
        }
      />
    );
  };

  const optionPills = (
    layout: CardQuestion["input"]["questions"][number],
    firstIsPrimary: boolean,
  ) => {
    const draft = drafts[layout.id];
    const anyPressed = layout.options.some((option) =>
      isPendingUserInputOptionSelected(layout, draft, optionValue(option)),
    );
    return layout.options.map((option, index) => {
      const value = optionValue(option);
      return (
        <OptionPill
          key={value}
          label={option.label}
          description={option.description}
          pressed={isPendingUserInputOptionSelected(layout, draft, value)}
          primary={firstIsPrimary && !anyPressed && index === 0}
          disabled={operating}
          onToggle={() => onToggleOption(layout.id, value)}
        />
      );
    });
  };

  let panel: ReactNode = null;
  if (approval !== null) {
    panel = <ApprovalPanel entry={approval} />;
  } else if (question !== null) {
    panel = (
      <InsetPanel
        label={
          singleLayout !== null ? (
            <>
              {singleLayout.header}
              <FromChild from={question.from} />
            </>
          ) : question.from !== null ? (
            <FromChild from={question.from} />
          ) : undefined
        }
      >
        {question.input.questions.map((layout) => (
          <fieldset key={layout.id} className="flex min-w-0 flex-col gap-2">
            <legend className="sr-only">{layout.header}</legend>
            {singleLayout === null ? (
              <span className="text-meta font-medium text-muted-foreground">{layout.header}</span>
            ) : null}
            <p className="text-pretty">{layout.question}</p>
            {singleLayout === null ? (
              <div className="flex flex-wrap gap-2 py-1">
                {optionPills(layout, false)}
                {otherPill(layout.id, layout.allowCustomAnswer)}
              </div>
            ) : null}
          </fieldset>
        ))}
      </InsetPanel>
    );
  } else if (entry.ask !== undefined) {
    const more = entry.ask.count - 1;
    panel = (
      <InsetPanel>
        <p className="text-pretty wrap-anywhere">{entry.ask.text}</p>
        {more > 0 ? (
          <p className="text-sm text-muted-foreground">
            {gt`${plural(
              { count: more },
              {
                one: "1 more question in the chat.",
                other: part`${{ count: more }} more questions in the chat.`,
              },
            )}`}
          </p>
        ) : null}
      </InsetPanel>
    );
  } else if (entry.status === "failed" || entry.status === "limited") {
    panel = (
      <InsetPanel
        icon={
          entry.status === "failed" ? (
            <CircleAlertIcon aria-hidden className="text-destructive-foreground" />
          ) : (
            <GaugeIcon aria-hidden className="text-warning-foreground" />
          )
        }
        label={entry.status === "failed" ? <T>Last run</T> : <T>Usage limit</T>}
      >
        <p className="line-clamp-3 break-words">
          {thread.runtime?.lastError ??
            (entry.status === "failed"
              ? gt`The last run failed.`
              : gt`The provider's usage limit was reached.`)}
        </p>
      </InsetPanel>
    );
  } else if (entry.status === "request") {
    panel = (
      <InsetPanel>
        <p>
          {gt`${plural(
            { count: thread.pendingGuestMessageCount ?? 0 },
            {
              one: "A guest message is waiting for you.",
              other: part`${{ count: thread.pendingGuestMessageCount ?? 0 }} guest messages are waiting for you.`,
            },
          )}`}
        </p>
      </InsetPanel>
    );
  } else if (opensToRespond && preview.length > 0) {
    // Plain text, like a queue card's body: the panel is for what the card asks you to answer.
    panel = <ClampedText className="text-body text-foreground/80">{preview}</ClampedText>;
  }

  // The one row of pills: the first choice filled, then Reply, then Open chat.
  const pills: ReactNode[] = [];
  let primaryTaken = false;
  if (approval !== null) {
    pills.push(
      <ApprovalPills
        key="approval"
        approval={approval.approval}
        disabled={operating}
        onRespond={(requestId, decision) => void onRespondToApproval(requestId, decision)}
      />,
    );
    primaryTaken = true;
  } else if (singleLayout !== null) {
    pills.push(...optionPills(singleLayout, !showSend));
    const other = otherPill(singleLayout.id, singleLayout.allowCustomAnswer);
    if (other !== null) pills.push(other);
    primaryTaken = true;
  }
  if (showSend) {
    pills.push(
      <PillButton
        key="send"
        variant="primary"
        disabled={operating || !complete}
        onClick={onSendDrafts}
      >
        <T>Send answer</T>
      </PillButton>,
    );
    primaryTaken = true;
  }
  if (opensToRespond) {
    pills.push(
      <OpenChatPill
        key="open-respond"
        primary={!primaryTaken}
        command="work"
        onOpen={actions.openThread}
      >
        <T>Open chat to respond</T>
      </OpenChatPill>,
    );
    primaryTaken = true;
  }
  // A question's own "Other…" opens the reply field, so it needs no Reply pill beside it.
  if (question === null) {
    pills.push(
      <ReplyPill
        key="reply"
        expanded={replyOpen}
        disabled={replyBlocked || busy !== null}
        onOpen={openReply}
      />,
    );
  }
  if (!opensToRespond) {
    pills.push(
      <OpenChatPill
        key="open"
        primary={!primaryTaken && entry.status === "request"}
        command="work"
        onOpen={actions.openThread}
      />,
    );
  }

  const headerActions =
    actions.snooze !== undefined || actions.settle !== undefined ? (
      <>
        {actions.snooze !== undefined ? <SnoozeAction onSnooze={actions.snooze} /> : null}
        {actions.settle !== undefined ? <DoneAction onDone={actions.settle} /> : null}
      </>
    ) : undefined;

  return (
    <CardShell
      id={anchorId}
      aria-label={thread.title}
      data-status={entry.status}
      tabIndex={anchorId === undefined ? undefined : -1}
      className={CARD_ANCHOR_CLASS}
      glyph={glyph}
      title={thread.title}
      actions={headerActions}
    >
      <Crumb
        space={crumbSpace}
        state={
          <CrumbParts
            parts={[{ key: "state", node: <CrumbState status={entry.status} /> }]}
            since={entry.since}
          />
        }
      />
      {panel}
      {moreApprovals > 0 ? (
        <p className="text-sm text-muted-foreground">
          {gt`${plural(
            { count: moreApprovals },
            {
              one: part`${{ count: moreApprovals }} more approval waits in this thread.`,
              other: part`${{ count: moreApprovals }} more approvals wait in this thread.`,
            },
          )}`}
        </p>
      ) : null}
      {question === null && unanswerableQuestion !== undefined ? (
        <p className="text-sm text-warning-foreground">
          <T>The provider process is gone. Open the chat to restart it.</T>
        </p>
      ) : null}
      {live && requests === null ? (
        <p className="text-sm text-muted-foreground">
          <T>Loading the request…</T>
        </p>
      ) : null}
      {receipt !== null ? (
        <p
          className={cn(
            "flex items-center gap-1.5 text-sm text-muted-foreground",
            receiptArrived && "motion-safe:animate-step-in",
          )}
        >
          <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
          <span className="truncate">
            <T>
              Queued: <Var>{receipt.text}</Var>
            </T>
          </span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">{pills}</div>
      {replyOpen ? (
        <ReplyField
          inputRef={replyRef}
          value={reply}
          label={gt`Reply to ${{ title: thread.title }}`}
          placeholder={replyPlaceholder(replyMode, entry.status, gt)}
          disabled={replyBlocked && busy === null}
          busy={busy === "reply"}
          onChange={setReply}
          onSubmit={(event) => void onSubmitReply(event)}
          onClose={closeReply}
        />
      ) : null}
      {error !== null ? <CardError>{error}</CardError> : null}
    </CardShell>
  );
}
