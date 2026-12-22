// Home's floating Ask box. With Desk running it is the Space composer pointed at Desk; without
// it, one compact row says why and holds the "Start Desk" pill, so it covers little of the cards.

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Spinner } from "../../components/ui/spinner";
import { cn } from "~/lib/utils";
import type { DeskState } from "../desk/desk";
import type { CardActionResult } from "../NeedsYouCard";
import type { LeadAttachment } from "../spaces/leadMessage";
import { SpaceComposer } from "../spaces/SpaceComposer";
import { PillButton } from "../ui";

/** The box's lift off the page, so it reads as floating over the cards. */
const FLOAT_CLASS = "rounded-2xl shadow-lg/10 dark:shadow-lg/40";

const COMPOSER_FIELD = "textarea, [contenteditable='true']";

/** One row in the composer's frame: what shows while Desk is missing, loading or offline. */
function DeskStandIn({
  desk,
  onStarted,
}: {
  desk: Pick<DeskState, "status" | "start">;
  onStarted: () => void;
}) {
  const gt = useGT();
  const [starting, setStarting] = useState(false);
  const start = async () => {
    if (starting) return;
    setStarting(true);
    try {
      if ((await desk.start()) !== null) onStarted();
    } finally {
      setStarting(false);
    }
  };
  const line =
    desk.status === "offline"
      ? gt`Desk is out of reach while the queue is offline.`
      : desk.status === "loading" || starting
        ? gt`Ask Desk anything…`
        : gt`Desk isn't running yet. Start it to ask anything here.`;
  return (
    <section
      aria-label={gt`Ask Desk`}
      aria-busy={desk.status === "loading" || starting}
      className="flex items-center gap-3 rounded-2xl border border-border bg-card py-2 ps-4 pe-2 text-body shadow-xs/5"
    >
      <p className="min-w-0 flex-1 text-pretty text-muted-foreground">{line}</p>
      {desk.status === "missing" ? (
        <PillButton
          variant="primary"
          disabled={starting}
          icon={starting ? <Spinner size="xs" aria-hidden /> : undefined}
          onClick={() => void start()}
        >
          {starting ? <T>Starting Desk…</T> : <T>Start Desk</T>}
        </PillButton>
      ) : (
        <span
          aria-hidden
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-muted-foreground"
        >
          {desk.status === "loading" ? <Spinner size="xs" /> : <ArrowUpIcon className="size-4" />}
        </span>
      )}
    </section>
  );
}

export function DeskAskBox({
  desk,
  canSend,
  onSend,
}: {
  desk: Pick<DeskState, "status" | "shell" | "start">;
  canSend: (lead: EnvironmentThreadShell) => boolean;
  onSend: (
    lead: EnvironmentThreadShell,
    text: string,
    attachments: ReadonlyArray<LeadAttachment>,
  ) => Promise<CardActionResult>;
}) {
  const gt = useGT();
  const { shell } = desk;
  const boxRef = useRef<HTMLDivElement>(null);
  // "Start Desk" unmounts with the stand-in; when the composer mounts in its place, focus goes
  // into its field instead of dropping to the page.
  const focusComposer = useRef(false);
  const onComposerMount = (node: HTMLDivElement | null) => {
    if (node === null || !focusComposer.current) return;
    focusComposer.current = false;
    node.querySelector<HTMLElement>(COMPOSER_FIELD)?.focus();
  };
  return (
    <div ref={boxRef} className={cn(FLOAT_CLASS)} data-desk-status={desk.status}>
      {desk.status === "ready" && shell !== null ? (
        <div ref={onComposerMount} className="contents">
          <SpaceComposer
            label={gt`Ask Desk`}
            canSend={canSend(shell)}
            placeholder={gt`Ask Desk anything, or tell it what to change…`}
            sentNote={<T>Sent to Desk.</T>}
            onSend={(text, attachments) => onSend(shell, text, attachments)}
          />
        </div>
      ) : (
        <DeskStandIn
          desk={desk}
          onStarted={() => {
            // The shell may already be here, with the composer mounted.
            const field = boxRef.current?.querySelector<HTMLElement>(COMPOSER_FIELD);
            if (field) field.focus();
            else focusComposer.current = true;
          }}
        />
      )}
    </div>
  );
}
