import { T, useGT } from "gt-react";
import {
  ArrowUpIcon,
  CheckIcon,
  CircleAlertIcon,
  FileIcon,
  ImageIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import {
  useImperativeHandle,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type Ref,
} from "react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { cn } from "~/lib/utils";
import type { CardActionResult } from "../NeedsYouCard";
import { intakeLeadFiles, type LeadAttachment, type LeadIntakeError } from "./leadMessage";

type SendState =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "sent" }
  | { readonly kind: "error"; readonly message: string };

function useIntakeErrorText() {
  const gt = useGT();
  return (error: LeadIntakeError) =>
    error === "unsupported-image"
      ? gt`That image type can't be sent. Attach GIF, HEIC, HEIF, JPEG, PNG or WebP.`
      : error === "empty"
        ? gt`That file is empty or could not be read.`
        : gt`That's more attachments than one message can carry.`;
}

export interface ComposerHandle {
  /** Adds `text` under what is already typed and moves focus there. Nothing is sent. */
  readonly write: (text: string) => void;
}

/** A small composer: text, plus files from paste, drop or the + picker. */
export function SpaceComposer({
  label,
  canSend,
  onSend,
  placeholder,
  sentNote,
  target,
  ref,
}: {
  /** Names the box, such as "Ask Desk". */
  label: string;
  canSend: boolean;
  placeholder: string;
  /** Shown after a send. */
  sentNote: ReactNode;
  /** Where the message goes, beside the + picker. */
  target?: ReactNode;
  ref?: Ref<ComposerHandle> | undefined;
  onSend: (text: string, attachments: ReadonlyArray<LeadAttachment>) => Promise<CardActionResult>;
}) {
  const gt = useGT();
  const intakeErrorText = useIntakeErrorText();
  const fileInput = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<ReadonlyArray<LeadAttachment>>([]);
  const [state, setState] = useState<SendState>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);
  const disabled = !canSend;
  const sending = state.kind === "sending";
  useImperativeHandle(
    ref,
    () => ({
      write: (added) => {
        setText((current) => (current.trim() === "" ? added : `${current.trimEnd()}\n\n${added}`));
        field.current?.focus();
      },
    }),
    [],
  );

  const take = (files: ReadonlyArray<File>) => {
    if (files.length === 0 || disabled) return;
    const { accepted, error } = intakeLeadFiles(files, attachments.length);
    if (accepted.length > 0) setAttachments((current) => [...current, ...accepted]);
    // A file dropped mid-send waits for the next message; the send keeps its own status.
    if (sending) return;
    setState(
      error === null ? { kind: "idle" } : { kind: "error", message: intakeErrorText(error) },
    );
  };

  const send = async () => {
    const message = text.trim();
    if (disabled || sending || (message === "" && attachments.length === 0)) return;
    setState({ kind: "sending" });
    const result = await onSend(message, attachments);
    if (result.ok) {
      setText("");
      const sent = new Set(attachments.map((attachment) => attachment.id));
      setAttachments((current) => current.filter((attachment) => !sent.has(attachment.id)));
      setState({ kind: "sent" });
    } else {
      setState(result.error === null ? { kind: "idle" } : { kind: "error", message: result.error });
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    take([...event.dataTransfer.files]);
  };

  const canSubmit = !disabled && !sending && (text.trim() !== "" || attachments.length > 0);

  return (
    <section aria-label={label} className="flex flex-col">
      <div
        onDragOver={(event) => {
          if (disabled || !event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          // Moving onto a child (the textarea, a chip) fires dragleave on the parent too.
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDragging(false);
        }}
        onDrop={onDrop}
        className={cn(
          "flex flex-col gap-1 rounded-2xl border border-border bg-card px-2 pt-2 pb-2 text-body shadow-xs/5",
          "transition-[border-color,background-color] duration-150 ease-out focus-within:border-ring/60",
          dragging && "border-ring bg-accent/40",
          disabled && "opacity-64",
        )}
      >
        {attachments.length > 0 ? (
          <ul aria-label={gt`Attachments`} className="flex flex-wrap gap-1.5 px-2 pt-1">
            {attachments.map((attachment) => (
              <li
                key={attachment.id}
                className="flex h-7 max-w-56 list-none items-center gap-1.5 rounded-lg border border-border bg-background ps-2.5 pe-0.5 text-meta"
              >
                {attachment.kind === "image" ? (
                  <ImageIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <FileIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 truncate">{attachment.name}</span>
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={gt`Remove ${{ name: attachment.name }}`}
                  disabled={sending}
                  onClick={() =>
                    setAttachments((current) =>
                      current.filter((entry) => entry.id !== attachment.id),
                    )
                  }
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <textarea
          ref={field}
          aria-label={gt`Message`}
          rows={2}
          className="field-sizing-content max-h-64 min-h-14 w-full resize-none bg-transparent px-2.5 py-1.5 text-base text-foreground pointer-fine:text-body outline-none wrap-anywhere placeholder:text-muted-foreground disabled:cursor-not-allowed"
          disabled={disabled || sending}
          placeholder={placeholder}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (state.kind !== "idle" && state.kind !== "sending") setState({ kind: "idle" });
          }}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (files.length === 0) return;
            event.preventDefault();
            take(files);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="flex items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            aria-hidden
            tabIndex={-1}
            onChange={(event) => {
              take([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            size="icon-sm-pill"
            variant="ghost-muted"
            aria-label={gt`Attach files`}
            disabled={disabled || sending}
            onClick={() => fileInput.current?.click()}
          >
            <PlusIcon />
          </Button>
          {target}
          <span className="min-w-0 flex-1 truncate text-meta text-muted-foreground" role="status">
            {state.kind === "sending" ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner size="xs" aria-hidden />
                <T>Sending…</T>
              </span>
            ) : state.kind === "sent" ? (
              <span className="inline-flex items-center gap-1.5">
                <CheckIcon aria-hidden className="size-3.5 text-success" />
                {sentNote}
              </span>
            ) : state.kind === "error" ? (
              <span className="inline-flex items-center gap-1.5 text-destructive-foreground">
                <CircleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{state.message}</span>
              </span>
            ) : null}
          </span>
          <button
            type="button"
            aria-label={gt`Send`}
            disabled={!canSubmit}
            onClick={() => void send()}
            className={cn(
              // 32px disc, 40px hit area.
              "relative inline-flex size-8 shrink-0 items-center justify-center rounded-full outline-none before:absolute before:-inset-1",
              "transition-[background-color,color,transform] duration-150 ease-out active:scale-97",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              canSubmit
                ? "cursor-pointer bg-foreground text-background hover:bg-foreground/85"
                : "bg-accent text-muted-foreground",
            )}
          >
            <ArrowUpIcon aria-hidden className="size-4" />
          </button>
        </div>
      </div>
    </section>
  );
}
