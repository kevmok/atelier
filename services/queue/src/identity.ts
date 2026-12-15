// Card identity comes from source links, never from wording. Each link is
// canonicalized into one primary key plus aliases (strong keys), and maybe
// weak keys. Two cards are the same card when a strong key overlaps; weak
// keys only count when no strong key matches (see store.ts).
//
//   Slack permalink   -> slack:<CHANNEL>:<message ts>
//   Linear issue      -> linear:<TEAM-123>   (URL or bare id, uppercased)
//   Linear comment    -> linear:<TEAM-123>#comment-<id>   (issue URL with that fragment)
//   T3 thread         -> t3:<threadId>
//   T3 turn           -> t3:<threadId>#<turnId>   (or ?turn=<turnId> on a t3code:// link)
//   file              -> file:<absolute path>
//   quick capture     -> capture:<uuid>        (a task the user typed in, lowercased)
//   any other URL     -> url:<normalized>
//
// Slack: every message ts also yields slack-ts:<ts>, so the short forms
// agents write in digests ("C0123 p1900…", "#channel p1900…") still meet the
// full permalink. A reply permalink (?thread_ts=) keys on the reply itself;
// its thread root (slack:<CHANNEL>:<root ts>, slack-ts:<root ts>) is weak, so
// two asks in one thread stay two cards. Linear comments and T3 turns work the
// same way: the comment or turn is the key, its issue or thread is weak.

import { posix } from "node:path";

export type LinkType = "slack" | "linear" | "t3" | "file" | "capture" | "url";

export interface CanonicalLink {
  /** The link as given, trimmed. */
  input: string;
  type: LinkType;
  /** Primary identity key. */
  key: string;
  /** Extra keys that also identify the same thing. */
  aliases: string[];
  /** Keys of what contains it (a reply's thread root, a comment's issue). Matched only as a fallback. */
  weak: string[];
  /** True when the input is something a person can open (http(s), t3code, file). */
  openable: boolean;
}

const SLACK_CHANNEL = /^[CDG][A-Z0-9]{6,}$/;
const SLACK_P_TS = /^p(\d{10})(\d{6})$/;
const SLACK_DOT_TS = /^\d{10}\.\d{6}$/;
const LINEAR_ID = /^(P-)?[A-Z][A-Z0-9]{0,9}-\d{1,7}$/i;
const LINEAR_PROJECT_HEX = /-([0-9a-f]{12})$/i;
const LINEAR_COMMENT = /^#comment-([0-9a-z-]+)$/i;
const CAPTURE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref_src)$/i;
// First path segments of T3 web routes that are not <environmentId>/<threadId>.
const T3_RESERVED = new Set([
  "draft",
  "new",
  "home",
  "issues",
  "pull-requests",
  "usage",
  "workflows",
  "settings",
  "spaces",
  "pulse",
  "projects",
  "welcome",
  "pair",
  "connect",
  "guest",
  "approve-agent",
  "connect-agent",
]);

function slackTsFromP(p: string): string | null {
  const m = SLACK_P_TS.exec(p);
  return m ? `${m[1]}.${m[2]}` : null;
}

function normalizeSlackTs(ts: string): string | null {
  if (SLACK_DOT_TS.test(ts)) return ts;
  return slackTsFromP(ts) ?? slackTsFromP(`p${ts}`);
}

function slackLink(
  input: string,
  channel: string | null,
  messageTs: string,
  threadTs: string | null,
  openable: boolean,
): CanonicalLink {
  const root = threadTs && threadTs !== messageTs ? threadTs : null;
  if (!channel) {
    return {
      input,
      type: "slack",
      key: `slack-ts:${messageTs}`,
      aliases: [],
      weak: root ? [`slack-ts:${root}`] : [],
      openable,
    };
  }
  const ch = channel.toUpperCase();
  return {
    input,
    type: "slack",
    key: `slack:${ch}:${messageTs}`,
    aliases: [`slack-ts:${messageTs}`],
    weak: root ? [`slack:${ch}:${root}`, `slack-ts:${root}`] : [],
    openable,
  };
}

function fileLink(input: string, path: string): CanonicalLink | null {
  if (!path.startsWith("/")) return null;
  let p = posix.normalize(path);
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return { input, type: "file", key: `file:${p}`, aliases: [], weak: [], openable: true };
}

function t3FromUrl(url: URL): { thread: string; turn: string | null } | null {
  const hashRoute = url.hash.startsWith("#/");
  const route = hashRoute ? url.hash.slice(2) : url.pathname.replace(/^\/+/, "");
  const [path, query = ""] = route.split("?");
  const segs = path
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));
  let thread: string | null = null;
  if (segs[0] === "threads" && segs.length >= 3) thread = segs[2];
  else if (segs[0] === "linked" && segs.length >= 4) thread = segs[3];
  else if (segs.length === 2 && !T3_RESERVED.has(segs[0])) thread = segs[1];
  if (!thread) return null;
  const turn = (hashRoute ? new URLSearchParams(query) : url.searchParams).get("turn")?.trim();
  return { thread, turn: turn || null };
}

/** A T3 thread, or one turn in it: the turn is the key and its thread is weak. */
function t3Link(
  input: string,
  thread: string,
  turn: string | null,
  openable: boolean,
): CanonicalLink {
  return turn
    ? {
        input,
        type: "t3",
        key: `t3:${thread}#${turn}`,
        aliases: [],
        weak: [`t3:${thread}`],
        openable,
      }
    : { input, type: "t3", key: `t3:${thread}`, aliases: [], weak: [], openable };
}

/** A Linear issue, or one comment on it: the comment is the key and its issue is weak. */
function linearLink(
  input: string,
  issue: string,
  comment: string | null,
  openable: boolean,
): CanonicalLink {
  const id = `linear:${issue.toUpperCase()}`;
  return comment
    ? {
        input,
        type: "linear",
        key: `${id}#comment-${comment.toLowerCase()}`,
        aliases: [],
        weak: [id],
        openable,
      }
    : { input, type: "linear", key: id, aliases: [], weak: [], openable };
}

function normalizeHttpUrl(url: URL): string {
  const host = url.hostname.replace(/^www\./, "");
  const params = [...url.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  let path = url.pathname;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  const port = url.port ? `:${url.port}` : "";
  return `${url.protocol}//${host}${port}${path === "/" ? "" : path}${query}`;
}

function fromUrl(input: string, url: URL): CanonicalLink | null {
  const proto = url.protocol;
  if (proto === "http:" || proto === "https:") {
    const host = url.hostname.toLowerCase();
    if (host === "slack.com" || host.endsWith(".slack.com")) {
      const archive = /^\/archives\/([A-Z0-9]+)\/(p\d{16})\/?$/i.exec(url.pathname);
      if (archive) {
        const msg = slackTsFromP(archive[2]);
        const threadParam = url.searchParams.get("thread_ts");
        const thread = threadParam ? normalizeSlackTs(threadParam) : null;
        if (msg) return slackLink(input, archive[1], msg, thread, true);
      }
      const client = /^\/client\/[^/]+\/([A-Z0-9]+)\/thread\/([A-Z0-9]+)-(\d{10}\.\d{6})\/?$/i.exec(
        url.pathname,
      );
      if (client) return slackLink(input, client[2], client[3], null, true);
    }
    if (host === "linear.app") {
      const issue = /^\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?:\/|$)/.exec(url.pathname);
      if (issue)
        return linearLink(input, issue[1], LINEAR_COMMENT.exec(url.hash)?.[1] ?? null, true);
      const project = /^\/[^/]+\/project\/([^/]+)/.exec(url.pathname);
      const hex = project ? LINEAR_PROJECT_HEX.exec(project[1]) : null;
      if (hex)
        return {
          input,
          type: "linear",
          key: `linear:project:${hex[1].toLowerCase()}`,
          aliases: [],
          weak: [],
          openable: true,
        };
    }
    return {
      input,
      type: "url",
      key: `url:${normalizeHttpUrl(url)}`,
      aliases: [],
      weak: [],
      openable: true,
    };
  }
  if (proto === "t3code:" || proto === "t3code-dev:") {
    const t3 = t3FromUrl(url);
    if (t3) return t3Link(input, t3.thread, t3.turn, true);
  }
  if (proto === "file:") {
    return fileLink(input, decodeURIComponent(url.pathname));
  }
  // A capture that failed the UUID check above stays unrecognized.
  if (proto === "capture:") return null;
  // Other schemes (gcal:, notion:, mailto:...) keep their full form.
  return { input, type: "url", key: `url:${url.href}`, aliases: [], weak: [], openable: false };
}

/** Strip the wrappers agents tend to leave around links. */
export function cleanLinkInput(raw: string): string {
  let s = raw.trim();
  const md = /^\[[^\]]*\]\((.+)\)$/.exec(s);
  if (md) s = md[1].trim();
  if (s.startsWith("<") && s.endsWith(">")) s = s.slice(1, -1).trim();
  const pipe = /^(https?:\/\/[^|]+)\|.*$/.exec(s); // Slack mrkdwn <url|label>
  if (pipe) s = pipe[1];
  return s.replace(/[),.;]+$/, "");
}

/** Canonicalize one source link. Returns null when it is not a recognizable link or id. */
export function canonicalizeLink(raw: string): CanonicalLink | null {
  if (typeof raw !== "string") return null;
  const input = cleanLinkInput(raw);
  if (!input) return null;

  // Already-canonical keys round-trip, so agents can pass keys they got back.
  const keyed = /^(slack|slack-ts|linear|t3|file|capture|url):(.+)$/i.exec(input);
  if (keyed) {
    const [, prefix, rest] = keyed;
    switch (prefix.toLowerCase()) {
      case "slack": {
        const m = /^([A-Z0-9]+):(\S+)$/i.exec(rest);
        const ts = m ? normalizeSlackTs(m[2]) : null;
        if (m && ts) return slackLink(input, m[1], ts, null, false);
        return null;
      }
      case "slack-ts": {
        const ts = normalizeSlackTs(rest);
        return ts ? slackLink(input, null, ts, null, false) : null;
      }
      case "linear": {
        if (/^project:[0-9a-f]{12}$/i.test(rest))
          return {
            input,
            type: "linear",
            key: `linear:${rest.toLowerCase()}`,
            aliases: [],
            weak: [],
            openable: false,
          };
        const hash = rest.indexOf("#");
        const issue = hash < 0 ? rest : rest.slice(0, hash);
        if (!LINEAR_ID.test(issue)) return null;
        if (hash < 0) return linearLink(input, issue, null, false);
        const comment = LINEAR_COMMENT.exec(rest.slice(hash));
        return comment ? linearLink(input, issue, comment[1], false) : null;
      }
      case "t3": {
        const hash = rest.indexOf("#");
        const thread = hash < 0 ? rest : rest.slice(0, hash);
        const turn = hash < 0 ? null : rest.slice(hash + 1).trim();
        if (!thread || turn === "") return null;
        return t3Link(input, thread, turn, false);
      }
      case "file":
        if (rest.startsWith("//")) break; // file:// URL, handled below
        return fileLink(input, rest);
      // A task typed into Atelier's capture box has no other source, so the id it was given is
      // its identity. Anything but a UUID is refused rather than kept as an opaque URL.
      case "capture":
        return CAPTURE_ID.test(rest)
          ? {
              input,
              type: "capture",
              key: `capture:${rest.toLowerCase()}`,
              aliases: [],
              weak: [],
              openable: false,
            }
          : null;
      case "url":
        return canonicalizeLink(rest) ?? null;
    }
  }

  // Slack short forms: "C0123ABCD p1900…", "C0123ABCD/p1900…", "#channel p1900…", "p1900…".
  const short = /^(?:(#[\w.-]+|[CDG][A-Z0-9]{6,})[\s/:]+)?(p\d{16})$/.exec(input);
  if (short) {
    const ts = slackTsFromP(short[2]);
    const channel = short[1] && SLACK_CHANNEL.test(short[1]) ? short[1] : null;
    if (ts) return slackLink(input, channel, ts, null, false);
  }

  if (LINEAR_ID.test(input)) return linearLink(input, input, null, false);

  // Bare T3 thread ids that T3's own MCP server hands out.
  if (/^mcp:[\w:-]+$/.test(input) || input.startsWith("thread:import:")) {
    return t3Link(input, input, null, false);
  }

  if (input.startsWith("/")) return fileLink(input, input);

  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) {
    try {
      return fromUrl(input, new URL(input));
    } catch {
      return null;
    }
  }

  // Scheme-less web links: "linear.app/example/issue/ABC-1", "notion.so/…".
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*$/i.test(input)) {
    try {
      return fromUrl(input, new URL(`https://${input}`));
    } catch {
      return null;
    }
  }
  return null;
}

export interface IdentityResult {
  /** Every key the links touch: strong, then weak. Use it to look up candidates. */
  keys: string[];
  /** Primary keys and aliases. */
  strong: string[];
  /** Container keys (thread root, issue, T3 thread) that no link here yields as a strong key. */
  weak: string[];
  links: CanonicalLink[];
  unrecognized: string[];
}

/** All identity keys for a set of source links (deduped, stable order). */
export function identityFromLinks(rawLinks: readonly string[]): IdentityResult {
  const strong = new Set<string>();
  const weakAll = new Set<string>();
  const links: CanonicalLink[] = [];
  const unrecognized: string[] = [];
  for (const raw of rawLinks) {
    const link = canonicalizeLink(raw);
    if (!link) {
      unrecognized.push(String(raw));
      continue;
    }
    links.push(link);
    strong.add(link.key);
    for (const a of link.aliases) strong.add(a);
    for (const w of link.weak) weakAll.add(w);
  }
  const weak = [...weakAll].filter((k) => !strong.has(k));
  return { keys: [...strong, ...weak], strong: [...strong], weak, links, unrecognized };
}

/**
 * Merge source link lists, one entry per primary key. When the same thing
 * arrives in a short form and as a full URL, keep the openable one.
 */
export function mergeSourceLinks(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  const kept: { link: CanonicalLink; keys: Set<string> }[] = [];
  for (const raw of [...existing, ...incoming]) {
    const link = canonicalizeLink(raw);
    if (!link) continue;
    const keys = new Set([link.key, ...link.aliases]);
    const same = kept.find((k) => [...keys].some((key) => k.keys.has(key)));
    if (!same) {
      kept.push({ link, keys });
      continue;
    }
    for (const key of keys) same.keys.add(key);
    if (!same.link.openable && link.openable) same.link = link;
  }
  return kept.map((k) => k.link.input);
}
