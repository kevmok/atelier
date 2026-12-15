// Source links as the queue stores them: the cleaned input an agent posted (a Slack permalink,
// a Linear URL or bare id, `t3:<id>`, an absolute path, any URL), or `capture:<uuid>` for a task
// the user typed into quick capture. See services/queue/src/identity.ts.

export type SourceLinkType = "slack" | "linear" | "t3" | "file" | "capture" | "url";

export interface SourceLink {
  readonly raw: string;
  readonly type: SourceLinkType;
  /** Short text for the chip: an issue id, a file name, a host. Empty means "use the type". */
  readonly label: string;
  /** How the chip opens it; `none` for forms nothing can open (a bare Slack ts, a Linear id). */
  readonly open:
    | { readonly via: "external"; readonly url: string }
    | { readonly via: "thread"; readonly threadId: string }
    | { readonly via: "editor"; readonly path: string }
    | { readonly via: "none" };
}

const LINEAR_ID = /^(?:linear:)?((?:P-)?[A-Z][A-Z0-9]{0,9}-\d{1,7})$/i;
const SLACK_SHORT =
  /^(?:slack:[A-Z0-9]+:|slack-ts:|(?:#[\w.-]+|[CDG][A-Z0-9]{6,})[\s/:]+)?p?\d{10}\.?\d{6}$/i;
const T3_RESERVED = new Set(["home", "settings", "threads", "linked", "usage"]);
// The queue refuses a capture id that is not a UUID, so only this form arrives.
const CAPTURE = /^capture:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function basename(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}

/** A card's `thread_id` or a T3 link, as the bare thread id the route uses. */
export function normalizeThreadId(value: string): string {
  const id = value.startsWith("t3:") ? value.slice(3) : value;
  // Turn links (t3:<thread>#<turn>) open the thread itself.
  const hash = id.indexOf("#");
  return hash === -1 ? id : id.slice(0, hash);
}

function t3ThreadFromUrl(url: URL): string | null {
  const route = url.hash.startsWith("#/") ? url.hash.slice(2) : url.pathname.replace(/^\/+/, "");
  const segments = route.split("?")[0]!.split("/").filter(Boolean).map(decodeURIComponent);
  if (segments[0] === "threads" && segments.length >= 3) return segments[2]!;
  if (segments[0] === "linked" && segments.length >= 4) return segments[3]!;
  if (segments.length === 2 && !T3_RESERVED.has(segments[0]!)) return segments[1]!;
  return null;
}

export function classifySourceLink(raw: string): SourceLink {
  const value = raw.trim();
  const linear = LINEAR_ID.exec(value);
  if (linear) {
    return { raw, type: "linear", label: linear[1]!.toUpperCase(), open: { via: "none" } };
  }
  if (CAPTURE.test(value)) {
    return { raw, type: "capture", label: "", open: { via: "none" } };
  }
  if (value.startsWith("t3:") || /^mcp:[\w:-]+$/.test(value) || value.startsWith("thread:")) {
    return {
      raw,
      type: "t3",
      label: "",
      open: { via: "thread", threadId: normalizeThreadId(value) },
    };
  }
  if (value.startsWith("/") || value.startsWith("file:")) {
    let path = value.startsWith("file://")
      ? value.slice("file://".length)
      : value.replace(/^file:/, "");
    if (value.startsWith("file://")) {
      try {
        path = decodeURIComponent(path);
      } catch {
        // A malformed escape: keep the path as written.
      }
    }
    return { raw, type: "file", label: basename(path), open: { via: "editor", path } };
  }
  if (SLACK_SHORT.test(value)) {
    return { raw, type: "slack", label: "", open: { via: "none" } };
  }
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
  } catch {
    return { raw, type: "url", label: value, open: { via: "none" } };
  }
  if (url.protocol === "t3code:" || url.protocol === "t3code-dev:") {
    const threadId = t3ThreadFromUrl(url);
    return {
      raw,
      type: "t3",
      label: "",
      open: threadId ? { via: "thread", threadId } : { via: "none" },
    };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { raw, type: "url", label: url.protocol.replace(/:$/, ""), open: { via: "none" } };
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const external = { via: "external", url: url.href } as const;
  if (host === "slack.com" || host.endsWith(".slack.com")) {
    return { raw, type: "slack", label: "", open: external };
  }
  if (host === "linear.app") {
    const issue = /\/issue\/([A-Z][A-Z0-9]{0,9}-\d{1,7})/i.exec(url.pathname);
    if (issue) return { raw, type: "linear", label: issue[1]!.toUpperCase(), open: external };
    // Projects and initiatives: the name from the slug, so three links don't all read "Linear".
    const named = /\/(?:project|initiative)\/([a-z0-9-]+?)-[0-9a-f]{8,}(?:\/|$)/i.exec(
      url.pathname,
    );
    const words = named?.[1]?.replaceAll("-", " ") ?? "";
    const label = words.charAt(0).toUpperCase() + words.slice(1);
    return { raw, type: "linear", label, open: external };
  }
  return { raw, type: "url", label: host, open: external };
}

/**
 * A card's links as its source chips. A capture id gets no chip: it opens nothing and only says
 * The user already sees the words they entered as the title.
 */
export function sourceChipLinks(rawLinks: ReadonlyArray<string>): ReadonlyArray<SourceLink> {
  return rawLinks.map(classifySourceLink).filter((link) => link.type !== "capture");
}

/** The link "Open in Slack" uses: the first Slack link a browser can open. */
export function firstSlackLink(links: ReadonlyArray<SourceLink>): SourceLink | null {
  return links.find((link) => link.type === "slack" && link.open.via === "external") ?? null;
}
