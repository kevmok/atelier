import { T, useGT } from "gt-react";
import { useState, useEffect } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
} from "~/components/ui/dialog";
import { cn } from "~/lib/utils";
import { request } from "../queue/api";
import { centralDate } from "../queue/time.logic";
import { MeetingPrep, type useMeetingVisibility } from "./MeetingPrep";
import { clockTime, isLive } from "./meetingPrep.logic";
import type { Meeting } from "./sweep.logic";
import { formatMeetingDate } from "../spaces/meetings/meetings.logic";
import type { SpacesWorld } from "../spaces/world";
import type { HomeCardItem } from "./HomeView";
import { Guide, type HomeDialog } from "./Guidance";
import { PlanDay } from "./PlanDay";
import type { PlanEntry } from "./proposal.logic";
import type { BuildIdea } from "./sweep.logic";
import type { View } from "./plan.logic";
import { tomorrowChoices } from "./sweep.logic";
import { isEvening, type groupRelated, type Day } from "./plan.logic";

interface ListProps {
  items: readonly HomeCardItem[];
  jump: (item: HomeCardItem) => void;
}
function Links({ items, jump }: ListProps) {
  return (
    <div className="flex flex-col items-start gap-1">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="w-full rounded-lg py-1 text-left text-sm wrap-anywhere hover:underline"
          onClick={() => jump(item)}
        >
          {item.title}
        </button>
      ))}
    </div>
  );
}

export function PlanRail({
  day,
  plan,
  items,
  jump,
  onRisk,
  onOpenPlan,
}: ListProps & {
  day: Day;
  plan: readonly PlanEntry[];
  onRisk: (id: string) => void;
  onOpenPlan: () => void;
}) {
  const gt = useGT();
  if (!plan.length && !day.people.length && !day.risks.size) return null;
  return (
    <div className="flex flex-col gap-2">
      {plan.length ? (
        <section aria-label={gt`Today's plan`} className="flex min-w-0 flex-col gap-1">
          <h2 className="font-medium">
            <T>Today's plan</T>
          </h2>
          {plan.map(({ key, title, start, item }) => (
            <button
              key={key}
              type="button"
              onClick={() => (item ? jump(item) : onOpenPlan())}
              className="flex w-full min-w-0 items-baseline gap-3 rounded-md py-1 text-start text-sm hover:underline"
            >
              <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">
                {start === null ? gt`Any time` : clockTime(new Date(start).toISOString())}
              </span>
              <span className="min-w-0 wrap-anywhere">{title}</span>
            </button>
          ))}
        </section>
      ) : null}
      {day.people.length ? (
        <section className="mt-2 min-w-0">
          <h2 className="mb-1 font-medium">
            <T>Waiting on</T>
          </h2>
          {day.people.map((w) => {
            const item = items.find((i) => i.key === w.id);
            return item ? (
              <button
                type="button"
                key={JSON.stringify([w.id, w.person])}
                onClick={() => jump(item)}
                className="flex w-full min-w-0 items-baseline justify-between gap-3 rounded-md py-1.5 text-left text-sm hover:bg-accent/50"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{w.person}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.title}</span>
                </span>
                <span className="shrink-0 text-xs tabular-nums">
                  {w.reply ? gt`Replied` : w.date <= day.today ? gt`Follow up` : w.date}
                </span>
              </button>
            ) : null;
          })}
        </section>
      ) : null}
      {day.risks.size ? (
        <h2 className="mt-3 font-medium">
          <T>Projects at risk</T>
        </h2>
      ) : null}
      {Array.from(day.risks, ([id, risk]) => (
        <button
          type="button"
          key={id}
          onClick={() => onRisk(id)}
          className="flex justify-between gap-2 text-sm hover:underline"
        >
          <span className="truncate">{risk.name}</span>
          <span className="shrink-0 text-muted-foreground">{gt`${{ count: risk.count }} to check`}</span>
        </button>
      ))}
    </div>
  );
}

interface Props extends ListProps {
  day: Day;
  world: SpacesWorld;
  online: boolean;
  setTomorrow: (pins: readonly string[]) => void;
  now: number;
}

function Review({
  day,
  items,
  jump,
  online,
  world,
  setTomorrow,
  incomplete,
}: Props & { incomplete: boolean }) {
  const gt = useGT();
  const choices = tomorrowChoices(items, day);
  const reasons: Record<string, string> = {
    late: gt`Unfinished`,
    due: gt`Due tomorrow`,
    follow: gt`Follow up`,
    needs: gt`Needs you`,
    focus: gt`In today’s plan`,
  };
  const [done, setDone] = useState<{ id: string; title: string }[] | null | "failed">(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- query resolved cards only while the review is open
  useEffect(() => {
    if (!online || world.fixtures) return;
    let current = true;
    void request("/cards?status=resolved&limit=500")
      .then((raw) => {
        const rows = (raw as { cards?: unknown })?.cards;
        if (!Array.isArray(rows)) throw new Error("Missing resolved cards");
        if (current)
          setDone(
            rows.flatMap((r: unknown) => {
              if (
                !r ||
                typeof r !== "object" ||
                !("id" in r) ||
                typeof r.id !== "string" ||
                !("resolved_at" in r) ||
                !("title" in r) ||
                typeof r.title !== "string" ||
                typeof r.resolved_at !== "string"
              )
                return [];
              const at = Date.parse(r.resolved_at);
              return Number.isFinite(at) && centralDate(at) === day.today
                ? [{ id: r.id, title: r.title }]
                : [];
            }),
          );
      })
      .catch(() => {
        if (current) setDone("failed");
      });
    return () => {
      current = false;
    };
  }, [online, world.fixtures, day.today]);
  const sections = [
    { key: "open", label: <T>Still needs you</T>, rows: items.filter((i) => day.needs.has(i.key)) },
    { key: "waiting", label: <T>Waiting</T>, rows: items.filter((i) => day.pending.has(i.key)) },
    { key: "due", label: <T>Due tomorrow</T>, rows: day.dueTomorrow },
  ];
  return (
    <div className="flex flex-col gap-3">
      {incomplete ? (
        <p role="status" className="text-sm text-warning-foreground">
          <T>Some sources could not be checked. This review may be incomplete.</T>
        </p>
      ) : null}
      {(!incomplete && choices.length) || day.next.length ? (
        <section className="border-b pb-3">
          <h3 className="mb-2 font-medium">
            <T>Tomorrow’s plan</T>
          </h3>
          {day.next.length ? (
            <>
              <Links
                items={day.next.flatMap((id) => items.filter((i) => i.key === id))}
                jump={jump}
              />
              <Button size="sm" variant="outline" onClick={() => setTomorrow([])}>
                <T>Clear tomorrow’s plan</T>
              </Button>
            </>
          ) : (
            <>
              {choices.map(({ item, reason }) => (
                <div
                  key={item.key}
                  className="flex flex-wrap items-baseline justify-between gap-x-2 py-1 text-sm"
                >
                  <button
                    type="button"
                    onClick={() => jump(item)}
                    className="min-w-0 flex-1 text-start wrap-anywhere hover:underline"
                  >
                    {item.title}
                  </button>
                  <span className="text-xs text-muted-foreground">{reasons[reason]}</span>
                </div>
              ))}
              <Button
                className="mt-2"
                size="sm"
                onClick={() => setTomorrow(choices.map((c) => c.item.key))}
              >
                <T>Use these tomorrow</T>
              </Button>
            </>
          )}
        </section>
      ) : null}
      <h3 className="font-medium">
        <T>Completed today</T>
      </h3>
      {!online || done === "failed" ? (
        <T>Completion history unavailable.</T>
      ) : done === null ? (
        <T>Checking…</T>
      ) : done.length ? (
        <ul className="list-disc space-y-1 ps-4 text-sm">
          {done.map(({ title, id }) => (
            <li key={id}>{title}</li>
          ))}
        </ul>
      ) : (
        <T>No completed cards today.</T>
      )}
      {sections
        .filter((s) => s.rows.length)
        .map((s) => (
          <section key={s.key} className="border-t pt-3">
            <h3 className="mb-1 font-medium">
              {s.label} · {s.rows.length}
            </h3>
            <Links items={s.rows} jump={jump} />
          </section>
        ))}
    </div>
  );
}

/** In a narrow window the next call shows only once it is close. */
const SOON_MS = 30 * 60_000;

export function Briefing(
  props: Props & {
    mode: HomeDialog;
    setHiddenMeetings: ReturnType<typeof useMeetingVisibility>[1];
    setMode: (mode: HomeDialog) => void;
    setTips: (enabled: boolean) => void;
    changeView: (view: View) => void;
    ideas: readonly BuildIdea[];
    savePlan: (pins: readonly string[], at: Readonly<Record<string, number>>) => void;
    incomplete: boolean;
    promptKind: string | undefined;
    /** A suggestion with its own filled button is showing, so these stay outlined. */
    suggesting: boolean;
    /** The next call, unless the suggestion already covers it. */
    upNext: Meeting | undefined;
    /** The call to open meeting prep on; null opens the next one. */
    prepFor: string | null;
  },
) {
  const { mode, setMode, promptKind, upNext, now } = props;
  const [busy, setBusy] = useState(false);
  const jump = (item: HomeCardItem) => {
    setMode(null);
    props.jump(item);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {upNext ? (
        <button
          type="button"
          onClick={() => setMode("prep")}
          className={cn(
            "w-full min-w-0 border-s-2 border-foreground/30 ps-3 text-start text-sm hover:underline @5xl:block",
            Date.parse(upNext.start) - now > SOON_MS && "hidden",
          )}
        >
          <span className="block text-xs text-muted-foreground tabular-nums">
            {isLive(upNext, now) ? <T>In progress</T> : <T>Up next</T>} ·{" "}
            {formatMeetingDate(upNext.start, now)}
          </span>
          <span className="block font-medium wrap-anywhere">{upNext.title}</span>
        </button>
      ) : null}
      {isEvening(props.now) ? (
        <Button
          size="sm"
          variant={
            props.suggesting || props.incomplete || props.day.next.length ? "outline" : "default"
          }
          onClick={() => setMode("review")}
        >
          <T>Daily review</T>
        </Button>
      ) : null}
      {promptKind !== "plan" &&
      props.items.some((i) => i.queue) &&
      (!isEvening(props.now) || props.day.pins.length > 0) ? (
        <Button variant="outline" size="sm" onClick={() => setMode("plan")}>
          {props.day.pins.length ? <T>Edit plan</T> : <T>Plan my day</T>}
        </Button>
      ) : null}
      {promptKind !== "meeting" ? (
        <Button variant="outline" size="sm" onClick={() => setMode("prep")}>
          <T>Meeting prep</T>
        </Button>
      ) : null}
      {!isEvening(props.now) ? (
        <Button variant="outline" size="sm" onClick={() => setMode("review")}>
          <T>Daily review</T>
        </Button>
      ) : null}
      <Dialog
        open={mode !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setMode(null);
        }}
      >
        <DialogPopup
          showCloseButton={!busy}
          className={mode === "prep" ? "sm:max-w-4xl" : "sm:max-w-2xl"}
        >
          <DialogHeader>
            <DialogTitle>
              {mode === "guide" ? (
                <T>How Atelier works</T>
              ) : mode === "plan" ? (
                <T>Plan my day</T>
              ) : mode === "prep" ? (
                <T>Meeting prep</T>
              ) : (
                <T>Daily review</T>
              )}
            </DialogTitle>
          </DialogHeader>
          {mode === "guide" ? (
            <Guide {...props} />
          ) : mode === "plan" ? (
            <PlanDay key={props.day.today} {...props} />
          ) : (
            <DialogPanel>
              {mode === "prep" ? (
                <MeetingPrep
                  {...props}
                  key={props.prepFor}
                  jump={jump}
                  busy={busy}
                  setBusy={setBusy}
                  close={() => setMode(null)}
                />
              ) : mode === "review" ? (
                <Review {...props} jump={jump} />
              ) : null}
            </DialogPanel>
          )}
        </DialogPopup>
      </Dialog>
    </div>
  );
}

export function Related({
  groups,
  onSelect,
}: {
  groups: ReturnType<typeof groupRelated>;
  onSelect: (key: string) => void;
}) {
  if (!groups.length) return null;
  return (
    <details className="min-w-0 text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        <T>Related work</T> · {groups.length}
      </summary>
      <div className="mt-2 divide-y divide-border border-y border-border">
        {groups.map((group) => (
          <button
            key={group.key}
            type="button"
            onClick={() => onSelect(group.key)}
            className="flex w-full min-w-0 items-baseline justify-between gap-2 py-2 text-start hover:text-foreground hover:underline"
          >
            <span className="min-w-0 font-medium wrap-anywhere">{group.label}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {group.items.length} <span aria-hidden>›</span>
            </span>
          </button>
        ))}
      </div>
    </details>
  );
}
