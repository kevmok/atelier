import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { toastManager } from "~/components/ui/toast";
import { usePrimaryEnvironmentId } from "~/state/environments";
import type { Sweep } from "./sweep.logic";
import { tidyChats, undoTidying, type TidiedChats } from "./tidy";

/** Files and settles the chats a new briefing lists, then says so, with Undo. */
export function TidyChats({ brief }: { brief: Sweep }) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const say = useEffectEvent((tidied: TidiedChats) => {
    const { filed, settled } = tidied;
    if (filed.length + settled.length === 0) return;
    const titles = settled.map(({ title }) => title).join(", ");
    const lines = [
      ...(settled.length > 0 ? [gt`Settled: ${{ titles }}.`] : []),
      ...filed.map(
        ({ thread, group }) => gt`Moved ${{ title: thread.title }} to ${{ project: group.name }}.`,
      ),
    ];
    const toastId = toastManager.add({
      type: "success",
      title: settled.length > 0 ? gt`Finished chats settled` : gt`Chats added to your projects`,
      description: lines.join(" "),
      timeout: 20_000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          void undoTidying(tidied).then((undone) => {
            if (!undone) toastManager.add({ type: "error", title: gt`Couldn't undo all of that` });
          });
        },
      },
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- act once on each briefing an agent publishes
  useEffect(() => {
    if (!environmentId) return;
    void tidyChats(brief, environmentId)
      .then(say)
      .catch(() => undefined); // the next briefing asks again
  }, [brief, environmentId]);
  return null;
}
