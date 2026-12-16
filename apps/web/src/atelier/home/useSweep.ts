import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { hasIntegration } from "../config";
import { profile } from "../profile";
import { request } from "../queue/api";
import { onLiveBriefingUpdated } from "../queue/liveQueue";
import type { Plan } from "./plan.logic";
import { briefSections, emptySweep, readBrief, waitingEntries } from "./sweep.logic";

const sections = briefSections(profile, isElectron, hasIntegration("slack"));
let writes = Promise.resolve();

export function useSweep({ online }: { online: boolean; lastChecked: string | null }) {
  const gt = useGT();
  const [brief, setBrief] = useState(emptySweep);
  const [unavailable, setUnavailable] = useState(Boolean(sections));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the local briefing on mount, reconnect and each change reported by the queue
  useEffect(() => {
    if (!online || !sections) return;
    // A newer notification may arrive while an older snapshot is still loading.
    let latest = 0;
    const load = () => {
      const revision = ++latest;
      void request("/briefing")
        .then((body) => {
          if (revision !== latest) return;
          const snapshot = readBrief(body, sections);
          setBrief(snapshot);
          setUnavailable(snapshot === emptySweep && (body as { at?: string } | null)?.at !== "");
        })
        .catch(() => {
          if (revision === latest) setUnavailable(true);
        });
    };
    const stop = onLiveBriefingUpdated(load);
    load();
    return () => {
      latest++;
      stop();
    };
  }, [online]);

  // Send only Slack waits, in edit order. A cleared list removes the final wait.
  function publish(followUps: Plan["followUps"]) {
    const waiting = waitingEntries(followUps);
    writes = writes
      .then(async () => {
        await request("/briefing", { method: "PATCH", body: { waiting } });
      })
      .catch(() => {
        toastManager.add({
          type: "error",
          title: gt`Saved on this device. Edit the follow-up to retry syncing with the local queue.`,
        });
      });
  }

  return { brief, unavailable, publish: sections?.replies ? publish : undefined };
}
