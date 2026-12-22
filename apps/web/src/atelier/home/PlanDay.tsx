// "Plan my day": a suggested plan for the time left today, around the calls. The user swaps, removes
// and adds until it is right, then uses it.

import { T, useGT } from "gt-react";
import { HammerIcon, PhoneIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { DialogFooter, DialogPanel } from "~/components/ui/dialog";
import { centralDate } from "../queue/time.logic";
import { useDuration } from "./DayRow";
import type { HomeDialog } from "./Guidance";
import type { HomeCardItem } from "./HomeView";
import { clockTime } from "./meetingPrep.logic";
import type { Day, Reason } from "./plan.logic";
import {
  freeMinutes,
  planChoices,
  recommend,
  schedule,
  swapFor,
  type PlanChoice,
  type PlanSlot,
} from "./proposal.logic";
import type { BuildIdea, Meeting } from "./sweep.logic";

/** How many more ideas show before "Show more". */
const MORE_SHOWN = 4;

const timeOf = (at: number) => clockTime(new Date(at).toISOString());

function useReasonLabel() {
  const gt = useGT();
  return (reason: Reason | null) => {
    switch (reason) {
      case "blocked":
        return gt`Agent needs input`;
      case "review":
        return gt`Ready for review`;
      case "late":
        return gt`Overdue`;
      case "urgent":
        return gt`Urgent`;
      case "follow":
        return gt`Follow up`;
      case "today":
        return gt`Due today`;
      case "prep":
        return gt`Meeting prep`;
      case "repeat":
        return gt`Asked twice`;
      case "high":
        return gt`High priority`;
      case "draft":
        return gt`Draft to send`;
      case "ask":
        return gt`Open request`;
      default:
        return null;
    }
  };
}

function ChoiceText({ choice, planned }: { choice: PlanChoice; planned?: number }) {
  const gt = useGT();
  const duration = useDuration();
  const reason = useReasonLabel();
  const time =
    planned !== undefined && planned < choice.minutes
      ? gt`${{ time: duration(planned) }} to start on it`
      : duration(choice.minutes);
  const parts = [
    choice.idea ? gt`Build` : reason(choice.reason),
    time,
    choice.item?.space?.name ?? null,
  ].filter(Boolean);
  return (
    <div className="min-w-0 flex-1">
      <p className="flex items-start gap-1.5 text-body font-medium text-pretty wrap-anywhere text-foreground">
        {choice.idea ? <HammerIcon aria-hidden className="mt-1 size-3.5 shrink-0" /> : null}
        <span className="min-w-0">{choice.title}</span>
      </p>
      {choice.why ? (
        <p className="line-clamp-2 text-sm text-pretty wrap-anywhere text-muted-foreground">
          {choice.why}
        </p>
      ) : null}
      <p className="text-meta text-muted-foreground">{parts.join(" · ")}</p>
    </div>
  );
}

function CallRow({ call, advice }: { call: Meeting; advice: string | undefined }) {
  const duration = useDuration();
  const minutes = call.end
    ? Math.round((Date.parse(call.end) - Date.parse(call.start)) / 60_000)
    : null;
  return (
    <li className="flex min-w-0 items-baseline gap-3 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
      <span className="w-16 shrink-0 tabular-nums">{clockTime(call.start)}</span>
      <span className="min-w-0 flex-1 wrap-anywhere">
        <PhoneIcon aria-hidden className="me-1.5 inline size-3.5 align-[-2px]" />
        {call.title}
        {minutes ? <> · {duration(minutes)}</> : null}
        {advice ? <span className="block">{advice}</span> : null}
      </span>
    </li>
  );
}

export function PlanDay({
  day,
  items,
  now,
  ideas,
  incomplete,
  setMode,
  savePlan,
}: {
  day: Day;
  items: readonly HomeCardItem[];
  now: number;
  ideas: readonly BuildIdea[];
  /** Some sources could not be checked, so cards may be missing. */
  incomplete: boolean;
  setMode: (mode: HomeDialog) => void;
  savePlan: (pins: readonly string[], at: Readonly<Record<string, number>>) => void;
}) {
  const gt = useGT();
  const duration = useDuration();
  const choices = planChoices(items, day, now, ideas);
  const free = freeMinutes(day.meetings, now);
  const [draft, setDraft] = useState<readonly string[]>(() =>
    day.pins.length ? day.pins : recommend(choices, day.meetings, now),
  );
  const [passed, setPassed] = useState<readonly string[]>([]);
  const [all, setAll] = useState(false);
  const picks = draft.flatMap((key) => choices.find((choice) => choice.key === key) ?? []);
  const keys = picks.map(({ key }) => key);
  const slots = schedule(picks, day.meetings, now);
  const timed = slots.filter(({ start }) => start !== null);
  const untimed = slots.filter(({ start }) => start === null);
  const others = choices.filter(({ key }) => !keys.includes(key));
  const planned = slots.reduce((sum, { minutes }) => sum + minutes, 0);
  const calls = day.meetings.filter(
    (call) =>
      call.choice?.go !== false &&
      centralDate(Date.parse(call.start)) === day.today &&
      Date.parse(call.end ?? call.start) > now,
  );

  // A free day is worth a number, not "a day or more".
  const total = (minutes: number) =>
    minutes < 480 ? duration(minutes) : gt`${{ hours: Math.round(minutes / 30) / 2 }} hours`;
  const passOver = (key: string) => setPassed((prev) => [...prev.filter((k) => k !== key), key]);
  function swap(pick: PlanChoice, next: PlanChoice) {
    setDraft(keys.map((key) => (key === pick.key ? next.key : key)));
    passOver(pick.key);
  }
  function remove(pick: PlanChoice) {
    setDraft(keys.filter((key) => key !== pick.key));
    passOver(pick.key);
  }
  function use() {
    savePlan(
      slots.map(({ choice }) => choice.key),
      Object.fromEntries(timed.map(({ choice, start }) => [choice.key, start!])),
    );
  }

  const pickRow = ({ choice, start, minutes }: PlanSlot) => {
    const next = swapFor(choice, choices, keys, passed);
    return (
      <li
        key={choice.key}
        className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 @md:flex-nowrap"
      >
        <span className="w-16 shrink-0 pt-0.5 text-sm text-foreground tabular-nums">
          {start === null ? null : timeOf(start)}
        </span>
        <ChoiceText choice={choice} planned={minutes} />
        <span className="flex shrink-0 items-center gap-1">
          {next ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={gt`Swap: ${{ title: choice.title }}`}
              onClick={() => swap(choice, next)}
            >
              <T>Swap</T>
            </Button>
          ) : null}
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Remove: ${{ title: choice.title }}`}
            onClick={() => remove(choice)}
          >
            <XIcon aria-hidden />
          </Button>
        </span>
      </li>
    );
  };
  const rows = [
    ...timed.map((slot) => ({ at: slot.start!, node: pickRow(slot) })),
    ...calls.map((call) => ({
      at: Date.parse(call.start),
      node: (
        <CallRow
          key={"call:" + call.start + call.title}
          call={call}
          advice={
            call.url ? day.sweep.guide?.find(({ meeting }) => meeting === call.url)?.say : undefined
          }
        />
      ),
    })),
  ].toSorted((a, b) => a.at - b.at);

  const intro = day.pins.length
    ? gt`Your plan, with times from now. Swap, remove or add anything.`
    : choices.length
      ? gt`Here is what I would do with the rest of today. Swap, remove or add anything.`
      : gt`Nothing is open. Capture a task on Home to start planning.`;
  const over = free > 0 && untimed.length > 0;
  return (
    <>
      <DialogPanel className="@container">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <p className="min-w-0 flex-1 basis-64 text-sm text-pretty text-muted-foreground">
            {intro}
            {incomplete ? (
              <span className="block text-warning-foreground">
                <T>Some sources could not be checked, so something may be missing.</T>
              </span>
            ) : null}
          </p>
          {day.pins.length || passed.length ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDraft(recommend(choices, day.meetings, now));
                setPassed([]);
              }}
            >
              <T>Suggest again</T>
            </Button>
          ) : null}
        </div>
        {rows.length ? (
          <ol aria-label={gt`Your plan`} className="flex flex-col gap-1">
            {rows.map(({ node }) => node)}
          </ol>
        ) : null}
        {untimed.length ? (
          <section aria-label={gt`No time for these`}>
            <h3 className="px-3 text-sm text-muted-foreground">
              {free > 0 ? <T>No room left for these</T> : <T>No working time left today</T>}
            </h3>
            <ul className="flex flex-col gap-1">{untimed.map(pickRow)}</ul>
          </section>
        ) : null}
        {others.length ? (
          <section aria-label={gt`You could also do`} className="border-t border-border pt-4">
            <h3 className="px-3 pb-1 text-sm text-muted-foreground">
              <T>You could also do</T>
            </h3>
            <ul className="flex flex-col gap-1">
              {(all ? others : others.slice(0, MORE_SHOWN)).map((choice) => (
                <li key={choice.key} className="flex min-w-0 items-start gap-3 px-3 py-2">
                  <ChoiceText choice={choice} />
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={gt`Add: ${{ title: choice.title }}`}
                    onClick={() => setDraft([...keys, choice.key])}
                  >
                    <T>Add</T>
                  </Button>
                </li>
              ))}
            </ul>
            {!all && others.length > MORE_SHOWN ? (
              <Button size="sm" variant="ghost-muted" onClick={() => setAll(true)}>
                {gt`Show ${{ count: others.length - MORE_SHOWN }} more`}
              </Button>
            ) : null}
          </section>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <p role="status" className="me-auto self-center text-sm text-muted-foreground tabular-nums">
          {picks.length && free > 0
            ? gt`${{ planned: total(planned) }} planned · ${{ free: total(free) }} free`
            : null}
          {over ? (
            <span className="block text-warning-foreground">
              <T>More than fits today.</T>
            </span>
          ) : null}
        </p>
        <Button variant="outline" size="sm" onClick={() => setMode(null)}>
          <T>Cancel</T>
        </Button>
        <Button size="sm" disabled={!picks.length && !day.pins.length} onClick={use}>
          {picks.length ? <T>Use this plan</T> : <T>Clear plan</T>}
        </Button>
      </DialogFooter>
    </>
  );
}
