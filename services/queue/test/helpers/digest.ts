// Test-only stand-in for the Phase 2 sweep: parse a daily-digest Markdown
// file into items and post each one as a card with the links it mentions.

import type { Store, UpsertResult } from "../../src/store.ts";

export interface DigestItem {
  day: string;
  section: string;
  /** 1-based number for numbered items, null for bullets. */
  number: number | null;
  /** Position within the file. */
  index: number;
  text: string;
  links: string[];
}

/** Sections that are not decisions (already done, or notes to self). */
const NOT_DECISIONS = /closed since|watchlist/i;

export function extractLinks(text: string): string[] {
  const links: string[] = [];
  const urls = /https?:\/\/[^\s<>()]+/g;
  for (const m of text.matchAll(urls)) links.push(m[0].replace(/[.,;:]+$/, ""));
  let rest = text.replace(urls, " ");
  const shortSlack = /(?:^|[\s(])((?:#[\w.-]+|[CDG][A-Z0-9]{8,})\s+p\d{16})\b/g;
  for (const m of rest.matchAll(shortSlack)) links.push(m[1]);
  rest = rest.replace(shortSlack, " ");
  for (const m of rest.matchAll(/(?:^|[\s(])(p\d{16})\b/g)) links.push(m[1]);
  const t3 = /\bmcp:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;
  for (const m of rest.matchAll(t3)) links.push(m[0]);
  rest = rest.replace(t3, " ");
  for (const m of rest.matchAll(/\b(?:P-)?[A-Z][A-Z0-9]{1,9}-\d{1,6}\b/g)) links.push(m[0]);
  return [...new Set(links)];
}

export function parseDigest(md: string, day: string): DigestItem[] {
  const items: DigestItem[] = [];
  let section = "";
  for (const line of md.split("\n")) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      section = h[1];
      continue;
    }
    const m = /^(?:(\d+)\.|[-*])\s+(.+)$/.exec(line);
    if (!m || !section) continue;
    items.push({
      day,
      section,
      number: m[1] ? Number(m[1]) : null,
      index: items.length,
      text: m[2].trim(),
      links: extractLinks(m[2]),
    });
  }
  return items;
}

export interface ReplayRecord {
  item: DigestItem;
  result: UpsertResult;
  cardId: string | null;
}

export function postItem(store: Store, item: DigestItem): ReplayRecord {
  const title =
    item.text
      .replace(/https?:\/\/\S+/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "untitled";
  const result = store.upsertCard({
    kind: "action",
    action_kind: "follow_up",
    title,
    body: item.text,
    source_links: item.links,
    confidence: 0.9,
  });
  const cardId =
    result.result === "created" || result.result === "updated"
      ? result.card.id
      : result.result === "suppressed"
        ? result.matched_card_id
        : null;
  return { item, result, cardId };
}

/**
 * Decision items, one per ask. A bullet that only lists bare references
 * ("Carry-overs: X p…; Y p…", "DEMO-1 -> Done; DEMO-2 close") is several
 * asks, so it becomes one item per reference, as the sweep would post them.
 * Items with full URLs stay whole: their extra links are context for one ask.
 */
export function decisionItems(items: DigestItem[]): DigestItem[] {
  const out: DigestItem[] = [];
  for (const item of items) {
    if (NOT_DECISIONS.test(item.section)) continue;
    const bundle = item.links.length > 1 && item.links.every((l) => !/^https?:/.test(l));
    if (!bundle) out.push(item);
    else
      item.links.forEach((l, i) => out.push({ ...item, index: item.index + i / 100, links: [l] }));
  }
  return out;
}
