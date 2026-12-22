// Opening Slack links in the Slack app and sending a draft from Home. The app itself is an adapter
// (slackApp.ts): without one, links open in the browser and Home offers no Send.

import { useEffect, useState } from "react";

import type { QueueCard } from "./model";

export interface SlackPlace {
  readonly type: "channel" | "dm" | "group";
  /** "#launch", a person, or the people in a group. Null when Slack does not list it. */
  readonly name: string | null;
}

/** A reply under the linked message, or a new message in the same conversation. */
export type SlackSpot = "thread" | "message";

export type SlackSent =
  | { readonly ok: true; readonly permalink: string | null }
  | {
      readonly ok: false;
      /** Null when nothing answered. */
      readonly error: string | null;
      /** It may have been posted, so sending again could post it twice. */
      readonly unsure: boolean;
    };

export interface SlackApp {
  /** False when the app could not open it, so the browser should. */
  readonly open: (url: string) => Promise<boolean>;
  /** Null when sending is not possible right now. */
  readonly where: (url: string) => Promise<SlackPlace | null>;
  /** `key` names one press of Send: a repeat with the same key never posts twice. */
  readonly send: (message: {
    readonly url: string;
    readonly text: string;
    readonly spot: SlackSpot;
    readonly key: string;
  }) => Promise<SlackSent>;
}

/** A link to one message, which a reply can go under. */
export function namesMessage(url: string): boolean {
  return /\.slack\.com\/archives\/[A-Z0-9]+\/p\d{16}/.test(url);
}

/**
 * The conversation a card's draft goes to. An agent that knows says so (`send_to`). Otherwise only
 * a reply with a single Slack source is clear: other drafts just cite Slack.
 */
export function draftTarget(
  card: Pick<QueueCard, "kind" | "action_kind" | "send_to" | "source_links">,
): string | null {
  if (card.send_to !== null) return card.send_to;
  if (card.kind !== "unsent_draft" && card.action_kind !== "reply" && card.action_kind !== "send")
    return null;
  const messages = card.source_links.filter(namesMessage);
  return messages.length === 1 ? messages[0]!.trim() : null;
}

/** People answer a channel message in its thread, and a direct message with a new one. */
export function defaultSpot(place: SlackPlace, url: string): SlackSpot {
  return place.type === "channel" || url.includes("thread_ts=") ? "thread" : "message";
}

/** Where a draft would go, once the app has named it. Null while unknown or without the app. */
export function useSlackPlace(slack: SlackApp | null, url: string | null): SlackPlace | null {
  const [found, setFound] = useState<{ url: string; place: SlackPlace | null } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the Slack app on this computer who would read a message sent there
  useEffect(() => {
    if (slack === null || url === null) return;
    let current = true;
    slack.where(url).then(
      (place) => {
        if (current) setFound({ url, place });
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [slack, url]);
  return found !== null && found.url === url ? found.place : null;
}
