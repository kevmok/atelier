import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { CheckIcon, CrownIcon, SearchIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { cn } from "~/lib/utils";
import { pickableThreads } from "./spaces.logic";

/**
 * Existing threads, newest first, filtered as you type. One in another group, or leading another
 * Space, says so: joining moves it. The list is one tab stop (arrows move, Space or Enter picks,
 * Down from the search enters it); Enter in the search picks the highlighted match, not submit.
 */
export function ThreadPicker({
  threads,
  exclude,
  selected,
  onToggle,
  multiple,
  label,
  inputId,
  leads,
}: {
  threads: ReadonlyArray<EnvironmentThreadShell>;
  exclude?: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  onToggle: (thread: EnvironmentThreadShell) => void;
  multiple: boolean;
  label: string;
  /** Lets a surrounding `<label htmlFor>` focus the search field. */
  inputId?: string;
  /** Other Spaces' leads: thread id to Project name. */
  leads?: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const shown = pickableThreads(threads, { query, ...(exclude ? { exclude } : {}) });
  // A narrower search can leave the remembered row past the end.
  const activeIndex = Math.min(active, Math.max(shown.length - 1, 0));

  const focusOption = (index: number) => {
    const next = Math.max(0, Math.min(index, shown.length - 1));
    setActive(next);
    list.current?.querySelectorAll<HTMLElement>('[role="option"]')[next]?.focus();
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const target =
      event.key === "ArrowDown"
        ? activeIndex + 1
        : event.key === "ArrowUp"
          ? activeIndex - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? shown.length - 1
              : null;
    if (target === null) return;
    event.preventDefault();
    focusOption(target);
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon aria-hidden className="size-3" />
        </InputGroupAddon>
        <InputGroupInput
          id={inputId}
          aria-label={gt`Search threads`}
          placeholder={gt`Search threads`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              // Enter picks a thread here; submitting the form is the dialog's button.
              event.preventDefault();
              const thread = shown[activeIndex];
              if (thread !== undefined) onToggle(thread);
              return;
            }
            if (event.key !== "ArrowDown" || shown.length === 0) return;
            event.preventDefault();
            focusOption(activeIndex);
          }}
        />
      </InputGroup>
      {shown.length === 0 ? (
        <p className="rounded-lg border border-border px-3 py-3 text-xs text-muted-foreground">
          <T>No matching threads.</T>
        </p>
      ) : (
        <ul
          ref={list}
          aria-label={label}
          aria-multiselectable={multiple}
          role="listbox"
          onKeyDown={onListKeyDown}
          className="flex max-h-64 flex-col gap-px overflow-y-auto scrollbar-gutter-stable rounded-lg border border-border p-1"
        >
          {shown.map((thread, index) => {
            const isSelected = selected.has(thread.id);
            const leadOf = leads?.get(thread.id);
            return (
              <li
                key={`${thread.environmentId}:${thread.id}`}
                role="option"
                aria-selected={isSelected}
                tabIndex={index === activeIndex ? 0 : -1}
                onClick={() => {
                  setActive(index);
                  onToggle(thread);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onToggle(thread);
                  }
                }}
                className={cn(
                  "flex h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset",
                  isSelected && "bg-accent",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center border border-input",
                    multiple ? "rounded-sm" : "rounded-full",
                    isSelected && "border-primary bg-primary text-primary-foreground",
                  )}
                >
                  {isSelected ? (
                    multiple ? (
                      <CheckIcon className="size-3" />
                    ) : (
                      <span className="size-1.5 rounded-full bg-primary-foreground" />
                    )
                  ) : null}
                </span>
                <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                {leadOf !== undefined ? (
                  <span className="flex min-w-0 shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    <CrownIcon aria-hidden className="size-3 shrink-0" />
                    <span className="truncate">{gt`Lead of ${{ space: leadOf }}`}</span>
                  </span>
                ) : thread.group ? (
                  <span className="shrink-0 truncate text-xs text-muted-foreground">
                    {gt`in ${{ group: thread.group.name }}`}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
