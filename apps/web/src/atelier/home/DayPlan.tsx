import { profile, storageKeyFor } from "../profile";
import { T, useGT } from "gt-react";
import { StarIcon, Clock3Icon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { firstTip } from "./tips";
import { toastManager } from "~/components/ui/toast";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverTrigger, PopoverPopup } from "~/components/ui/popover";
import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import type { QueueCard } from "../queue/model";
import { hasSlackThread } from "./sweep.logic";
import { addDays } from "../queue/time.logic";
import { emptyPlan, PlanSchema, type Day, type Plan } from "./plan.logic";

const key = storageKeyFor("atelier:day-plan:v1");
export function recordHandoff(id: string, thread: string, at: number) {
  if (profile.demo) return;
  writeLocalStorageValue<Plan, typeof PlanSchema.Encoded>(
    key,
    (plan) => ({ ...plan, handoffs: { ...plan.handoffs, [id]: { thread, at } } }),
    emptyPlan,
    PlanSchema,
  );
}
export function useDayPlan(fixtures: boolean) {
  const [plan, save] = useLocalStorage(fixtures ? key + ":sample" : key, emptyPlan, PlanSchema);
  return { plan, save, fixtures };
}
type Controls = ReturnType<typeof useDayPlan> & {
  day: Day;
  publish?: ((waits: Plan["followUps"]) => void) | undefined;
};
export const PlanContext = createContext<Controls | null>(null);

export function PlanTools({ card }: { card: QueueCard }) {
  const controls = useContext(PlanContext);
  if (!controls) return null;
  return <Tools card={card} {...controls} />;
}

function Tools({ card, plan, save, day, publish, fixtures }: Controls & { card: QueueCard }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState("");
  const [date, setDate] = useState("");
  const id = card.id;
  const focused = day.pins.includes(id);
  const full = day.pins.length >= 3 && !focused;
  const waits = plan.followUps[id] ?? [];
  const status = day.handoffs.get(id);
  const slack = !!publish && hasSlackThread(card.source_links);
  const replies = day.people.filter((w) => w.id === id && w.reply);
  const label =
    status === "running"
      ? gt`Agent working`
      : status === "review"
        ? gt`Ready for review`
        : status === "blocked"
          ? gt`Agent blocked`
          : status === "unknown"
            ? gt`Check handoff`
            : null;
  const toggle = () => {
    save({
      ...plan,
      date: day.today,
      pins: focused ? day.pins.filter((k) => k !== id) : [...day.pins, id],
    });
    if (!focused && firstTip("focus", fixtures))
      toastManager.add({
        type: "success",
        title: gt`Added to Focus · ${{ count: day.pins.length + 1 }} of 3`,
        description: gt`Open Focus to see today’s picks.`,
      });
  };
  const update = (next: typeof waits) => {
    const followUps = { ...plan.followUps };
    if (next.length) followUps[id] = next;
    else delete followUps[id];
    save({ ...plan, followUps });
    if (slack || waits.some((w) => w.since)) publish?.(followUps);
  };
  const until = date || addDays(day.today, 1);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <button
        type="button"
        className="inline-flex min-h-6 items-center gap-1 hover:text-foreground disabled:opacity-60 pointer-coarse:min-h-11"
        disabled={full}
        aria-pressed={focused}
        onClick={toggle}
      >
        <StarIcon
          aria-hidden
          className={focused ? "size-3.5 fill-current text-foreground" : "size-3.5"}
        />
        {focused ? gt`In focus` : full ? gt`Focus full` : gt`Focus`}
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="inline-flex min-h-7 min-w-0 max-w-full items-center pointer-coarse:min-h-11">
          <Clock3Icon aria-hidden className="me-1 size-3.5 shrink-0" />
          <span className="truncate">
            {waits.length
              ? gt`Waiting on ${{ name: waits.map((w) => w.person).join(", ") }}`
              : gt`Wait for someone`}
          </span>
        </PopoverTrigger>
        <PopoverPopup align="start" padding="compact" width="sm">
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const name = person.trim();
              if (!name || until < day.today) return;
              update([
                ...waits.filter((w) => w.person.toLowerCase() !== name.toLowerCase()),
                {
                  person: name,
                  date: until,
                  version: card.updated_at,
                  ...(slack ? { since: new Date().toISOString() } : {}),
                },
              ]);
              if (firstTip("wait", fixtures))
                toastManager.add({
                  type: "success",
                  title: gt`Waiting on ${{ name }}`,
                  description: gt`Check Waiting anytime. The card returns to Needs you by ${{ date: until }}.`,
                });
              setPerson("");
              setDate("");
              setOpen(false);
            }}
          >
            {waits.map((w) => (
              <div
                key={w.person}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span className="min-w-0 wrap-anywhere">
                  {w.person} · {replies.some((r) => r.person === w.person) ? gt`Replied` : w.date}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => update(waits.filter((v) => v !== w))}
                >
                  <T>Stop waiting</T>
                </Button>
              </div>
            ))}
            <label className="text-sm">
              <T>Waiting on</T>
              <Input
                value={person}
                maxLength={80}
                required
                onChange={(e) => setPerson(e.target.value)}
              />
            </label>
            <label className="text-sm">
              <T>Follow up on</T>
              <Input
                type="date"
                min={day.today}
                required
                value={until}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            {slack ? (
              <p className="text-xs text-muted-foreground">
                <T>Use their Slack name. This thread is checked for new replies.</T>
              </p>
            ) : null}
            <Button type="submit" disabled={!person.trim()}>
              <T>Save follow-up</T>
            </Button>
          </form>
        </PopoverPopup>
      </Popover>
      {replies.map((r) => (
        <a
          key={r.person}
          href={r.reply}
          target="_blank"
          rel="noreferrer"
          className="min-w-0 font-medium text-foreground underline underline-offset-2 wrap-anywhere"
        >{gt`${{ name: r.person }} replied`}</a>
      ))}
      {waits.length > 0 && !replies.length ? (
        <span>
          {waits.some((w) => w.date <= day.today)
            ? gt`Follow up today`
            : waits.some((w) => w.version !== card.updated_at)
              ? gt`Card updated`
              : gt`Follow up ${{ date: waits.map((w) => w.date).sort()[0]! }}`}
        </span>
      ) : null}
      {day.optional.has(id) ? (
        <span>
          <T>Optional</T>
        </span>
      ) : null}
      {day.pending.has(id) && !day.held.has(id) && !waits.length && !label ? (
        <span>
          <T>Waiting for an update</T>
        </span>
      ) : null}
      {day.overdue.has(id) && !card.deadline ? (
        <span className="font-medium text-warning-foreground">
          <T>Overdue</T>
        </span>
      ) : null}
      {label ? <span className="font-medium text-foreground">{label}</span> : null}
      {plan.handoffs[id] ? (
        <button
          type="button"
          className="underline"
          onClick={() => {
            const handoffs = { ...plan.handoffs };
            delete handoffs[id];
            save({ ...plan, handoffs });
          }}
        >
          <T>Stop tracking</T>
        </button>
      ) : null}
    </div>
  );
}
