import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { CaptureDialog } from "./CaptureDialog";

/**
 * One quiet line on Home for writing a task down, set like a row of Home's index. Enter opens
 * quick capture with the text, where the user picks a Space and what happens next; the line clears
 * once the task is queued or started.
 */
export function CaptureBox({ spaceId = null }: { spaceId?: string | null }) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [dialog, setDialog] = useState<{ readonly id: number; readonly text: string } | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <form
        aria-label={gt`Capture a task`}
        className={cn(
          "group/capture -mx-1.5 flex h-11 items-center gap-3 rounded-xl px-1.5 transition-colors duration-150",
          "focus-within:bg-accent/60 hover:bg-accent/50",
        )}
        onSubmit={(event) => {
          event.preventDefault();
          setDialog((current) => ({ id: (current?.id ?? 0) + 1, text }));
          setOpen(true);
        }}
      >
        <span
          aria-hidden
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-muted-foreground transition-colors group-focus-within/capture:border-solid group-focus-within/capture:text-foreground"
        >
          <PlusIcon className="size-4" />
        </span>
        <input
          aria-label={gt`Task to capture`}
          placeholder={gt`Capture a task`}
          autoComplete="off"
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
        />
        <button
          type="submit"
          className={cn(
            "h-7 shrink-0 rounded-md px-2.5 text-sm text-muted-foreground transition-opacity duration-150",
            "hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
            // Hidden until the row has focus or text; not clickable while it can't be seen.
            text.trim().length === 0 &&
              "pointer-events-none opacity-0 group-focus-within/capture:pointer-events-auto group-focus-within/capture:opacity-100",
          )}
        >
          <T>Capture</T>
        </button>
      </form>
      {dialog !== null ? (
        <CaptureDialog
          key={dialog.id}
          open={open}
          onOpenChange={setOpen}
          onClosed={() => setDialog(null)}
          onCaptured={() => setText("")}
          initialText={dialog.text}
          initialSpaceId={spaceId}
        />
      ) : null}
    </>
  );
}
