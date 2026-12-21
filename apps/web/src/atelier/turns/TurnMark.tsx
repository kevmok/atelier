import { CheckIcon, LoaderCircleIcon } from "lucide-react";

import { StatusDot } from "../ui";

export type Turn = "yours" | "working" | "finished";

/** One shape and one color per state, so the mark reads without the color. Pair it with words. */
export function TurnMark({ turn }: { turn: Turn }) {
  switch (turn) {
    case "yours":
      return <StatusDot tone="attention" className="size-2" />;
    case "working":
      return (
        <LoaderCircleIcon aria-hidden className="size-3 text-running motion-safe:animate-spin" />
      );
    case "finished":
      return <CheckIcon aria-hidden className="size-3 text-success" />;
  }
}
