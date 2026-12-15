import { describe, expect, it } from "vite-plus/test";

import {
  buildCapturePrompt,
  buildCardPrompt,
  buildLinearPrompt,
  captureCardBody,
  cardLinkPatch,
  defaultProjectKey,
  deriveTitle,
  instructedLogEntry,
  linearFieldsReady,
  type CardPromptCopy,
  type LinearPromptCopy,
  type WorkProject,
} from "./work.logic";

const CARD_COPY: CardPromptCopy = {
  ask: (title) => `Help me with this item from my Atelier queue: ${title}`,
  sources: "Sources:",
  draft: "Draft so far:",
  noSlack: "Draft messages here and wait for my approval before posting or sending them.",
};

const LINEAR_COPY: LinearPromptCopy = {
  intro: "Create one Linear issue with the Linear MCP tools, using exactly these fields:",
  team: "Team",
  title: "Title",
  assignee: "Assignee",
  me: "me",
  description: "Description, verbatim between the quotes",
  rules: "Use these values as written.",
  reply: "Reply with the issue ID.",
};

const project = (key: string, title: string, workspaceRoot = `/code/${title}`): WorkProject => {
  const [environmentId, id] = key.split(":") as [string, string];
  return { key, environmentId, id, title, workspaceRoot };
};

describe("buildCardPrompt", () => {
  it("puts the ask, body, sources and draft before the approval instruction", () => {
    expect(
      buildCardPrompt(
        {
          title: " Reply to Maya: who runs the design workshop? ",
          body: "She asked twice in #design-workshop.\n",
          draft: "I can run it Thursday.",
          source_links: ["https://chat.example.invalid/workshop", "DEMO-12"],
        },
        CARD_COPY,
      ),
    ).toBe(
      [
        "Help me with this item from my Atelier queue: Reply to Maya: who runs the design workshop?",
        "She asked twice in #design-workshop.",
        "Sources:\n- https://chat.example.invalid/workshop\n- DEMO-12",
        "Draft so far:\nI can run it Thursday.",
        "Draft messages here and wait for my approval before posting or sending them.",
      ].join("\n\n"),
    );
  });

  it("leaves out what the card doesn't have", () => {
    expect(
      buildCardPrompt(
        { title: "Review the Beacon report", body: "  ", draft: null, source_links: [] },
        CARD_COPY,
      ),
    ).toBe(
      "Help me with this item from my Atelier queue: Review the Beacon report\n\n" +
        "Draft messages here and wait for my approval before posting or sending them.",
    );
  });

  it("a captured task is Alex's words, then the approval instruction", () => {
    expect(buildCapturePrompt("  Draft the Q1 blurb\nShort one.  ", CARD_COPY)).toBe(
      "Draft the Q1 blurb\nShort one.\n\nDraft messages here and wait for my approval before posting or sending them.",
    );
  });
});

describe("buildLinearPrompt", () => {
  it("names every field, quotes the description and assigns me", () => {
    expect(
      buildLinearPrompt(
        { team: " DEMO ", title: " Q1 roadmap blurb ", description: "Line one\nLine two\n" },
        LINEAR_COPY,
      ),
    ).toBe(
      [
        "Create one Linear issue with the Linear MCP tools, using exactly these fields:",
        'Team: DEMO\nTitle: Q1 roadmap blurb\nAssignee: me\nDescription, verbatim between the quotes:\n"""\nLine one\nLine two\n"""',
        "Use these values as written.\nReply with the issue ID.",
      ].join("\n\n"),
    );
  });

  it("needs a team, a one-line title and a description", () => {
    const ok = { team: "DEMO", title: "Title", description: "Body" };
    expect(linearFieldsReady(ok)).toBe(true);
    expect(linearFieldsReady({ ...ok, team: " " })).toBe(false);
    expect(linearFieldsReady({ ...ok, title: "" })).toBe(false);
    expect(linearFieldsReady({ ...ok, title: "Two\nlines" })).toBe(false);
    expect(linearFieldsReady({ ...ok, description: "\n" })).toBe(false);
  });
});

describe("deriveTitle", () => {
  it("takes the first line and cuts long ones at a word", () => {
    expect(deriveTitle("  Send the mobile report\nwith the traffic chart")).toBe(
      "Send the mobile report",
    );
    const long = "Follow up with the Atlas QA team about the traffic CSV and the dashboard layout";
    expect(deriveTitle(long, 40)).toBe("Follow up with the Atlas QA team about…");
    expect(Array.from(deriveTitle(long, 40)).length).toBeLessThanOrEqual(40);
    expect(deriveTitle("x".repeat(50), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("card linking requests", () => {
  it("patches the thread id and adds its t3 link", () => {
    expect(cardLinkPatch("thread-42")).toEqual({
      thread_id: "thread-42",
      add_source_links: ["t3:thread-42"],
    });
  });

  it("logs the exact text as instructed, with the thread and how it got there", () => {
    expect(instructedLogEntry("Do the thing", "thread-42", "new-thread")).toEqual({
      action: "instructed",
      text: "Do the thing",
      meta: { thread_id: "thread-42", via: "new-thread" },
    });
  });
});

describe("captureCardBody", () => {
  const captureId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  it("keys a one-line task on its capture id, with no body", () => {
    expect(captureCardBody({ text: " Send Maya the outline ", spaceId: null, captureId })).toEqual({
      kind: "action",
      action_kind: "prepare",
      title: "Send Maya the outline",
      source_links: [`capture:${captureId}`],
      confidence: 1,
    });
  });

  it("keeps the full text as the body when the title is only its first line, and files the Space", () => {
    expect(
      captureCardBody({
        text: "Send Maya the outline\nBefore Friday.",
        spaceId: "atlas",
        captureId,
      }),
    ).toMatchObject({
      title: "Send Maya the outline",
      body: "Send Maya the outline\nBefore Friday.",
      space_id: "atlas",
    });
  });
});

describe("defaultProjectKey", () => {
  const projects = [
    project("env:atelier", "atelier"),
    project("env:workspace", "Workspace", "/demo/code/workspace/"),
    project("env:atlas", "atlas-reports"),
  ];
  const threads = [{ id: "lead-1", environmentId: "env", projectId: "atlas" }];

  it("uses the Space's lead's project", () => {
    expect(defaultProjectKey({ projects, space: { lead_thread_id: "lead-1" }, threads })).toBe(
      "env:atlas",
    );
  });

  it("only auto-selects a matching folder in the primary environment", () => {
    const remote = project("remote:workspace", "Other", "/demo/code/workspace");
    const input = { projects: [remote, ...projects], space: null, threads };
    expect(defaultProjectKey({ ...input, primaryEnvironmentId: "env" })).toBe("env:workspace");
    expect(defaultProjectKey({ ...input, primaryEnvironmentId: null })).toBeNull();
    expect(defaultProjectKey({ ...input, primaryEnvironmentId: "missing" })).toBeNull();
    expect(defaultProjectKey(input)).toBeNull();
  });

  it("falls back to the configured folder and leaves a missing workspace unselected", () => {
    expect(defaultProjectKey({ projects, space: null, threads })).toBe("env:workspace");
    expect(defaultProjectKey({ projects, space: { lead_thread_id: "gone" }, threads })).toBe(
      "env:workspace",
    );
    expect(
      defaultProjectKey({ projects: [projects[0]!, projects[2]!], space: null, threads }),
    ).toBeNull();
    expect(defaultProjectKey({ projects: [], space: null, threads })).toBeNull();
  });
});
