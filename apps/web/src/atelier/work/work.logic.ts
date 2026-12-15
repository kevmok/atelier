// What "Work on this" and quick capture send, as plain functions: the prompts the user confirms, the
// queue writes that link a card to its thread, and the card a captured task becomes. The copy
// comes in already translated (see usePromptCopy in prompts.ts), so these stay testable.

import { profile } from "../profile";
import type { QueueCard, ReplyLogEntry } from "../queue/model";
import type { Space } from "../spaces/model";

/** A project a new thread can start in. `key` is `<environmentId>:<projectId>`. */
export interface WorkProject {
  readonly key: string;
  readonly environmentId: string;
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
}

export const projectKey = (environmentId: string, projectId: string) =>
  `${environmentId}:${projectId}`;

export interface CardPromptCopy {
  readonly ask: (title: string) => string;
  readonly sources: string;
  readonly draft: string;
  readonly noSlack: string;
}

/** The ask, the body, the source links, any draft, then the approval reminder. */
export function buildCardPrompt(
  card: Pick<QueueCard, "title" | "body" | "draft" | "source_links">,
  copy: CardPromptCopy,
): string {
  const parts = [copy.ask(card.title.trim())];
  if (card.body?.trim()) parts.push(card.body.trim());
  if (card.source_links.length > 0) {
    parts.push([copy.sources, ...card.source_links.map((link) => `- ${link}`)].join("\n"));
  }
  if (card.draft?.trim()) parts.push([copy.draft, card.draft.trim()].join("\n"));
  parts.push(copy.noSlack);
  return parts.join("\n\n");
}

/** A captured task as a thread's first message: the user's words, then the approval reminder. */
export function buildCapturePrompt(text: string, copy: Pick<CardPromptCopy, "noSlack">): string {
  return [text.trim(), copy.noSlack].join("\n\n");
}

export interface LinearIssueFields {
  readonly team: string;
  readonly title: string;
  readonly description: string;
}

export interface LinearPromptCopy {
  readonly intro: string;
  readonly team: string;
  readonly title: string;
  readonly assignee: string;
  readonly me: string;
  readonly description: string;
  readonly rules: string;
  readonly reply: string;
}

export const DEFAULT_LINEAR_TEAM = "";

/**
 * The first message of the short thread that files a Linear issue. The browser never calls
 * Linear; the agent does, with these fields and nothing else.
 */
export function buildLinearPrompt(fields: LinearIssueFields, copy: LinearPromptCopy): string {
  return [
    copy.intro,
    [
      `${copy.team}: ${fields.team.trim()}`,
      `${copy.title}: ${fields.title.trim()}`,
      `${copy.assignee}: ${copy.me}`,
      `${copy.description}:`,
      '"""',
      fields.description.trim(),
      '"""',
    ].join("\n"),
    [copy.rules, copy.reply].join("\n"),
  ].join("\n\n");
}

/** Every Linear field is required; the team is a key or name, the title one line. */
export function linearFieldsReady(fields: LinearIssueFields): boolean {
  return (
    fields.team.trim() !== "" &&
    fields.title.trim() !== "" &&
    !fields.title.includes("\n") &&
    fields.description.trim() !== ""
  );
}

/** The first line of `text`, cut at a word near `max` characters. */
export function deriveTitle(text: string, max = 80): string {
  const line = text.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  const chars = Array.from(line);
  if (chars.length <= max) return line;
  const cut = chars.slice(0, max - 1).join("");
  // A cut that lands just before a space already ends on a whole word.
  const space = chars[max - 1] === " " ? cut.length : cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** `PATCH /cards/:id`: the card now lives in this thread. */
export function cardLinkPatch(threadId: string) {
  return { thread_id: threadId, add_source_links: [`t3:${threadId}`] } as const;
}

export type WorkVia = "new-thread" | "existing-thread";

/** `POST /cards/:id/reply-log`: the user handed the card to a thread with this text. */
export function instructedLogEntry(text: string, threadId: string, via: WorkVia): ReplyLogEntry {
  return { action: "instructed", text, meta: { thread_id: threadId, via } };
}

/** `POST /cards` for a captured task. The capture id is its only source, so it is its identity. */
export function captureCardBody(input: {
  readonly text: string;
  readonly spaceId: string | null;
  readonly captureId: string;
}) {
  const text = input.text.trim();
  const title = deriveTitle(text, 120);
  return {
    kind: "action",
    // Capture uses the nearest queue category for a task.
    action_kind: "prepare",
    title,
    ...(text === title ? {} : { body: text }),
    source_links: [`capture:${input.captureId}`],
    // The user entered the task directly.
    confidence: 1,
    ...(input.spaceId === null ? {} : { space_id: input.spaceId }),
  } as const;
}

/** A folder name must match exactly one root. A path must match the whole root. */
export function workspaceProject<
  T extends { readonly workspaceRoot: string; readonly environmentId?: string },
>(
  projects: ReadonlyArray<T>,
  workspace: string = profile.workspace,
  primaryEnvironmentId?: string | null,
): T | null {
  const normalize = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");
  const target = normalize(workspace.trim());
  if (!target) return null;
  const matches = projects.filter(({ workspaceRoot, environmentId }) => {
    if (primaryEnvironmentId !== undefined && environmentId !== primaryEnvironmentId) return false;
    const root = normalize(workspaceRoot);
    const candidate = target.includes("/") ? root : root.slice(root.lastIndexOf("/") + 1);
    return /^(?:[a-z]:\/|\/\/)/i.test(root)
      ? candidate.toLowerCase() === target.toLowerCase()
      : candidate === target;
  });
  return matches.length === 1 ? matches[0]! : null;
}

/** Prefer the Space lead's project, then the configured workspace, otherwise ask. */
export function defaultProjectKey(input: {
  readonly workspace?: string;
  readonly primaryEnvironmentId?: string | null | undefined;
  readonly projects: ReadonlyArray<WorkProject>;
  readonly space: Pick<Space, "lead_thread_id"> | null;
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly environmentId: string;
    readonly projectId: string;
  }>;
}): string | null {
  const leadId = input.space?.lead_thread_id ?? null;
  const lead = leadId === null ? null : input.threads.find((thread) => thread.id === leadId);
  if (lead) {
    const key = projectKey(lead.environmentId, lead.projectId);
    if (input.projects.some((project) => project.key === key)) return key;
  }
  return workspaceProject(input.projects, input.workspace, input.primaryEnvironmentId)?.key ?? null;
}
