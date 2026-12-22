// In a thread's header: the Home card the thread works on, one click back.

import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { HouseIcon } from "lucide-react";
import { useStore } from "zustand";

import { Button } from "~/components/ui/button";
import { useLiveQueueStore } from "../queue/liveQueue";
import type { QueueCard } from "../queue/model";
import { track } from "../usage";
import { useDayPlan } from "./DayPlan";
import { cardForThread } from "./threadCard.logic";

export function ThreadCardLink({ threadId }: { threadId: string }) {
  const cards = useStore(useLiveQueueStore(), (state) => state.cards);
  const { plan } = useDayPlan(false);
  const card = cardForThread(cards, plan.handoffs, threadId);
  return card === null ? null : <CardLink card={card} />;
}

export function CardLink({ card }: { card: Pick<QueueCard, "id" | "title"> }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      className="max-w-56 min-w-0 shrink"
      title={card.title}
      aria-label={gt`Open the card on Home: ${{ title: card.title }}`}
      onClick={() => {
        track("thread.card", { card: card.id });
        void navigate({ to: "/home", search: { card: card.id } });
      }}
    >
      <HouseIcon aria-hidden />
      <span className="truncate">{card.title}</span>
    </Button>
  );
}
