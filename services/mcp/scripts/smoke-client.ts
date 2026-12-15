// End-to-end check: talk to the MCP server with the SDK client, post a
// decision, confirm GET /cards shows it, then resolve the test card.
// Use a private test instance. Only counts are logged for existing cards.
//   node scripts/smoke-client.ts <mcpUrl> <queueUrl>

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [MCP_URL, QUEUE_URL] = process.argv.slice(2);
if (!MCP_URL || !QUEUE_URL) {
  throw new Error("Supply the test MCP URL and queue URL. This check writes a test card.");
}
for (const url of [new URL(MCP_URL), new URL(QUEUE_URL)]) {
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("Use a local HTTP test instance for this check.");
  }
}

const client = new Client({ name: "atelier-smoke", version: "0.1.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL)));

const text = (r: Awaited<ReturnType<typeof client.callTool>>) =>
  JSON.parse((r.content as { type: string; text: string }[])[0].text);
const step = (label: string, value: unknown) => console.log(`${label}: ${JSON.stringify(value)}`);

const { tools } = await client.listTools();
step(
  "tools",
  tools.map((t) => t.name),
);

const link = `https://example.slack.com/archives/C0SMOKE001/p${Date.now()}000`;
const posted = text(
  await client.callTool({
    name: "post_decision",
    arguments: {
      kind: "ask",
      action_kind: "reply",
      title: "[smoke] Reply to Riley about the launch",
      source_links: [link],
      confidence: 0.8,
      from_person: "Riley",
      deadline: new Date().toISOString().slice(0, 10),
    },
  }),
);
step("post_decision", posted);

const cards = (await (await fetch(`${QUEUE_URL}/cards`)).json()) as {
  cards: { id: string; title: string }[];
};
const seen = cards.cards.find((c) => c.id === posted.card_id);
step("GET /cards has it", seen ? { id: seen.id, title: seen.title } : false);

const reworded = text(
  await client.callTool({
    name: "post_decision",
    arguments: {
      kind: "ask",
      action_kind: "reply",
      title: "[smoke] Riley still waiting on the launch date",
      source_links: [link],
      confidence: 0.8,
    },
  }),
);
step("post_decision reworded", {
  result: reworded.result,
  same_card: reworded.card_id === posted.card_id,
});

const listed = text(await client.callTool({ name: "list_decisions", arguments: { limit: 5 } }));
step("list_decisions", { count: listed.count });

step(
  "resolve_decision",
  text(
    await client.callTool({
      name: "resolve_decision",
      arguments: { card_id: posted.card_id, note: "smoke test" },
    }),
  ),
);

const again = text(
  await client.callTool({
    name: "post_decision",
    arguments: {
      kind: "ask",
      action_kind: "reply",
      title: "[smoke] Riley again",
      source_links: [link],
      confidence: 0.8,
    },
  }),
);
step("post_decision after resolve", { result: again.result, blocked_until: again.blocked_until });

const low = text(
  await client.callTool({
    name: "post_decision",
    arguments: {
      kind: "action",
      title: "[smoke] vague",
      source_links: ["SMOKE-1"],
      confidence: 0.9,
    },
  }),
);
step("post_decision without action_kind", low);

const dismissed = text(await client.callTool({ name: "list_recent_dismissals", arguments: {} }));
step("list_recent_dismissals", { count: dismissed.count });

await client.close();
const ok =
  seen &&
  reworded.result === "updated" &&
  reworded.card_id === posted.card_id &&
  again.result === "suppressed" &&
  low.result === "rejected";
console.log(ok ? "SMOKE OK" : "SMOKE FAILED");
process.exit(ok ? 0 : 1);
