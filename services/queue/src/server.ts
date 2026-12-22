// HTTP API for the decision queue. CORS is fixed to the T3 desktop origin:
// T3 strips the Origin header from its requests, but Chromium still runs the
// CORS check against t3code://app, so the allow-origin value is constant, and
// a request that does carry an Origin must be one of ours (blocks websites).
// The Host header must name this server too (blocks DNS rebinding).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { openDb } from "./db.ts";
import { createEventHub, type EventHub } from "./events.ts";
import { createPulse, type PulseOptions } from "./pulse.ts";
import { createStore, type Store } from "./store.ts";
import { HttpError } from "./validate.ts";

export const DESKTOP_ORIGIN = "t3code://app";
export const ALLOWED_ORIGINS = new Set([DESKTOP_ORIGIN, "t3code-dev://app"]);
const MAX_BODY = 1024 * 1024;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Host headers the queue answers to: the published port, and `queue` on the compose network. */
export function defaultAllowedHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`, `queue:${port}`];
}

export function corsHeaders(origin: string | undefined): Record<string, string> {
  return {
    "access-control-allow-origin": origin && ALLOWED_ORIGINS.has(origin) ? origin : DESKTOP_ORIGIN,
    "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-allow-private-network": "true",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

interface Ctx {
  params: string[];
  query: URLSearchParams;
  body: unknown;
}
type Reply = [status: number, payload: unknown];
type Handler = (ctx: Ctx) => Reply | Promise<Reply>;

function intParam(q: URLSearchParams, key: string): number | undefined {
  const v = q.get(key);
  if (v === null) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new HttpError(400, "bad_request", `${key} must be an integer`);
  return n;
}

function buildRoutes(
  store: Store,
  hub: EventHub,
  pulse: ReturnType<typeof createPulse>,
): [string, RegExp, Handler][] {
  const health = (body: unknown): Reply => [
    200,
    {
      ok: true,
      service: "queue",
      sse_clients: hub.size(),
      ...(body !== undefined ? { received: body } : {}),
    },
  ];
  const ID = "([^/]+)";
  const r = (path: string) => new RegExp(`^${path}/?$`);
  return [
    ["GET", r("/health"), () => health(undefined)],
    ["POST", r("/health"), ({ body }) => health(body ?? null)],

    [
      "GET",
      r("/cards"),
      ({ query }) => [
        200,
        store.listCards({
          status: query.get("status"),
          space_id: query.get("space_id"),
          limit: intParam(query, "limit"),
        }),
      ],
    ],
    [
      "POST",
      r("/cards"),
      ({ body }) => {
        const out = store.upsertCard(body);
        return [out.result === "created" ? 201 : out.result === "rejected" ? 422 : 200, out];
      },
    ],
    ["GET", r(`/cards/${ID}`), ({ params }) => [200, { card: store.getCard(params[0]) }]],
    [
      "PATCH",
      r(`/cards/${ID}`),
      ({ params, body }) => {
        const out = store.patchCard(params[0], body);
        return [out.result === "rejected" ? 422 : 200, out];
      },
    ],
    [
      "POST",
      r(`/cards/${ID}/resolve`),
      ({ params, body }) => [200, store.resolveCard(params[0], body)],
    ],
    [
      "POST",
      r(`/cards/${ID}/snooze`),
      ({ params, body }) => [200, store.snoozeCard(params[0], body)],
    ],
    [
      "POST",
      r(`/cards/${ID}/dismiss`),
      ({ params, body }) => [200, store.dismissCard(params[0], body)],
    ],
    ["POST", r(`/cards/${ID}/reopen`), ({ params }) => [200, store.reopenCard(params[0])]],
    [
      "PUT",
      r(`/cards/${ID}/draft`),
      ({ params, body }) => [200, store.saveUserDraft(params[0], body)],
    ],
    [
      "POST",
      r(`/cards/${ID}/reply-log`),
      ({ params, body }) => [201, { entry: store.logReply(params[0], body) }],
    ],

    ["POST", r("/card-changes"), ({ body }) => [200, store.applyChanges(body)]],
    [
      "GET",
      r("/card-changes"),
      ({ query }) => [
        200,
        store.listChanges({ since: query.get("since"), limit: intParam(query, "limit") }),
      ],
    ],
    ["POST", r(`/card-changes/${ID}/undo`), ({ params }) => [200, store.undoChange(params[0])]],

    [
      "GET",
      r("/dismissals"),
      ({ query }) => [
        200,
        store.listDismissals({ since: query.get("since"), limit: intParam(query, "limit") }),
      ],
    ],
    ["GET", r("/weights"), () => [200, { multipliers: store.multipliers() }]],

    ["POST", r("/sweep-runs"), ({ body }) => [201, store.logSweepRun(body)]],
    [
      "GET",
      r("/sweep-runs"),
      ({ query }) => [200, store.listSweepRuns({ limit: intParam(query, "limit") })],
    ],
    ["POST", r("/usage"), ({ body }) => [201, store.logUsage(body)]],
    [
      "GET",
      r("/usage"),
      ({ query }) => [
        200,
        store.getUsage({ since: query.get("since"), limit: intParam(query, "limit") }),
      ],
    ],
    ["GET", r("/pulse"), async () => [200, await pulse.get()]],

    ["GET", r("/briefing"), () => [200, store.getBriefing()]],
    ["PATCH", r("/briefing"), ({ body }) => [200, store.patchBriefing(body)]],

    ["GET", r("/settings"), () => [200, store.getSettings()]],
    ["PATCH", r("/settings"), ({ body }) => [200, store.patchSettings(body)]],

    ["GET", r("/spaces"), () => [200, { spaces: store.listSpaces() }]],
    ["POST", r("/spaces"), ({ body }) => [201, { space: store.createSpace(body) }]],
    ["GET", r(`/spaces/${ID}`), ({ params }) => [200, { space: store.getSpace(params[0]) }]],
    [
      "PATCH",
      r(`/spaces/${ID}`),
      ({ params, body }) => [200, { space: store.patchSpace(params[0], body) }],
    ],
    ["DELETE", r(`/spaces/${ID}`), ({ params }) => [200, store.deleteSpace(params[0])]],
    [
      "PUT",
      r(`/spaces/${ID}/catchup`),
      ({ params, body }) => [200, { space: store.setCatchup(params[0], body) }],
    ],
    [
      "GET",
      r(`/spaces/${ID}/meetings`),
      ({ params, query }) => [
        200,
        { meetings: store.listMeetings(params[0], Math.min(intParam(query, "limit") ?? 50, 500)) },
      ],
    ],
    [
      "POST",
      r(`/spaces/${ID}/meetings`),
      ({ params, body }) => {
        const out = store.addMeeting(params[0], body);
        return [out.result === "created" ? 201 : 200, out];
      },
    ],
  ];
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, "too_large", "body is larger than 1 MB"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  payload?: unknown,
) {
  if (payload === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...headers,
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
  });
  res.end(body);
}

export interface QueueServer {
  server: Server;
  store: Store;
  hub: EventHub;
  db: DatabaseSync;
  close: () => Promise<void>;
}

export function createQueueServer(opts: {
  dbPath: string;
  now?: () => number;
  heartbeatMs?: number;
  log?: boolean;
  pulse?: PulseOptions;
  /** Allowed Host headers. Default: defaultAllowedHosts(the port the server listens on). */
  allowedHosts?: readonly string[];
}): QueueServer {
  const db = openDb(opts.dbPath);
  const hub = createEventHub({ heartbeatMs: opts.heartbeatMs });
  const store = createStore({ db, now: opts.now, emit: hub.broadcast });
  const pulse = createPulse(store, opts.pulse ?? {}, opts.now ?? Date.now);
  const routes = buildRoutes(store, hub, pulse);

  const fixedHosts = opts.allowedHosts && new Set(opts.allowedHosts.map((h) => h.toLowerCase()));
  function hostAllowed(host: string | undefined): boolean {
    const h = (host ?? "").toLowerCase();
    if (fixedHosts) return fixedHosts.has(h);
    const port = (server.address() as AddressInfo | null)?.port;
    return port !== undefined && defaultAllowedHosts(port).includes(h);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    const method = req.method ?? "GET";
    const rawPath = (req.url ?? "/").split("?")[0];
    const quiet = method === "GET" && rawPath === "/health"; // container healthchecks
    if (opts.log && !quiet)
      console.log(new Date().toISOString(), method, rawPath, origin ? `origin=${origin}` : "");

    if (!hostAllowed(req.headers.host)) {
      send(
        res,
        403,
        {},
        {
          error: {
            code: "forbidden_host",
            message: `host ${req.headers.host ?? "(none)"} is not allowed`,
          },
        },
      );
      return;
    }
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      send(
        res,
        403,
        { vary: "Origin" },
        { error: { code: "forbidden_origin", message: `origin ${origin} is not allowed` } },
      );
      return;
    }
    const cors = corsHeaders(origin);
    if (method === "OPTIONS") {
      send(res, 204, cors);
      return;
    }
    try {
      let url: URL;
      try {
        url = new URL(req.url ?? "/", "http://queue.local");
      } catch {
        throw new HttpError(400, "bad_request", "the request URL is not valid");
      }
      if (method === "GET" && /^\/events\/?$/.test(url.pathname)) {
        hub.add(res, cors);
        return;
      }
      let body: unknown;
      if (WRITE_METHODS.has(method)) {
        const ct = (req.headers["content-type"] ?? "").toLowerCase();
        if (!/^application\/json\s*(;|$)/.test(ct)) {
          throw new HttpError(
            415,
            "unsupported_media_type",
            "writes need content-type: application/json",
          );
        }
        const raw = await readBody(req);
        if (raw.trim()) {
          try {
            body = JSON.parse(raw);
          } catch {
            throw new HttpError(400, "bad_json", "body is not valid JSON");
          }
        }
      }
      let pathMatched = false;
      for (const [m, re, handler] of routes) {
        const match = re.exec(url.pathname);
        if (!match) continue;
        pathMatched = true;
        if (m !== method) continue;
        const [status, payload] = await handler({
          params: match.slice(1).map(decodeURIComponent),
          query: url.searchParams,
          body,
        });
        send(res, status, cors, payload);
        return;
      }
      throw pathMatched
        ? new HttpError(405, "method_not_allowed", `${method} is not allowed on ${url.pathname}`)
        : new HttpError(404, "not_found", `no route for ${method} ${url.pathname}`);
    } catch (err) {
      if (err instanceof HttpError) {
        send(res, err.status, cors, {
          error: { code: err.code, message: err.message, ...(err.details ?? {}) },
        });
      } else {
        console.error(err);
        send(res, 500, cors, { error: { code: "internal", message: "internal error" } });
      }
    }
  }

  // An error that escapes `handle` answers 500; it must never take the process down.
  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      console.error(err);
      if (!res.headersSent)
        send(res, 500, {}, { error: { code: "internal", message: "internal error" } });
      else res.destroy();
    });
  });

  return {
    server,
    store,
    hub,
    db,
    close: () =>
      new Promise((resolve) => {
        hub.close();
        server.close(() => {
          db.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
