import { parseTargets, type PulseTarget } from "./pulse.ts";
import { createQueueServer, defaultAllowedHosts } from "./server.ts";

const port = Number(process.env.PORT ?? process.env.ATELIER_QUEUE_PORT ?? 4410);
const host = process.env.HOST ?? "127.0.0.1";
const dbPath = process.env.QUEUE_DB ?? "queue.db";

// GET /pulse: MCP_URL ("" skips the MCP check), PULSE_TARGETS (JSON array of
// {name, url, timeout_ms?}), PULSE_TARGETS_FILE (same, re-read on refresh),
// PULSE_CACHE_MS (default 30000).
let targets: PulseTarget[] = [];
if (process.env.PULSE_TARGETS) {
  try {
    targets = parseTargets(process.env.PULSE_TARGETS);
  } catch (err) {
    console.error(`PULSE_TARGETS ignored: ${(err as Error).message}`);
  }
}

// Host headers the queue answers to (DNS-rebinding guard), comma-separated.
const allowedHosts = process.env.QUEUE_ALLOWED_HOSTS
  ? process.env.QUEUE_ALLOWED_HOSTS.split(",").map((h) => h.trim())
  : defaultAllowedHosts(port);

const q = createQueueServer({
  dbPath,
  allowedHosts,
  log: process.env.QUEUE_LOG !== "0",
  pulse: {
    mcpUrl: process.env.MCP_URL ?? `http://127.0.0.1:${process.env.ATELIER_MCP_PORT ?? 4411}`,
    targets,
    targetsFile: process.env.PULSE_TARGETS_FILE || null,
    cacheMs: process.env.PULSE_CACHE_MS ? Number(process.env.PULSE_CACHE_MS) : undefined,
  },
});

// Snoozes that run out wake up on their own, so Home hears card.updated.
const wake = setInterval(() => {
  try {
    q.store.wakeSnoozed();
  } catch (err) {
    console.error("wake failed", err);
  }
}, 30_000);

q.server.listen(port, host, () => console.log(`queue listening on ${host}:${port}, db ${dbPath}`));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    clearInterval(wake);
    q.close().then(() => process.exit(0));
  });
}
