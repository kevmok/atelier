import { T, useGT } from "gt-react";
import { Undo2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useStore } from "zustand";

import { useNowMinute } from "../../hooks/useNowMinute";
import { AgeLabel } from "../NeedsYouCard";
import type { QueueTransport } from "../queue/api";
import { sourceChipLinks } from "../queue/links.logic";
import type { QueueCard } from "../queue/model";
import { SourceLinks, type QueueCardEnv } from "../queue/QueueCard";
import { setClosed, type QueueStore } from "../queue/store";
import { PillButton } from "../ui";
import { recentlyClosed } from "./closed.logic";

const SHOWN = 6;

/** What agents closed since the last workday and why, each one a click from coming back. */
export function ClosedForYou({
  store,
  transport,
  env,
  onReopen,
  onLook,
}: {
  store: QueueStore;
  transport: QueueTransport;
  env: QueueCardEnv;
  onReopen: (card: QueueCard) => void;
  /** The user opened the list. */
  onLook?: () => void;
}) {
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const offline = useStore(store, (state) => state.connection === "offline");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the closed cards from the queue when Home opens and after each reconnect
  useEffect(() => {
    if (offline) return;
    let current = true;
    transport.closed().then(
      (cards) => {
        if (current) setClosed(store, cards);
      },
      // Home already says when the queue is offline, and a reconnect reads this again.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [store, transport, offline]);
  const [all, setAll] = useState(false);
  const closed = recentlyClosed(
    useStore(store, (state) => state.closed),
    now,
  );
  if (closed.length === 0) return null;
  const more = closed.length - SHOWN;
  return (
    <details
      className="mt-6 min-w-0 border-t border-border pt-3"
      onToggle={(event) => {
        if (event.currentTarget.open) onLook?.();
      }}
    >
      <summary className="w-fit cursor-pointer rounded-md py-1 text-sm text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
        {gt`Closed for you · ${{ count: closed.length }}`}
      </summary>
      <p className="mt-1 text-sm text-pretty text-muted-foreground">
        <T>An agent saw these were done. If one isn't, reopen it.</T>
      </p>
      <ul aria-label={gt`Closed for you`} className="mt-2 flex flex-col">
        {closed.slice(0, all ? undefined : SHOWN).map((card) => {
          const links = sourceChipLinks(card.source_links);
          return (
            <li
              key={card.id}
              className="flex min-w-0 list-none flex-wrap items-start gap-x-3 gap-y-1.5 border-b border-border/60 px-2 py-2.5 last:border-0 @md:flex-nowrap"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="line-clamp-2 text-body text-pretty wrap-anywhere text-foreground">
                  {card.title}
                </p>
                <p className="line-clamp-3 text-sm text-pretty wrap-anywhere text-muted-foreground">
                  {card.resolution_note}
                </p>
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                  {card.resolved_at ? <AgeLabel since={card.resolved_at} /> : null}
                  {links.length ? <SourceLinks links={links} env={env} className="" /> : null}
                </div>
              </div>
              <PillButton
                className="h-7 px-2.5"
                icon={<Undo2Icon aria-hidden />}
                aria-label={gt`Reopen: ${{ title: card.title }}`}
                onClick={() => onReopen(card)}
              >
                <T>Reopen</T>
              </PillButton>
            </li>
          );
        })}
      </ul>
      {more > 0 && !all ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-1 min-h-8 rounded-md px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none pointer-coarse:min-h-11"
        >
          {gt`Show ${{ count: more }} more`}
        </button>
      ) : null}
    </details>
  );
}
