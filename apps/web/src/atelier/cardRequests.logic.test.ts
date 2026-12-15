import { describe, expect, it } from "vite-plus/test";

import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";

import {
  planOptionToggle,
  planReplyAnswer,
  resolveReplyMode,
  seededDrafts,
  type CardQuestion,
} from "./cardRequests.logic";
import { FIXTURE_KEYS, fixtureRequests } from "./fixtures";

const single = fixtureRequests(FIXTURE_KEYS.question)!.questions[0]!;
const multi = fixtureRequests(FIXTURE_KEYS.multi)!.questions[0]!;

function withSuggestion(
  input: ThreadPendingUserInput,
  questionId: string,
  initialAnswer: string,
): ThreadPendingUserInput {
  return {
    ...input,
    questions: input.questions.map((question) =>
      question.id === questionId ? { ...question, initialAnswer } : question,
    ),
  };
}

describe("planOptionToggle", () => {
  it("sends a single-choice question on the first click", () => {
    const plan = planOptionToggle(single.input, {}, "layout", "Two lines");
    expect(plan?.submit).toEqual({ layout: "Two lines" });
  });

  it("waits for the Send button while a multi-select question is open", () => {
    const plan = planOptionToggle(multi.input, {}, "slides", "Beacon");
    expect(plan?.draft).toEqual({ customAnswer: "", selectedOptionValues: ["Beacon"] });
    expect(plan?.submit).toBeNull();
  });
});

describe("planReplyAnswer", () => {
  it("answers a single question with typed text", () => {
    expect(planReplyAnswer(single.input, {}, "Use a heatmap")).toEqual({
      type: "submit",
      answers: { layout: "Use a heatmap" },
    });
  });

  it("drafts the next unanswered question when others remain", () => {
    const plan = planReplyAnswer(multi.input, {}, "Only the launch slide");
    expect(plan).toMatchObject({ type: "draft", questionId: "slides" });
  });

  it("refuses text for a question that takes no custom answer", () => {
    const drafts = { slides: { selectedOptionValues: ["Beacon"] } };
    expect(planReplyAnswer(multi.input, drafts, "Casual")).toEqual({ type: "blocked" });
  });

  it("replaces a suggested answer nobody edited, but not an edited one", () => {
    const input = withSuggestion(single.input, "layout", "Stacked bars");
    expect(planReplyAnswer(input, seededDrafts(input, {}), "Use a heatmap")).toEqual({
      type: "submit",
      answers: { layout: "Use a heatmap" },
    });
    const edited = { layout: { customAnswer: "Stacked bars, mobile first" } };
    expect(planReplyAnswer(input, seededDrafts(input, edited), "Use a heatmap")).toEqual({
      type: "blocked",
    });
  });

  it("answers an unanswered question before replacing a suggested one", () => {
    const input = withSuggestion(multi.input, "slides", "All three");
    const twoOpen = {
      ...input,
      questions: input.questions.map((question) =>
        question.id === "tone" ? { ...question, allowCustomAnswer: true } : question,
      ),
    };
    expect(planReplyAnswer(twoOpen, seededDrafts(twoOpen, {}), "Casual")).toEqual({
      type: "submit",
      answers: { slides: "All three", tone: "Casual" },
    });
  });
});

describe("resolveReplyMode", () => {
  const requests = (questions: ReadonlyArray<CardQuestion>) => ({ approvals: [], questions });

  it("answers the waiting question instead of sending a message", () => {
    expect(
      resolveReplyMode({
        status: "input",
        userOnly: false,
        requests: requests([single]),
        live: true,
        drafts: {},
      }),
    ).toEqual({ type: "answer", question: single });
  });

  it("takes typed text for a question that holds a suggested answer", () => {
    const suggested = { ...single, input: withSuggestion(single.input, "layout", "Stacked bars") };
    expect(
      resolveReplyMode({
        status: "input",
        userOnly: false,
        requests: requests([suggested]),
        live: true,
        drafts: seededDrafts(suggested.input, {}),
      }),
    ).toEqual({ type: "answer", question: suggested });
  });

  it("queues a message when nothing is asked, even with an approval pending", () => {
    expect(
      resolveReplyMode({
        status: "approval",
        userOnly: false,
        requests: fixtureRequests(FIXTURE_KEYS.approval),
        live: true,
        drafts: {},
      }),
    ).toEqual({ type: "message" });
  });

  it("blocks typed text for secret cards and questions it cannot see", () => {
    const base = { status: "input" as const, requests: null, drafts: {} };
    expect(resolveReplyMode({ ...base, userOnly: true, live: true })).toEqual({
      type: "blocked",
      reason: "user-only",
    });
    expect(resolveReplyMode({ ...base, userOnly: false, live: true })).toEqual({
      type: "blocked",
      reason: "loading",
    });
    expect(resolveReplyMode({ ...base, userOnly: false, live: false })).toEqual({
      type: "blocked",
      reason: "open-thread",
    });
    const gone = {
      ...single,
      input: { ...single.input, responseCapability: "not_resumable" as const },
    };
    expect(
      resolveReplyMode({ ...base, userOnly: false, live: true, requests: requests([gone]) }),
    ).toEqual({ type: "blocked", reason: "open-thread" });
  });
});
