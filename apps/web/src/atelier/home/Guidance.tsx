import { profile } from "../profile";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { ArrowRightIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { DialogPanel, DialogFooter } from "~/components/ui/dialog";
import type { HomeCardItem } from "./HomeView";
import { nextPrompt, type Day, type View } from "./plan.logic";

export type HomeDialog = "guide" | "plan" | "prep" | "review" | null;
interface TodayProps {
  items: readonly HomeCardItem[];
  day: Day;
  now: number;
  incomplete: boolean;
  changeView: (view: View) => void;
  setMode: (mode: HomeDialog) => void;
  jump: (item: HomeCardItem) => void;
  setTips: (enabled: boolean) => void;
}
export function ViewHint({
  view,
  guide,
  hide,
}: {
  view: View;
  guide: () => void;
  hide: () => void;
}) {
  const gt = useGT();
  const descriptions = {
    needs: gt`Everything open, soonest first. Select one to finish it here.`,
    focus: gt`Your plan for today, in order. Plan my day suggests one around your calls.`,
    waiting: gt`Track follow-ups and work you’ve handed to agents.`,
    all: gt`Use Show more to see related tasks. Filter by project or type.`,
  };
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <span className="min-w-0 flex-auto text-pretty">{descriptions[view]}</span>
      <button
        type="button"
        onClick={guide}
        className="min-h-7 text-xs font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-current pointer-coarse:min-h-11"
      >
        <T>How Atelier works</T>
      </button>
      <button
        type="button"
        onClick={hide}
        className="min-h-7 text-xs hover:text-foreground pointer-coarse:min-h-11"
      >
        <T>Hide tips</T>
      </button>
    </div>
  );
}

export function Guide({
  setMode,
  changeView,
  setTips,
}: Pick<TodayProps, "setMode" | "changeView" | "setTips">) {
  const gt = useGT();
  const [index, setIndex] = useState(0);
  function go(view: View) {
    setMode(null);
    changeView(view);
  }
  const steps = [
    {
      title: gt`Build one thing`,
      text: gt`Build today is one piece of real work to make or decide. Start opens a chat with the first message written. Show another swaps it. Quick ones holds the short messages, so you can do them together.`,
      action: gt`Open Your day`,
      run: () => go("needs"),
    },
    {
      title: gt`Tell Desk what to change`,
      text: gt`Type in the Ask box as you would say it: “not now, I don’t have the accounts yet” or “move it to Friday”. The answer shows on Home, and every change has an Undo.`,
      action: gt`Open Your day`,
      run: () => go("needs"),
    },
    {
      title: gt`Review what needs you`,
      text: gt`Use J and K to move between cards. Mark finished work done. Put on hold keeps a card out of your day until you bring it back. Dismiss an irrelevant suggestion.`,
      action: gt`Open Your day`,
      run: () => go("needs"),
    },
    {
      title: gt`Start from a suggested plan`,
      text: gt`Plan my day suggests what to do and when, around your calls. Swap or remove what you don’t want, then use it. Add to plan on a card adds that card.`,
      action: gt`Plan my day`,
      run: () => setMode("plan"),
    },
    {
      title: gt`Hand work to an agent`,
      text: gt`On a task, choose Work on this. Pick a new or existing thread and review your instructions before sending. The card returns when the agent needs you.`,
      action: gt`Find a task`,
      run: () => go("all"),
    },
    {
      title: gt`Follow up with people`,
      text: gt`Choose Wait for someone on a card. Add a name and a follow-up date for each person. The card comes back when it’s time to check in.`,
      action: gt`Open Waiting`,
      run: () => go("waiting"),
    },
    {
      title: gt`Plan tomorrow`,
      text: gt`Open Daily review to see what you finished and what’s still open. Choose Use these tomorrow to start tomorrow’s plan with the suggested cards.`,
      action: gt`Open daily review`,
      run: () => setMode("review"),
    },
  ];
  const step = steps[index]!;
  return (
    <>
      <DialogPanel>
        <div
          aria-live="polite"
          aria-atomic="true"
          className="flex min-h-40 flex-col items-start gap-2"
        >
          <span className="text-xs text-muted-foreground tabular-nums">{gt`Step ${{ step: index + 1 }} of ${{ total: steps.length }}`}</span>
          <h3 className="font-medium">{step.title}</h3>
          {profile.demo && index === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>
                Atelier uses sample cards in this demo. Your regular T3 projects and threads are
                still live.
              </T>
            </p>
          ) : null}
          <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{step.text}</p>
          <button
            type="button"
            onClick={step.run}
            className="inline-flex min-h-8 items-center gap-1 text-sm font-medium hover:underline pointer-coarse:min-h-11"
          >
            {step.action}
            <ArrowRightIcon aria-hidden className="size-3.5" />
          </button>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() => {
            setTips(false);
            setMode(null);
          }}
        >
          <T>Hide tips</T>
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => (index ? setIndex(index - 1) : setMode(null))}
        >
          {index ? gt`Back` : gt`Skip`}
        </Button>
        <Button
          size="sm"
          onClick={() => (index === steps.length - 1 ? setMode(null) : setIndex(index + 1))}
        >
          {index === steps.length - 1 ? gt`Done` : gt`Next`}
        </Button>
      </DialogFooter>
    </>
  );
}

export function usePrompt({
  items,
  day,
  now,
  incomplete,
  setMode,
  changeView,
  jump,
}: Omit<TodayProps, "setTips">) {
  const gt = useGT();
  if (incomplete) return null;
  const prompt = nextPrompt(items, day, now);
  if (!prompt) return null;
  switch (prompt.kind) {
    case "meeting":
      return {
        kind: prompt.kind,
        text: prompt.live
          ? gt`${{ title: prompt.event.title }} is in progress.`
          : prompt.minutes === 0
            ? gt`${{ title: prompt.event.title }} starts now.`
            : prompt.minutes === 1
              ? gt`${{ title: prompt.event.title }} starts in one minute.`
              : gt`${{ title: prompt.event.title }} starts in ${{ minutes: prompt.minutes }} minutes.`,
        action: gt`Meeting prep`,
        run: () => setMode("prep"),
      };
    case "blocked":
    case "review":
      return {
        kind: prompt.kind,
        text:
          prompt.kind === "blocked"
            ? gt`An agent needs help with “${{ title: prompt.item.title }}”.`
            : gt`“${{ title: prompt.item.title }}” is ready for review.`,
        action: gt`Open card`,
        run: () => jump(prompt.item),
      };
    case "follow":
      return {
        kind: prompt.kind,
        text: prompt.person.reply
          ? gt`${{ name: prompt.person.person }} replied.`
          : gt`Time to follow up with ${{ name: prompt.person.person }}.`,
        action: gt`Open card`,
        run: () => jump(prompt.item),
      };
    case "evening":
      return null;
    case "focus":
      return {
        kind: prompt.kind,
        text:
          day.pins.length === 1
            ? gt`One thing is in your plan for today.`
            : gt`${{ count: day.pins.length }} things are in your plan for today.`,
        action: gt`Open plan`,
        run: () => changeView("focus"),
      };
    case "plan": {
      const overdue =
        prompt.overdue === 1 ? gt`1 overdue card` : gt`${{ count: prompt.overdue }} overdue cards`;
      const meetings =
        prompt.meetings === 1
          ? gt`1 meeting left today`
          : gt`${{ count: prompt.meetings }} meetings left today`;
      const open =
        day.needs.size === 1 ? gt`1 needs you` : gt`${{ count: day.needs.size }} need you`;
      return {
        kind: prompt.kind,
        text: [open, prompt.overdue ? overdue : null, prompt.meetings ? meetings : null]
          .filter(Boolean)
          .join(" · "),
        action: gt`Plan my day`,
        run: () => setMode("plan"),
      };
    }
  }
}
