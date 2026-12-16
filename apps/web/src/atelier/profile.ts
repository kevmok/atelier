// The build writes a validated profile into the private build tree only.
// Unit tests run against these fictional settings for repeatable dates and project selection.
export interface AtelierProfile {
  displayName: string;
  workspace: string;
  timeZone: string;
  workdayStart: number;
  workdayEnd: number;
  reviewHour?: number;
  workdays: number[];
  integrations: string[];
  workflows: string[];
  demo: boolean;
  queuePort: number;
  sweepIntervalMinutes: number;
}

export function storageKeyFor(key: string): string {
  return JSON.stringify([
    "atelier-portable",
    profile.workspace,
    profile.queuePort,
    profile.demo,
    key,
  ]);
}

export const profile: AtelierProfile = {
  displayName: "Alex",
  workspace: "workspace",
  timeZone: "America/Chicago",
  workdayStart: 8,
  workdayEnd: 19,
  workdays: [1, 2, 3, 4, 5],
  integrations: ["linear"],
  workflows: ["triage", "meetings", "follow-ups", "review", "briefing"],
  demo: false,
  queuePort: 4410,
  sweepIntervalMinutes: 15,
};
