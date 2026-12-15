import {
  buildPendingUserInputAnswers,
  normalizeSelectedOptionValues,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";

import type { AttentionStatus } from "./needsYou.logic";

/** A request and the thread that answers it: the card's own thread or one of its children. */
export interface CardApproval {
  readonly target: ScopedThreadRef;
  /** The child thread's title when a child asks, else null. */
  readonly from: string | null;
  readonly approval: ThreadPendingApproval;
}

export interface CardQuestion {
  readonly target: ScopedThreadRef;
  readonly from: string | null;
  readonly input: ThreadPendingUserInput;
}

export interface CardRequests {
  readonly approvals: ReadonlyArray<CardApproval>;
  readonly questions: ReadonlyArray<CardQuestion>;
}

export type DraftAnswers = Record<string, PendingUserInputDraftAnswer>;
export type SubmittedAnswers = Record<string, PendingUserInputAnswer>;

/** Message-mode questions stay answerable after their turn ends; only a lost provider is not. */
export function canAnswerQuestion(question: CardQuestion): boolean {
  return question.input.responseCapability !== "not_resumable";
}

export function optionValue(option: ThreadUserInputQuestion["options"][number]): string {
  return option.value ?? option.label;
}

/** Suggested answers count until edited, the same as in the thread's composer. */
export function seededDrafts(input: ThreadPendingUserInput, stored: DraftAnswers): DraftAnswers {
  return seedUserInputDraftAnswers(input.questions, stored);
}

/** Picked or typed something. An empty multi-select resolves as "none", which is not a pick. */
function isTouched(question: ThreadUserInputQuestion, drafts: DraftAnswers): boolean {
  const draft = drafts[question.id];
  return (
    normalizeSelectedOptionValues(question, draft?.selectedOptionValues).length > 0 ||
    (question.allowCustomAnswer !== false && (draft?.customAnswer?.trim() ?? "").length > 0)
  );
}

/**
 * A click on an option. Single-choice requests send as soon as every question has an
 * answer; a multi-select waits for its Send button.
 */
export function planOptionToggle(
  input: ThreadPendingUserInput,
  drafts: DraftAnswers,
  questionId: string,
  value: string,
): {
  readonly draft: PendingUserInputDraftAnswer;
  readonly submit: SubmittedAnswers | null;
} | null {
  const question = input.questions.find((entry) => entry.id === questionId);
  if (question === undefined) return null;
  const draft = togglePendingUserInputOptionSelection(question, drafts[questionId], value);
  const next = { ...drafts, [questionId]: draft };
  const autoSubmit =
    input.questions.every((entry) => !entry.multiSelect) &&
    input.questions.every((entry) => isTouched(entry, next));
  return { draft, submit: autoSubmit ? buildPendingUserInputAnswers(input.questions, next) : null };
}

/** Still holds the provider's suggested answer, unedited and with nothing picked. */
function holdsSuggestion(question: ThreadUserInputQuestion, drafts: DraftAnswers): boolean {
  const draft = drafts[question.id];
  return (
    question.initialAnswer !== undefined &&
    draft?.customAnswer === question.initialAnswer &&
    normalizeSelectedOptionValues(question, draft.selectedOptionValues).length === 0
  );
}

/**
 * The question typed text answers, among those that take typed answers: the first one still
 * unanswered, else the first that holds an unedited suggestion, which the text replaces.
 */
function replyTargetQuestion(
  input: ThreadPendingUserInput,
  drafts: DraftAnswers,
): ThreadUserInputQuestion | null {
  const open = input.questions.filter((question) => question.allowCustomAnswer !== false);
  return (
    open.find((question) => !isTouched(question, drafts)) ??
    open.find((question) => holdsSuggestion(question, drafts)) ??
    null
  );
}

export type ReplyAnswerPlan =
  | { readonly type: "submit"; readonly answers: SubmittedAnswers }
  | {
      readonly type: "draft";
      readonly questionId: string;
      readonly draft: PendingUserInputDraftAnswer;
    }
  | { readonly type: "blocked" };

/**
 * Typed text as the answer to the next unanswered question, or in place of a suggested answer.
 * Sends when that completes the request, else keeps it as that question's draft so the rest
 * can be picked.
 */
export function planReplyAnswer(
  input: ThreadPendingUserInput,
  drafts: DraftAnswers,
  text: string,
): ReplyAnswerPlan {
  const question = replyTargetQuestion(input, drafts);
  if (question === null || text.trim().length === 0) {
    return { type: "blocked" };
  }
  const draft = setPendingUserInputCustomAnswer(question, drafts[question.id], text);
  const answers = buildPendingUserInputAnswers(input.questions, {
    ...drafts,
    [question.id]: draft,
  });
  return answers === null
    ? { type: "draft", questionId: question.id, draft }
    : { type: "submit", answers };
}

export type ReplyMode =
  | { readonly type: "answer"; readonly question: CardQuestion }
  | { readonly type: "message" }
  | {
      readonly type: "blocked";
      readonly reason: "user-only" | "open-thread" | "pick-option" | "loading";
    };

/**
 * What the card's reply field does. Text answers a waiting question; otherwise it queues
 * behind the active run, so pending approvals stay pending. A question the card cannot see
 * or answer blocks it, so text meant as an answer never lands as a chat message.
 */
export function resolveReplyMode(input: {
  readonly status: AttentionStatus;
  readonly userOnly: boolean;
  /** Null while the live requests load, or when the card has no live subscription. */
  readonly requests: CardRequests | null;
  readonly live: boolean;
  readonly drafts: DraftAnswers;
}): ReplyMode {
  if (input.userOnly) return { type: "blocked", reason: "user-only" };
  const question = input.requests?.questions.find(canAnswerQuestion);
  if (question !== undefined) {
    return replyTargetQuestion(question.input, input.drafts) === null
      ? { type: "blocked", reason: "pick-option" }
      : { type: "answer", question };
  }
  if (input.status !== "input") return { type: "message" };
  if (input.live && input.requests === null) return { type: "blocked", reason: "loading" };
  return { type: "blocked", reason: "open-thread" };
}

/** Request ids the card shows, to tell whether a receipt still covers everything pending. */
export function pendingRequestIds(requests: CardRequests | null): ReadonlyArray<string> {
  if (requests === null) return [];
  return [
    ...requests.approvals.map((entry) => entry.approval.requestId),
    ...requests.questions.map((entry) => entry.input.requestId),
  ];
}
