/* oxlint-disable t3code/no-untranslated-copy -- sample projects and models for tests and `?fixtures=1`, not app copy */
import { ProviderInstanceId, type ModelSelection } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import type { QueueCard } from "../queue/model";
import { fixtureSpaceCards, fixtureSpaces, fixtureSpaceThreads } from "../spaces/fixtures";
import type { WorkQueue } from "./api";
import { projectKey, type WorkProject } from "./work.logic";
import { createFixtureWorkWorld, type ModelFieldProps, type WorkFixtureCall } from "./world";

const ENVIRONMENT = "env-fixture";

function project(id: string, title: string): WorkProject {
  return {
    key: projectKey(ENVIRONMENT, id),
    environmentId: ENVIRONMENT,
    id,
    title,
    workspaceRoot: `/demo/code/${title}`,
  };
}

export const WORK_FIXTURE_PROJECTS: ReadonlyArray<WorkProject> = [
  project("project-atelier", "atelier"),
  project("project-atlas", "atlas-reports"),
  project("project-workspace", "workspace"),
];

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CODEX = ProviderInstanceId.make("codex");

const FIXTURE_MODELS: ReadonlyArray<{
  readonly label: string;
  readonly selection: ModelSelection;
}> = [
  { label: "Claude Opus 5.5", selection: { instanceId: CLAUDE, model: "claude-opus-5-5" } },
  { label: "Claude Sonnet 5", selection: { instanceId: CLAUDE, model: "claude-sonnet-5" } },
  { label: "GPT-5.5 Codex", selection: { instanceId: CODEX, model: "gpt-5.5-codex" } },
];

const modelValue = (selection: ModelSelection) => `${selection.instanceId}:${selection.model}`;

/** A plain select over three sample models; the first is the "default". */
export function FixtureModelField({ value, onChange, disabled }: ModelFieldProps) {
  const gt = useGT();
  const shown = value ?? FIXTURE_MODELS[0]!.selection;
  const label =
    FIXTURE_MODELS.find((model) => modelValue(model.selection) === modelValue(shown))?.label ??
    shown.model;
  return (
    <Select
      value={modelValue(shown)}
      disabled={disabled === true}
      onValueChange={(next) => {
        const picked = FIXTURE_MODELS.find((model) => modelValue(model.selection) === next);
        if (picked) onChange(picked.selection);
      }}
    >
      <SelectTrigger aria-label={gt`Model`} className="w-full">
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {FIXTURE_MODELS.map((model) => (
          <SelectItem key={modelValue(model.selection)} value={modelValue(model.selection)}>
            {model.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export type WorkQueueFixtureCall =
  | { readonly type: "link"; readonly cardId: string; readonly threadId: string }
  | { readonly type: "log"; readonly cardId: string; readonly text: string; readonly via: string }
  | { readonly type: "create"; readonly body: unknown };

/** An in-memory queue for the work dialogs: writes answer like the server and report the call. */
function createMemoryWorkQueue(
  cards: ReadonlyArray<QueueCard>,
  onCall: (call: WorkQueueFixtureCall) => void = () => {},
): WorkQueue {
  const byId = new Map(cards.map((card) => [card.id, card]));
  let created = 0;
  return {
    link: async (cardId, threadId) => {
      onCall({ type: "link", cardId, threadId });
      const card = byId.get(cardId);
      if (!card) throw new Error(`No card ${cardId}`);
      const link = `t3:${threadId}`;
      const next: QueueCard = {
        ...card,
        thread_id: threadId,
        source_links: card.source_links.includes(link)
          ? card.source_links
          : [...card.source_links, link],
      };
      byId.set(cardId, next);
      return next;
    },
    logInstructed: async (cardId, text, _threadId, via) => {
      onCall({ type: "log", cardId, text, via });
    },
    createCard: async (body) => {
      onCall({ type: "create", body });
      created += 1;
      const at = new Date().toISOString();
      const card: QueueCard = {
        id: `qc-captured-${created}`,
        kind: body.kind,
        action_kind: body.action_kind,
        title: body.title,
        body: body.body ?? null,
        draft: null,
        source_links: body.source_links,
        thread_id: null,
        space_id: body.space_id ?? null,
        score: 0,
        urgency: "normal",
        deadline: null,
        from_person: null,
        asked_twice: false,
        status: "open",
        snoozed_until: null,
        created_at: at,
        updated_at: at,
        resolution_note: null,
        resolved_at: null,
        reopened_at: null,
        send_to: null,
        user_draft: null,
        user_draft_base: null,
        held_at: null,
        confirm: null,
      };
      byId.set(card.id, card);
      return card;
    },
  };
}

function describeCall(call: WorkFixtureCall | WorkQueueFixtureCall): string | null {
  switch (call.type) {
    case "launch":
      return `Would start a thread in ${call.projectKey.split(":")[1]}`;
    case "send":
      return "Would send to the thread";
    case "create":
      return "Would add the card to the queue";
    default:
      return null;
  }
}

/**
 * The world `?fixtures=1` pages use: sample projects, Spaces and threads. Launches, sends and
 * queue writes go nowhere; a toast says what would have happened.
 */
export function useRouteFixtureWorkWorld() {
  const [world] = useState(() => {
    const nowMs = Date.now();
    const report = (call: WorkFixtureCall | WorkQueueFixtureCall) => {
      const title = describeCall(call);
      if (title !== null) toastManager.add({ type: "info", title, description: "Sample data." });
    };
    return createFixtureWorkWorld({
      projects: WORK_FIXTURE_PROJECTS,
      spaces: fixtureSpaces(nowMs),
      threads: fixtureSpaceThreads(nowMs),
      ModelField: FixtureModelField,
      queue: createMemoryWorkQueue(fixtureSpaceCards(nowMs), report),
      onCall: report,
    });
  });
  return world;
}
