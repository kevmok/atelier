import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildLaunchCommand, defaultModelSelection } from "./launch.logic";

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CODEX = ProviderInstanceId.make("codex");
const PROJECT = ProjectId.make("project-workspace");

describe("buildLaunchCommand", () => {
  it("creates the thread in the project's checkout and sends the first message in one call", () => {
    const modelSelection = { instanceId: CLAUDE, model: "claude-opus-5-5" };
    const group = { id: "grp-atlas", name: "Atlas" };
    expect(
      buildLaunchCommand({
        environmentId: EnvironmentId.make("env-1"),
        projectId: PROJECT,
        threadId: ThreadId.make("thread-new"),
        messageId: MessageId.make("message-1"),
        text: "Help me with this",
        title: "Reply to Maya",
        modelSelection,
        runtimeMode: "full-access",
        group,
        createdAt: "2026-12-10T18:00:00.000Z",
      }),
    ).toEqual({
      environmentId: "env-1",
      input: {
        threadId: "thread-new",
        message: {
          messageId: "message-1",
          role: "user",
          text: "Help me with this",
          attachments: [],
        },
        modelSelection,
        titleSeed: "Reply to Maya",
        runtimeMode: "full-access",
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId: PROJECT,
            title: "Reply to Maya",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdAt: "2026-12-10T18:00:00.000Z",
            group,
          },
        },
        createdAt: "2026-12-10T18:00:00.000Z",
      },
    });
  });

  it("leaves the group out when there is no Space", () => {
    const command = buildLaunchCommand({
      environmentId: EnvironmentId.make("env-1"),
      projectId: PROJECT,
      threadId: ThreadId.make("thread-new"),
      messageId: MessageId.make("message-1"),
      text: "x",
      title: "x",
      modelSelection: { instanceId: CLAUDE, model: "claude-opus-5-5" },
      runtimeMode: "approval-required",
      group: null,
      createdAt: "2026-12-10T18:00:00.000Z",
    });
    expect(command.input.bootstrap?.createThread).not.toHaveProperty("group");
  });
});

describe("defaultModelSelection", () => {
  const sticky = {
    provider: CODEX,
    byProvider: { [CODEX]: { instanceId: CODEX, model: "gpt-5.5-codex" } },
  };
  const base = {
    settings: DEFAULT_SERVER_SETTINGS,
    providers: [],
    projectId: PROJECT,
    now: Date.parse("2026-12-10T18:00:00.000Z"),
  };

  it("prefers the project's configured default over the last-used model", () => {
    expect(
      defaultModelSelection({
        ...base,
        project: { defaultModelSelection: { instanceId: CLAUDE, model: "claude-sonnet-5" } },
        sticky,
      }),
    ).toEqual({ instanceId: CLAUDE, model: "claude-sonnet-5" });
  });

  it("uses the composer's last-used model when the project has none", () => {
    expect(defaultModelSelection({ ...base, project: null, sticky })).toEqual({
      instanceId: CODEX,
      model: "gpt-5.5-codex",
    });
  });

  it("has nothing to offer with no provider and no history", () => {
    expect(
      defaultModelSelection({ ...base, project: null, sticky: { provider: null, byProvider: {} } }),
    ).toBeNull();
  });
});
