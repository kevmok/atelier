import { T, useGT } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { DeadlinePart } from "../queue/QueueCard";
import type { ProjectRow } from "../spaces/projects.logic";
import { StepLine } from "../spaces/ProjectParts";
import { Glyph } from "../ui";

/** Projects shown before "Show N more": the ones with a date or a waiting chat come first. */
const SHOWN = 6;

const TEXT_LINK =
  "-mx-1 rounded-md px-1 text-sm text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none";

/** Every project still going, with its next step and date, so none is forgotten. */
export function HomeProjects({
  rows,
  now,
  suggested,
  onOpenSpace,
  onOpenAll,
  className,
}: {
  rows: ReadonlyArray<ProjectRow>;
  now: number;
  /** How many wait for the user's yes or no. */
  suggested: number;
  onOpenSpace: (spaceId: string) => void;
  onOpenAll: () => void;
  className?: string;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const hidden = rows.length - SHOWN;
  const at = new Date(now).toISOString();
  return (
    <section aria-label={gt`Projects`} className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm text-muted-foreground">
          <T>Projects</T>
        </h2>
        <button type="button" onClick={onOpenAll} className={TEXT_LINK}>
          {suggested > 0 ? gt`All projects, ${{ count: suggested }} to confirm` : gt`All projects`}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No projects yet.</T>
        </p>
      ) : (
        <ul className="-mx-1.5 flex flex-col">
          {(all ? rows : rows.slice(0, SHOWN)).map(({ space, running, waiting }) => (
            <li key={space.id} className="list-none">
              <button
                type="button"
                onClick={() => onOpenSpace(space.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg px-1.5 py-1.5 text-start transition-colors duration-150 hover:bg-accent/50",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
                )}
              >
                <Glyph emoji={space.emoji ?? "·"} size="sm" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-baseline gap-3">
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">
                      {space.name}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
                      {waiting > 0 ? (
                        <span className="text-attention">{gt`${{ count: waiting }} waiting`}</span>
                      ) : running > 0 ? (
                        <span>{gt`${{ count: running }} running`}</span>
                      ) : null}
                      {space.due === null ? null : (
                        <>
                          {waiting + running > 0 ? <span aria-hidden>·</span> : null}
                          <DeadlinePart deadline={space.due} now={at} />
                        </>
                      )}
                    </span>
                  </span>
                  <span className="truncate text-sm text-muted-foreground">
                    <StepLine space={space} />
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="self-start rounded-md text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        >
          {all ? gt`Show fewer` : gt`Show ${{ count: hidden }} more`}
        </button>
      ) : null}
    </section>
  );
}
