// Everything a Spaces view reads and does, from the running app or from fixtures. Views take a
// `SpacesWorld`, so the sidebar, the overview and the tests share one code path.

import { profile, storageKeyFor } from "../profile";
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type ThreadGroup,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { createStore, useStore, type StoreApi } from "zustand";

import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { toastManager } from "../../components/ui/toast";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useQuietThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { environmentServerConfigsAtom } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { CardActionResult } from "../NeedsYouCard";
import { slackApp } from "../queue/slackApp";
import { spacesApi, type SpacesTransport } from "./api";
import {
  createMemorySpacesTransport,
  FIXTURE_FORMER_LEADS,
  fixtureSpaces,
  fixtureSpaceThreads,
  type SpacesFixtureCall,
} from "./fixtures";
import { useLeadMessageSender, type LeadAttachment } from "./leadMessage";
import type { Space } from "./model";
import { nextFormerLeads, sameThreadGroup } from "./spaces.logic";
import { useStartChat } from "./startChat";
import {
  createSpacesStore,
  useLiveSpacesStore,
  type SpacesStatus,
  type SpacesStore,
} from "./store";

export interface GroupChange {
  readonly thread: EnvironmentThreadShell;
  readonly group: ThreadGroup | null;
}

export interface SpacesWorld {
  readonly fixtures: boolean;
  readonly status: SpacesStatus;
  readonly spaces: ReadonlyArray<Space>;
  readonly store: SpacesStore;
  readonly transport: SpacesTransport;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** The current minute as an ISO time, for snoozes and ages. */
  readonly now: string;
  /** Labs → Thread groups is off on the primary environment, so groups read as empty. */
  readonly threadGroupsOff: boolean;
  readonly formerLeads: (spaceId: string) => ReadonlyArray<string>;
  readonly recordLeadChange: (spaceId: string, oldLead: string | null, newLead: string) => void;
  readonly canOperate: (thread: EnvironmentThreadShell) => boolean;
  /** Moves threads into or out of groups. Returns the changes that failed, after a toast. */
  readonly setGroups: (changes: ReadonlyArray<GroupChange>) => Promise<ReadonlyArray<GroupChange>>;
  readonly openThread: (thread: EnvironmentThreadShell) => void;
  readonly openSpace: (spaceId: string) => void;
  /** Every Space, grouped under Work and Personal. */
  readonly openSpaces: () => void;
  readonly openHome: () => void;
  readonly openPullRequest: (url: string) => void;
  /** A project's link: Slack in its app, the rest in the browser. */
  readonly openLink: (url: string) => void;
  /** Starts a chat in the project with `text`, and opens it. */
  readonly startChat: (
    space: Space,
    text: string,
    attachments: ReadonlyArray<LeadAttachment>,
  ) => Promise<CardActionResult>;
  readonly sendToThread: (
    thread: EnvironmentThreadShell,
    text: string,
    attachments: ReadonlyArray<LeadAttachment>,
  ) => Promise<CardActionResult>;
}

const FORMER_LEADS_KEY = storageKeyFor("atelier:space-former-leads");
const FormerLeadsSchema = Schema.Record(Schema.String, Schema.Array(Schema.String));
const NO_FORMER_LEADS: Readonly<Record<string, ReadonlyArray<string>>> = {};

function useLiveSetGroups() {
  const gt = useGT();
  const resolve = useMessages();
  const setGroup = useOrchestrationCommand(threadEnvironment.setGroup, { reportFailure: false });
  return async (changes: ReadonlyArray<GroupChange>): Promise<ReadonlyArray<GroupChange>> => {
    const results = await Promise.all(
      changes.map(({ thread, group }) =>
        setGroup({
          environmentId: thread.environmentId,
          // A thread that changed group since this view read it keeps its newer group.
          input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
        }),
      ),
    );
    const failed = changes.filter((_, index) => results[index]?._tag === "Failure");
    const first = results.find((result) => result._tag === "Failure");
    if (first === undefined) return failed;
    toastManager.add({
      type: "error",
      title: gt`Some threads could not be updated`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(first), resolve) ??
        gt`Check the connection and try again.`,
    });
    return failed;
  };
}

/** The user's Spaces, threads and T3 commands. */
export function useLiveSpacesWorld(): SpacesWorld {
  const navigate = useNavigate();
  const store = useLiveSpacesStore();
  const status = useStore(store, (state) => state.status);
  const spaces = useStore(store, (state) => state.spaces);
  const threads = useQuietThreadShells();
  const nowMinute = useNowMinute();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const configs = useAtomValue(environmentServerConfigsAtom);
  // Unknown until the primary server's config loads; only a loaded "off" warns.
  const primaryConfig =
    primaryEnvironmentId === null ? undefined : configs.get(primaryEnvironmentId);
  const [formerLeads, setFormerLeads] = useLocalStorage(
    FORMER_LEADS_KEY,
    NO_FORMER_LEADS,
    FormerLeadsSchema,
  );
  const setGroups = useLiveSetGroups();
  const sendToThread = useLeadMessageSender();
  const openInBrowser = useOpenInSystemBrowser(null);
  const openRef = (ref: ScopedThreadRef) =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  const openThread = (thread: EnvironmentThreadShell) =>
    openRef({ environmentId: thread.environmentId, threadId: thread.id });
  const startChat = useStartChat(openRef);
  return {
    fixtures: false,
    status,
    spaces,
    store,
    transport: spacesApi,
    threads,
    now: `${nowMinute}:00.000Z`,
    threadGroupsOff:
      primaryConfig !== undefined && primaryConfig.settings.threadGroupsEnabled !== true,
    formerLeads: (spaceId) => formerLeads[spaceId] ?? [],
    recordLeadChange: (spaceId, oldLead, newLead) =>
      setFormerLeads((current) => ({
        ...current,
        [spaceId]: nextFormerLeads(current[spaceId] ?? [], oldLead, newLead),
      })),
    canOperate: (thread) =>
      readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
    setGroups,
    openThread,
    openSpace: (spaceId) => void navigate({ to: "/spaces/$spaceId", params: { spaceId } }),
    openSpaces: () => void navigate({ to: "/spaces" }),
    openHome: () => void navigate({ to: "/home" }),
    openPullRequest: (url) => void openInBrowser(url).catch(() => undefined),
    openLink: (url) => {
      const inApp = /^https:\/\/([^/]+\.)?slack\.com\//.test(url) ? slackApp?.open(url) : undefined;
      void Promise.resolve(inApp ?? false)
        .then((opened) => (opened ? undefined : openInBrowser(url)))
        .catch(() => undefined);
    },
    startChat,
    sendToThread,
  };
}

export type SpacesWorldCall =
  | SpacesFixtureCall
  | { readonly type: "group"; readonly threadId: string; readonly group: ThreadGroup | null }
  | { readonly type: "open-thread"; readonly threadId: string }
  | { readonly type: "open-space"; readonly spaceId: string }
  | { readonly type: "open-spaces" }
  | { readonly type: "open-home" }
  | { readonly type: "open-pull-request"; readonly url: string }
  | { readonly type: "open-link"; readonly url: string }
  | {
      readonly type: "start-chat";
      readonly spaceId: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<string>;
    }
  | {
      readonly type: "send";
      readonly threadId: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<string>;
    };

interface FixtureThreadsState {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly formerLeads: Readonly<Record<string, ReadonlyArray<string>>>;
}

/** Sample Spaces and threads that live in memory; writes change them and report each call. */
export interface FixtureSpaces {
  readonly nowMs: number;
  readonly store: SpacesStore;
  readonly transport: SpacesTransport;
  readonly threads: StoreApi<FixtureThreadsState>;
  readonly onCall: (call: SpacesWorldCall) => void;
  /** Whether opening a Space changes the route (the app) or only reports the call (tests). */
  readonly navigates: boolean;
  /** Thread ids whose group changes fail, as a refused `thread.group.set` would. For tests. */
  readonly refuseGroupChanges: Set<string>;
}

export function createFixtureSpaces(
  nowMs: number,
  options: { readonly onCall?: (call: SpacesWorldCall) => void; readonly navigates?: boolean } = {},
): FixtureSpaces {
  const onCall = options.onCall ?? (() => {});
  const spaces = fixtureSpaces(nowMs);
  return {
    nowMs,
    store: createSpacesStore(spaces),
    transport: createMemorySpacesTransport(spaces, onCall),
    threads: createStore<FixtureThreadsState>()(() => ({
      threads: fixtureSpaceThreads(nowMs),
      formerLeads: FIXTURE_FORMER_LEADS,
    })),
    onCall,
    navigates: options.navigates ?? false,
    refuseGroupChanges: new Set(),
  };
}

let sharedFixtures: FixtureSpaces | null = null;

/** One sample world for `?fixtures=1`, so the sidebar and the overview show the same Spaces. */
export function sharedFixtureSpaces(nowMs: number): FixtureSpaces {
  sharedFixtures ??= createFixtureSpaces(nowMs, { navigates: true });
  return sharedFixtures;
}

function withGroup(thread: EnvironmentThreadShell, group: ThreadGroup | null) {
  const { group: _old, ...rest } = thread;
  const { group: _oldSource, ...source } = thread.source;
  return group === null ? { ...rest, source } : { ...rest, group, source: { ...source, group } };
}

export function useFixtureSpacesWorld(fixture: FixtureSpaces): SpacesWorld {
  const gt = useGT();
  const navigate = useNavigate();
  const status = useStore(fixture.store, (state) => state.status);
  const spaces = useStore(fixture.store, (state) => state.spaces);
  const threads = useStore(fixture.threads, (state) => state.threads);
  const formerLeads = useStore(fixture.threads, (state) => state.formerLeads);
  const { onCall } = fixture;
  return {
    fixtures: true,
    status,
    spaces,
    store: fixture.store,
    transport: fixture.transport,
    threads,
    now: new Date(fixture.nowMs).toISOString(),
    threadGroupsOff: false,
    formerLeads: (spaceId) => formerLeads[spaceId] ?? [],
    recordLeadChange: (spaceId, oldLead, newLead) =>
      fixture.threads.setState((state) => ({
        formerLeads: {
          ...state.formerLeads,
          [spaceId]: nextFormerLeads(state.formerLeads[spaceId] ?? [], oldLead, newLead),
        },
      })),
    canOperate: () => true,
    setGroups: async (changes) => {
      const current = new Map(
        fixture.threads.getState().threads.map((thread) => [thread.id as string, thread.group]),
      );
      const applied = new Map<string, ThreadGroup | null>();
      const failed: GroupChange[] = [];
      for (const change of changes) {
        const { thread, group } = change;
        onCall({ type: "group", threadId: thread.id, group });
        // Like the server, a thread whose group changed since the caller read it is refused.
        if (
          fixture.refuseGroupChanges.has(thread.id) ||
          !sameThreadGroup(current.get(thread.id), thread.group)
        ) {
          failed.push(change);
        } else {
          applied.set(thread.id, group);
        }
      }
      fixture.threads.setState((state) => ({
        threads: state.threads.map((thread) =>
          applied.has(thread.id) ? withGroup(thread, applied.get(thread.id) ?? null) : thread,
        ),
      }));
      if (failed.length > 0) {
        toastManager.add({
          type: "error",
          title: gt`Some threads could not be updated`,
          description: gt`Check the connection and try again.`,
        });
      }
      return failed;
    },
    openThread: (thread) => onCall({ type: "open-thread", threadId: thread.id }),
    openSpace: (spaceId) => {
      onCall({ type: "open-space", spaceId });
      if (fixture.navigates) {
        void navigate({
          to: "/spaces/$spaceId",
          params: { spaceId },
          search: profile.demo ? {} : { fixtures: true },
        });
      }
    },
    openSpaces: () => {
      onCall({ type: "open-spaces" });
      if (fixture.navigates)
        void navigate({ to: "/spaces", search: profile.demo ? {} : { fixtures: true } });
    },
    openHome: () => {
      onCall({ type: "open-home" });
      if (fixture.navigates)
        void navigate({ to: "/home", search: profile.demo ? {} : { fixtures: true } });
    },
    openPullRequest: (url) => onCall({ type: "open-pull-request", url }),
    openLink: (url) => onCall({ type: "open-link", url }),
    startChat: async (space, text, attachments) => {
      onCall({
        type: "start-chat",
        spaceId: space.id,
        text,
        attachments: attachments.map((attachment) => attachment.name),
      });
      return { ok: true };
    },
    sendToThread: async (thread, text, attachments) => {
      onCall({
        type: "send",
        threadId: thread.id,
        text,
        attachments: attachments.map((attachment) => attachment.name),
      });
      return { ok: true };
    },
  };
}
