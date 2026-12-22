// The rows a Space lists: chats and pull requests, set on the page with a status mark, a title,
// a muted second line and a right-aligned meta, the way Glasshouse lists them.

import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { T, useGT, useMessages, plural, part } from "gt-react";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  GitForkIcon,
  MoreHorizontalIcon,
  WorkflowIcon,
} from "lucide-react";
import { isValidElement, useId, type ReactNode } from "react";

import { PULL_REQUEST_STATE_PRESENTATION } from "../../components/pullRequest/pullRequestIcons";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { cn } from "~/lib/utils";
import { formatRelativeTime } from "../../timestampFormat";
import type { StatusTone } from "../ui";
import { chatPreview, type SpaceActivity, type SpaceChat } from "./spaces.logic";
import { SpaceActivityDot, ThreadStatusText } from "./SpaceStatus";

export function activityTone(activity: SpaceActivity): StatusTone {
  return activity === "attention" ? "attention" : activity === "running" ? "running" : "idle";
}

/** "12m" (or "12m ago" with `long`), measured against the world's clock so samples hold still. */
export function SpaceAge({
  since,
  now,
  long = false,
  className,
}: {
  since: string;
  now: string;
  long?: boolean;
  className?: string;
}) {
  const resolve = useMessages();
  const parts = formatRelativeTime(since, Date.parse(now), resolve);
  if (parts === null) return null;
  return (
    <span className={cn("shrink-0 tabular-nums", className)}>
      {long ? parts.label : parts.value}
    </span>
  );
}

/**
 * A small outlined tag that sits inline with a row title ("Lead"). Smaller than `TagPill`, which
 * stands alone under a page title. Belongs in `ui/` next to it.
 */
export function InlineTag({
  id,
  children,
  quiet = false,
}: {
  id?: string;
  children: ReactNode;
  quiet?: boolean;
}) {
  return (
    <span
      id={id}
      className={cn(
        "inline-flex h-5.5 shrink-0 items-center rounded-md border border-border px-1.5 text-xs",
        quiet ? "text-muted-foreground/80" : "text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function detailKey(node: ReactNode): string {
  return isValidElement(node) && node.key !== null ? node.key : "detail";
}

// Statuses worth repeating at the right of a row whose second line shows a message instead.
const NOTABLE_STATUSES = new Set([
  "approval",
  "input",
  "request",
  "failed",
  "limited",
  "working",
  "preparing",
]);

/** Where the chat came from and what it started, as pieces of its second line. */
function lineageParts(chat: SpaceChat, gt: ReturnType<typeof useGT>): ReactNode[] {
  const parts: ReactNode[] = [];
  if (chat.lineage) {
    const parent = chat.lineage.parentTitle ?? gt`another thread`;
    parts.push(
      <span key="parent" className="inline-flex max-w-1/2 min-w-0 shrink-0 items-center gap-1">
        {chat.lineage.kind === "fork" ? (
          <GitForkIcon aria-hidden className="size-3 shrink-0" />
        ) : (
          <WorkflowIcon aria-hidden className="size-3 shrink-0" />
        )}
        <span className="truncate">
          {chat.lineage.kind === "fork"
            ? gt`Forked from ${{ parent }}`
            : gt`Subagent of ${{ parent }}`}
        </span>
      </span>,
    );
  }
  if (chat.children > 0) {
    parts.push(
      <span key="children" className="shrink-0">
        {chat.runningChildren > 0
          ? gt`${plural(
              { count: chat.runningChildren },
              {
                one: part`${{ count: chat.runningChildren }} child running`,
                other: part`${{ count: chat.runningChildren }} children running`,
              },
            )}`
          : gt`${plural(
              { count: chat.children },
              {
                one: part`${{ count: chat.children }} child thread`,
                other: part`${{ count: chat.children }} child threads`,
              },
            )}`}
      </span>,
    );
  }
  return parts;
}

/**
 * One chat in a Space: dot, title (and Lead tag), a muted line with the latest message or the
 * status, and the age. Its menu sets a new lead or takes the chat out of the Space.
 */
export function ChatRow({
  chat,
  now,
  canManage,
  onOpen,
  onSetLead,
  onRemove,
}: {
  chat: SpaceChat;
  now: string;
  canManage: boolean;
  onOpen: () => void;
  onSetLead: () => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const { thread } = chat;
  const preview = chatPreview(thread);
  const details = lineageParts(chat, gt);
  details.push(
    preview === null ? (
      <span key="status" className="shrink-0">
        <ThreadStatusText status={chat.status} />
      </span>
    ) : (
      <span key="preview" className="min-w-0 truncate">
        {preview}
      </span>
    ),
  );
  const showStatus = preview !== null && NOTABLE_STATUSES.has(chat.status);
  // The button is named by the title alone; its role, details and status describe it.
  const describedBy = [
    chat.role === "lead" || chat.role === "former-lead" ? `${id}-role` : null,
    `${id}-detail`,
    `${id}-meta`,
  ]
    .filter((entry) => entry !== null)
    .join(" ");
  return (
    <li className="group/chat relative -mx-3 flex list-none items-center gap-1 rounded-xl pe-2 after:pointer-events-none after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-border/60 last:after:hidden transition-colors duration-150 ease-out hover:bg-accent/40 has-data-popup-open:bg-accent/40">
      <button
        type="button"
        onClick={onOpen}
        aria-label={thread.title}
        aria-describedby={describedBy}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl py-2.5 ps-3 pe-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex h-6 shrink-0 items-center">
          <SpaceActivityDot activity={chat.activity} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-body text-foreground">{thread.title}</span>
            {chat.role === "lead" ? (
              <InlineTag id={`${id}-role`}>
                {gt({ context: "the project's lead thread" })`Lead`}
              </InlineTag>
            ) : chat.role === "former-lead" ? (
              <InlineTag id={`${id}-role`} quiet>
                {gt`Former lead`}
              </InlineTag>
            ) : null}
          </span>
          <span
            id={`${id}-detail`}
            className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground"
          >
            {details.flatMap((detail, index) =>
              index === 0
                ? [detail]
                : [
                    <span key={`${detailKey(detail)}-dot`} aria-hidden className="shrink-0">
                      ·
                    </span>,
                    detail,
                  ],
            )}
          </span>
        </span>
        <span
          id={`${id}-meta`}
          className="flex h-6 shrink-0 items-center gap-1.5 text-meta text-muted-foreground"
        >
          {showStatus ? (
            <>
              <ThreadStatusText status={chat.status} />
              <span aria-hidden>·</span>
            </>
          ) : null}
          <SpaceAge since={thread.updatedAt} now={now} />
        </span>
      </button>
      {canManage && chat.role !== "lead" ? (
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                aria-label={gt`Actions for ${{ title: thread.title }}`}
                // Quiet until the row is hovered or focused, so the list reads as titles and ages.
                className="relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 before:absolute before:-inset-y-1.5 before:inset-x-0 outline-none transition-[opacity,background-color,color] duration-150 ease-out group-focus-within/chat:opacity-100 group-hover/chat:opacity-100 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent data-popup-open:opacity-100 pointer-coarse:opacity-100"
              />
            }
          >
            <MoreHorizontalIcon aria-hidden className="size-4" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={onSetLead}>
              <T>Set as lead</T>
            </MenuItem>
            <MenuItem onClick={onRemove}>
              <T>Remove from project</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : (
        <span aria-hidden className="size-7 shrink-0" />
      )}
    </li>
  );
}

function ChecksMark({
  state,
}: {
  state: NonNullable<ThreadPullRequestLink["snapshot"]>["checksState"];
}) {
  const gt = useGT();
  if (state === undefined || state === null) return null;
  const label =
    state === "passing"
      ? gt`Checks passing`
      : state === "failing"
        ? gt`Checks failing`
        : gt`Checks running`;
  const Icon =
    state === "passing" ? CircleCheckIcon : state === "failing" ? CircleXIcon : CircleDashedIcon;
  return (
    <span role="img" aria-label={label} className="inline-flex shrink-0">
      <Icon
        aria-hidden
        className={cn(
          "size-4",
          state === "passing" && "text-success",
          state === "failing" && "text-destructive-foreground",
          state === "pending" && "text-running",
        )}
      />
    </span>
  );
}

/** One pull request: icon, title, "repo · #num" in mono, then +adds −dels and the checks. */
export function PullRequestRow({
  pullRequest,
  onOpen,
}: {
  pullRequest: ThreadPullRequestLink;
  onOpen: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const snapshot = pullRequest.snapshot;
  const title = snapshot?.title ?? gt`Pull request #${{ number: pullRequest.number }}`;
  const draft = snapshot?.isDraft === true;
  const { Icon, toneClassName } = PULL_REQUEST_STATE_PRESENTATION[draft ? "draft" : "open"];
  const hasSize = snapshot?.additions !== undefined || snapshot?.deletions !== undefined;
  return (
    <li className="relative -mx-3 list-none after:pointer-events-none after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-border/60 last:after:hidden">
      <button
        type="button"
        onClick={onOpen}
        aria-label={title}
        aria-describedby={`${id}-meta ${id}-stats`}
        className="flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors duration-150 ease-out hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex h-6 shrink-0 items-center">
          <Icon aria-hidden className={cn("size-4", toneClassName)} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="min-w-0 truncate text-body font-medium text-foreground">{title}</span>
          <span
            id={`${id}-meta`}
            className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground"
          >
            <span className="min-w-0 truncate">{pullRequest.repository}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0">#{pullRequest.number}</span>
            {draft ? (
              <>
                <span aria-hidden>·</span>
                <span className="shrink-0 font-sans">
                  <T>Draft</T>
                </span>
              </>
            ) : null}
          </span>
        </span>
        <span id={`${id}-stats`} className="flex h-6 shrink-0 items-center gap-3">
          {hasSize ? (
            <span className="flex items-center gap-1.5 font-mono text-meta tabular-nums">
              {snapshot?.additions !== undefined ? (
                <span className="text-success">+{snapshot.additions}</span>
              ) : null}
              {snapshot?.deletions !== undefined ? (
                <span className="text-destructive-foreground">−{snapshot.deletions}</span>
              ) : null}
            </span>
          ) : null}
          <ChecksMark state={snapshot?.checksState} />
        </span>
      </button>
    </li>
  );
}
