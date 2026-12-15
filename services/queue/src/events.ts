// Server-sent events: card.upserted, card.updated, space.updated,
// sweep.logged, settings.updated, briefing.updated and a heartbeat every 15 s.
// Each client gets one unnamed "ready" message when the stream opens.

import type { ServerResponse } from "node:http";

export function createEventHub(opts: { heartbeatMs?: number } = {}) {
  const clients = new Set<ServerResponse>();
  let seq = 0;

  const write = (res: ServerResponse, chunk: string) => {
    try {
      res.write(chunk);
    } catch {
      clients.delete(res);
    }
  };

  const heartbeat = setInterval(() => {
    const chunk = `event: heartbeat\ndata: ${JSON.stringify({ type: "heartbeat", at: new Date().toISOString() })}\n\n`;
    for (const res of clients) write(res, chunk);
  }, opts.heartbeatMs ?? 15000);
  heartbeat.unref();

  function add(res: ServerResponse, headers: Record<string, string>) {
    res.writeHead(200, {
      ...headers,
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write(`retry: 3000\n`);
    res.write(`data: ${JSON.stringify({ type: "ready", at: new Date().toISOString() })}\n\n`);
    clients.add(res);
    res.on("close", () => clients.delete(res));
  }

  function broadcast(event: string, data: Record<string, unknown>) {
    const chunk = `id: ${++seq}\nevent: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`;
    for (const res of clients) write(res, chunk);
  }

  function close() {
    clearInterval(heartbeat);
    for (const res of clients) res.end();
    clients.clear();
  }

  return { add, broadcast, close, size: () => clients.size };
}

export type EventHub = ReturnType<typeof createEventHub>;
