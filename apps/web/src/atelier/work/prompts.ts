import { useGT } from "gt-react";

import type { CardPromptCopy, LinearPromptCopy } from "./work.logic";

/** The translated words the prompts are built from. */
export function usePromptCopy(): {
  readonly card: CardPromptCopy;
  readonly linear: LinearPromptCopy;
} {
  const gt = useGT();
  return {
    card: {
      ask: (title) => gt`Help me with this item from my Atelier queue: ${{ title }}`,
      sources: gt`Sources:`,
      draft: gt`Draft so far:`,
      noSlack: gt`Draft messages here and wait for my approval before posting or sending them.`,
    },
    linear: {
      intro: gt`Create one Linear issue with the Linear MCP tools, using exactly these fields:`,
      team: gt({ context: "Linear issue field" })`Team`,
      title: gt({ context: "Linear issue field" })`Title`,
      assignee: gt({ context: "Linear issue field" })`Assignee`,
      me: gt({ context: "Linear assignee: the person sending this" })`me`,
      description: gt({ context: "Linear issue field" })`Description, verbatim between the quotes`,
      rules: gt`Use these values as written. Don't add a project, labels or any other field, and don't create more than one issue. Draft messages here and wait for my approval before posting or sending them.`,
      reply: gt`When it's created, reply with the issue ID and its URL.`,
    },
  };
}
