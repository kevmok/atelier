import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { isWindowsPlatform } from "~/lib/utils";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "~/threadNotifications";
import { storageKeyFor } from "../profile";
import { useFixtureRoute } from "../useFixtureRoute";
import { useLater } from "./DoNext";
import { useHomeRequest, type HomeRequest } from "./homeRequest";
import { clockTime } from "./meetingPrep.logic";
import { dueReminders, type Reminder } from "./reminders.logic";
import type { Sweep } from "./sweep.logic";
import { useLiveDay } from "./useLiveDay";

const Sent = Schema.Record(Schema.String, Schema.Number);
const sentKey = storageKeyFor("atelier:reminders-sent");
const KEEP_MS = 24 * 60 * 60_000;

function wasSent({ key }: Reminder) {
  return readLocalStorageValue(sentKey, {}, Sent)[key] !== undefined;
}
function markSent({ key, at }: Reminder) {
  writeLocalStorageValue(
    sentKey,
    (sent) => ({
      ...Object.fromEntries(Object.entries(sent).filter(([, time]) => time > at - KEEP_MS)),
      [key]: at,
    }),
    {},
    Sent,
  );
}

/** Shows each due reminder once, and only when T3's notifications are on and allowed. */
export function ReminderNotices({
  due,
  onOpen,
}: {
  due: readonly Reminder[];
  onOpen: (request: HomeRequest) => void;
}) {
  const gt = useGT();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands reminders whose time has come to the system's notifications
  useEffect(() => {
    for (const reminder of due) {
      const { notificationMode: mode } = getClientSettings();
      if (
        !hasDesktopNotifications(mode) ||
        typeof Notification === "undefined" ||
        Notification.permission !== "granted" ||
        wasSent(reminder)
      )
        continue;
      // Marked first, so a reload right after can never show it twice.
      markSent(reminder);
      const body =
        reminder.body ??
        (reminder.start ? gt`Starts at ${{ time: clockTime(reminder.start) }}` : "");
      if (hasNotificationSound(mode)) {
        void playNotificationSound("input", () =>
          hasNotificationSound(getClientSettings().notificationMode),
        );
      }
      try {
        const notification = new Notification(reminder.title, {
          body,
          silent: true,
          // Windows drops clicks once a notification moves to its Notification Center.
          requireInteraction: isWindowsPlatform(navigator.platform),
        });
        notification.addEventListener("click", () => {
          notification.close();
          window.focus();
          void window.desktopBridge?.revealWindow().catch(() => undefined);
          onOpen(reminder.opens);
        });
      } catch {
        // Some browsers expose Notification but reject desktop presentation.
      }
    }
  });
  return null;
}

function LiveReminders({ brief }: { brief: Sweep }) {
  const navigate = useNavigate();
  const { items, day, now } = useLiveDay(brief);
  const later = useLater(false, day.today);
  return (
    <ReminderNotices
      due={dueReminders(items, day, now, later.ids)}
      onOpen={(request) => {
        useHomeRequest.setState({ request });
        void navigate({ to: "/home" });
      }}
    />
  );
}

/** Mounted once at the app's root. Off in sample mode, and in tests unless one turns it on. */
export function Reminders({
  brief,
  enabled = import.meta.env.MODE !== "test",
}: {
  brief: Sweep;
  enabled?: boolean;
}) {
  const sample = useFixtureRoute();
  return enabled && !sample ? <LiveReminders brief={brief} /> : null;
}
