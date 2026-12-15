import { storageKeyFor } from "../profile";
import { useGT } from "gt-react";
import { toastManager } from "~/components/ui/toast";
import * as Schema from "effect/Schema";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

function tipsKey(sample: boolean) {
  return storageKeyFor(sample ? "atelier:tips:sample" : "atelier:tips");
}
export function useHomeTips(sample: boolean) {
  return useLocalStorage(tipsKey(sample), true, Schema.Boolean);
}

export function firstTip(
  name: "focus" | "wait" | "handoff" | "dismiss" | "snooze",
  sample: boolean,
) {
  const key = tipsKey(sample);
  const seen = key + ":" + name;
  if (
    !readLocalStorageValue(key, true, Schema.Boolean) ||
    readLocalStorageValue(seen, false, Schema.Boolean)
  )
    return false;
  writeLocalStorageValue(seen, true, false, Schema.Boolean);
  return true;
}
export function useHandoffTip() {
  const gt = useGT();
  return (sample: boolean) => {
    if (!sample && firstTip("handoff", false))
      toastManager.add({
        type: "success",
        title: gt`Sent to the agent`,
        description: gt`Track active work in Waiting. Check Needs you for questions and results.`,
      });
  };
}
