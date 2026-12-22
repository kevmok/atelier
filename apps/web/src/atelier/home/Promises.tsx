// "Did you agree to this?": what an agent heard as a promise in a meeting. It becomes work only
// after the user says yes.

import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import type { QueueCard } from "../queue/model";
import type { QueueCardActions } from "../queue/QueueCard";
import { ClampedText } from "../ui";
import type { HomeCardItem } from "./HomeView";

const SHOWN = 2;

export function Promises({
  items,
  onAnswer,
}: {
  items: readonly HomeCardItem[];
  onAnswer: QueueCardActions["answerPromise"];
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const rows = all ? items : items.slice(0, SHOWN);
  const answers = (card: QueueCard) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" variant="outline" onClick={() => onAnswer(card, "yes")}>
        <T>Yes, I'll do it</T>
      </Button>
      <Button size="sm" variant="ghost-muted" onClick={() => onAnswer(card, "hold")}>
        <T>Yes, but not now</T>
      </Button>
      <Button size="sm" variant="ghost-muted" onClick={() => onAnswer(card, "no")}>
        <T>No</T>
      </Button>
    </div>
  );
  return (
    <section
      aria-label={gt`Did you agree to this?`}
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-4"
    >
      <h2 className="text-sm font-medium text-foreground">
        <T>Did you agree to this?</T>
      </h2>
      <ul className="flex min-w-0 flex-col gap-4">
        {rows.map(({ key, title, queue, links }) =>
          queue ? (
            <li key={key} aria-label={title} className="flex min-w-0 list-none flex-col gap-1.5">
              <p className="text-body text-pretty wrap-anywhere text-foreground">{title}</p>
              {queue.body ? (
                <ClampedText className="text-sm text-muted-foreground">{queue.body}</ClampedText>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                {answers(queue)}
                {links}
              </div>
            </li>
          ) : null,
        )}
      </ul>
      {items.length > SHOWN ? (
        <Button
          size="sm"
          variant="ghost-muted"
          className="self-start"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? gt`Show fewer` : gt`Show ${{ count: items.length - SHOWN }} more`}
        </Button>
      ) : null}
    </section>
  );
}
