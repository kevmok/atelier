import { T, useGT, plural, part } from "gt-react";
import { ArrowRightIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Section, StatusDot } from "../ui";
import type { Space } from "./model";
import { NextStep, ProjectLinks, SuggestedProject, WhatChanged } from "./ProjectParts";
import {
  pullRequestTotal,
  type SpaceActivity,
  type SpaceChat,
  type SpaceMembers,
  type SpacePullRequests,
} from "./spaces.logic";
import { activityTone, ChatRow, PullRequestRow, SpaceAge } from "./SpaceRows";
import { useSpaceOperations } from "./useSpaceOperations";
import type { SpacesWorld } from "./world";

/** How many chats and pull requests the overview lists before "View all". */
export const OVERVIEW_ROWS = 5;

function ViewAll({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="cursor-pointer rounded-sm text-meta text-foreground underline decoration-muted-foreground/50 underline-offset-4 outline-none transition-colors duration-150 ease-out hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <T>View all</T>
    </button>
  );
}

/** A region with a Section heading, so screen readers and tests can find it by name. */
function Region({
  label,
  title,
  count,
  action,
  children,
}: {
  label: string;
  title: ReactNode;
  count?: number | null;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div role="region" aria-label={label}>
      <Section title={title} count={count ?? null} action={action}>
        {children}
      </Section>
    </div>
  );
}

function CatchUp({
  space,
  lead,
  activity,
  needsYou,
  now,
  onOpenLead,
}: {
  space: Space;
  lead: SpaceMembers["lead"];
  activity: SpaceActivity;
  needsYou: boolean;
  now: string;
  onOpenLead: () => void;
}) {
  const gt = useGT();
  return (
    <section
      aria-label={gt`Catch-up`}
      className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card px-6 py-5"
    >
      <div className="flex min-h-6 flex-wrap items-center gap-x-2.5 gap-y-1 text-meta">
        <StatusDot tone={activityTone(activity)} />
        <span className="font-medium text-muted-foreground">
          {gt`Catch-up from ${{ name: space.name }}`}
        </span>
        {space.catchup_at ? (
          <>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <SpaceAge
              since={space.catchup_at}
              now={now}
              long
              className="font-mono text-xs text-muted-foreground"
            />
          </>
        ) : null}
        <span className="flex-1" />
        {needsYou ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <StatusDot tone="attention" />
            {gt({ context: "a project's state" })`Needs you`}
          </span>
        ) : null}
        {lead ? (
          <button
            type="button"
            onClick={onOpenLead}
            className="group/lead -me-1.5 inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-foreground outline-none transition-colors duration-150 ease-out hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <T>Open lead chat</T>
            <ArrowRightIcon
              aria-hidden
              className="size-3.5 transition-transform duration-150 ease-out group-hover/lead:translate-x-0.5 motion-reduce:transition-none"
            />
          </button>
        ) : null}
      </div>
      {space.catchup ? (
        <p className="max-w-prose text-title text-pretty whitespace-pre-line text-foreground">
          {space.catchup}
        </p>
      ) : (
        <p className="text-body text-muted-foreground">
          {lead ? (
            <T>No catch-up yet. The lead writes one here as the work moves.</T>
          ) : (
            <T>No lead yet. Pick one under Chats, then it writes a catch-up here.</T>
          )}
        </p>
      )}
    </section>
  );
}

/** The Space's chats: the lead first, then whoever needs the user. `limit` keeps the overview short. */
export function SpaceChatList({
  world,
  space,
  members,
  chats,
  limit,
  onViewAll,
  onAddThreads,
}: {
  world: SpacesWorld;
  space: Space;
  members: SpaceMembers;
  chats: ReadonlyArray<SpaceChat>;
  limit?: number;
  onViewAll?: () => void;
  onAddThreads: () => void;
}) {
  const gt = useGT();
  const operations = useSpaceOperations(world);
  const shown = limit === undefined ? chats : chats.slice(0, limit);
  const hiddenFormerLeads = members.members.length - chats.length;
  return (
    <Region
      label={gt`Chats`}
      title={<T>Chats</T>}
      count={chats.length}
      action={
        onViewAll && chats.length > 0 ? (
          <ViewAll onClick={onViewAll} label={gt`View all chats`} />
        ) : null
      }
    >
      {chats.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 py-1 text-body text-muted-foreground">
          <span className="min-w-0 flex-1">
            <T>No threads in this project yet. Bring in the ones that belong to this work.</T>
          </span>
          <Button size="sm" variant="outline" onClick={onAddThreads}>
            <PlusIcon aria-hidden />
            <T>Add threads</T>
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col">
          {shown.map((chat) => (
            <ChatRow
              key={`${chat.thread.environmentId}:${chat.thread.id}`}
              chat={chat}
              now={world.now}
              canManage={world.canOperate(chat.thread)}
              onOpen={() => world.openThread(chat.thread)}
              onSetLead={() => void operations.setLead(space, chat.thread)}
              onRemove={() => void operations.remove(chat.thread)}
            />
          ))}
        </ul>
      )}
      {members.leadOutsideGroup && members.lead !== null && world.canOperate(members.lead) ? (
        <p className="flex items-center gap-2 text-meta text-muted-foreground">
          <T>The lead isn't in this project's thread group yet.</T>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => members.lead && void operations.addThreads(space, [members.lead])}
          >
            <T>Add it</T>
          </Button>
        </p>
      ) : null}
      {hiddenFormerLeads > 0 ? (
        <p className="text-meta text-muted-foreground">
          {gt`${plural(
            { count: hiddenFormerLeads },
            {
              one: part`${{ count: hiddenFormerLeads }} quiet former lead hidden`,
              other: part`${{ count: hiddenFormerLeads }} quiet former leads hidden`,
            },
          )}`}
        </p>
      ) : null}
    </Region>
  );
}

/**
 * Open pull requests across the Space's chats. The overview lists them flat; the PRs tab
 * (`byChat`) puts each under the chat that opened it, which opens that chat.
 */
export function SpacePullRequestList({
  world,
  groups,
  limit,
  onViewAll,
  byChat = false,
}: {
  world: SpacesWorld;
  groups: ReadonlyArray<SpacePullRequests>;
  limit?: number;
  onViewAll?: () => void;
  byChat?: boolean;
}) {
  const gt = useGT();
  const total = pullRequestTotal(groups);
  const flat = groups.flatMap(({ thread, pullRequests }) =>
    pullRequests.map((pullRequest) => ({ thread, pullRequest })),
  );
  const shown = limit === undefined ? flat : flat.slice(0, limit);
  return (
    <Region
      label={gt`Open pull requests`}
      title={<T>Open PRs</T>}
      count={total}
      action={
        onViewAll && total > 0 ? <ViewAll onClick={onViewAll} label={gt`View all PRs`} /> : null
      }
    >
      {total === 0 ? (
        <p className="py-1 text-body text-muted-foreground">
          <T>No open pull requests in this project.</T>
        </p>
      ) : byChat ? (
        <div className="flex flex-col gap-5">
          {groups.map(({ thread, pullRequests }) => (
            <div key={`${thread.environmentId}:${thread.id}`} className="flex flex-col gap-0.5">
              <button
                type="button"
                onClick={() => world.openThread(thread)}
                className="w-fit max-w-full cursor-pointer truncate rounded-sm text-left text-meta font-medium text-muted-foreground outline-none transition-colors duration-150 ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                {thread.title}
              </button>
              <ul className="flex flex-col">
                {pullRequests.map((pullRequest) => (
                  <PullRequestRow
                    key={pullRequest.url}
                    pullRequest={pullRequest}
                    onOpen={() => world.openPullRequest(pullRequest.url)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <ul className="flex flex-col">
          {shown.map(({ thread, pullRequest }) => (
            <PullRequestRow
              key={`${thread.id}:${pullRequest.url}`}
              pullRequest={pullRequest}
              onOpen={() => world.openPullRequest(pullRequest.url)}
            />
          ))}
        </ul>
      )}
    </Region>
  );
}

export function ThreadGroupsOffNote() {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/8 px-4 py-3 text-body text-warning-foreground">
      <TriangleAlertIcon aria-hidden className="mt-1 size-4 shrink-0" />
      <T>
        Thread groups are off, so this project can't see its threads. Turn them on in Settings,
        Labs.
      </T>
    </p>
  );
}

/** The Overview tab: the next step, the catch-up, what waits on the user, chats, PRs and changes. */
export function SpaceOverview({
  world,
  space,
  members,
  chats,
  pullRequests,
  activity,
  needsYou,
  decisions,
  onAddThreads,
  onEditStep,
  onWork,
  onViewChats,
  onViewPullRequests,
}: {
  world: SpacesWorld;
  space: Space;
  members: SpaceMembers;
  chats: ReadonlyArray<SpaceChat>;
  pullRequests: ReadonlyArray<SpacePullRequests>;
  activity: SpaceActivity;
  needsYou: boolean;
  decisions: ReactNode;
  onAddThreads: () => void;
  onEditStep: () => void;
  onWork: (text: string) => void;
  onViewChats: () => void;
  onViewPullRequests: () => void;
}) {
  const { lead } = members;
  return (
    <div className="flex flex-col gap-10">
      {world.threadGroupsOff ? <ThreadGroupsOffNote /> : null}
      {space.status === "suggested" ? <SuggestedProject world={world} space={space} /> : null}
      <div className="flex flex-col gap-4">
        <NextStep world={world} space={space} onWork={onWork} onEdit={onEditStep} />
        <CatchUp
          space={space}
          lead={lead}
          activity={activity}
          needsYou={needsYou}
          now={world.now}
          onOpenLead={() => lead && world.openThread(lead)}
        />
        <ProjectLinks space={space} onOpen={world.openLink} />
      </div>
      {decisions}
      <SpaceChatList
        world={world}
        space={space}
        members={members}
        chats={chats}
        limit={OVERVIEW_ROWS}
        onViewAll={onViewChats}
        onAddThreads={onAddThreads}
      />
      {pullRequestTotal(pullRequests) > 0 ? (
        <SpacePullRequestList
          world={world}
          groups={pullRequests}
          limit={OVERVIEW_ROWS}
          onViewAll={onViewPullRequests}
        />
      ) : null}
      <WhatChanged world={world} space={space} />
    </div>
  );
}
