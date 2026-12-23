import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { checkedDirectory, read, root } from "./system.mjs";

// The user's own part of the sweep. State and logs beside these files are never exported.
export const sweepFiles = [
  "settings.json",
  "watchlist.md",
  "rules.md",
  "recurring.md",
  "slack-status.md",
];
const needs = ["briefing", "triage", "meetings", "follow-ups"];
const secret =
  /gh[opusr]_[a-z0-9]{16}|github_pat_|xox[a-z]-[a-z0-9]|sk-[a-z0-9_-]{20}|BEGIN [A-Z ]*PRIVATE KEY/i;

export const sweepDir = (profilePath) => join(dirname(profilePath), "sweep");

export function checkSweep(files) {
  if (!files || typeof files !== "object" || Array.isArray(files))
    throw new Error("Expected the sweep files as an object.");
  for (const [name, text] of Object.entries(files)) {
    if (!sweepFiles.includes(name)) throw new Error("Unknown sweep file in this export.");
    if (typeof text !== "string" || text.length > 200_000)
      throw new Error("Check the sweep file " + name + ".");
    if (secret.test(text))
      throw new Error("Remove credentials from " + name + ". Use your app’s own sign-in.");
  }
  if (files["settings.json"] !== undefined) {
    try {
      JSON.parse(files["settings.json"]);
    } catch {
      throw new Error("Invalid JSON in the sweep’s settings.json.");
    }
  }
  return files;
}

/** The user's sweep files, or undefined when the sweep was never set up. */
export function readSweep(profilePath) {
  const dir = sweepDir(profilePath);
  const found = sweepFiles.filter((name) => existsSync(join(dir, name)));
  if (!found.length) return undefined;
  return checkSweep(Object.fromEntries(found.map((name) => [name, read(join(dir, name))])));
}

/** Which files a restore would replace. */
export function sweepConflicts(files, profilePath) {
  const dir = sweepDir(profilePath);
  return Object.keys(files).filter(
    (name) => existsSync(join(dir, name)) && read(join(dir, name)) !== files[name],
  );
}

export function saveSweep(files, profilePath, { replace = false } = {}) {
  checkSweep(files);
  const dir = sweepDir(profilePath);
  const conflicts = sweepConflicts(files, profilePath);
  if (conflicts.length && !replace)
    throw new Error(
      "Your sweep files already exist. Add --replace to back them up and replace them.",
    );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  checkedDirectory(dir);
  const stamp = "." + Date.now() + ".bak";
  for (const [name, text] of Object.entries(files)) {
    const path = join(dir, name);
    if (existsSync(path)) {
      if (!lstatSync(path).isFile()) throw new Error("Expected a regular file at " + path);
      if (!conflicts.includes(name)) continue;
      copyFileSync(path, path + stamp, constants.COPYFILE_EXCL);
    }
    writeFileSync(path, text, { mode: 0o600 });
  }
  return conflicts.length ? stamp : undefined;
}

/** Adds the files that are missing. Never changes one that is there. */
export function initSweep(profilePath) {
  const dir = sweepDir(profilePath);
  const missing = sweepFiles.filter((name) => !existsSync(join(dir, name)));
  if (missing.length)
    saveSweep(
      Object.fromEntries(
        missing.map((name) => [name, readFileSync(join(root, "sweep", "templates", name), "utf8")]),
      ),
      profilePath,
    );
  return missing;
}

/** Every run of a workday as HH:MM, from its first hour through its last. */
export function runTimes(p) {
  if (!p.sweepIntervalMinutes) return [];
  const times = [];
  for (
    let at = p.workdayStart * 60;
    at <= Math.min(p.workdayEnd * 60, 1439);
    at += p.sweepIntervalMinutes
  )
    times.push(
      String(Math.floor(at / 60)).padStart(2, "0") + ":" + String(at % 60).padStart(2, "0"),
    );
  return times;
}

export const sweepPrompt = "Scheduled run: read sweep/references/dispatch.md and follow it.";

export function sweepPlan(p, profilePath) {
  const settings = JSON.parse(read(join(sweepDir(profilePath), "settings.json")));
  const off = needs.filter((flow) => !p.workflows.includes(flow));
  const times = runTimes(p);
  const slack = settings.slack?.userId;
  return [
    "Automatic sweep for " + p.displayName,
    "Your files     " + sweepDir(profilePath),
    "Home           " +
      (settings.home === "auto" ? "Saved without asking" : "You see each result first"),
    "Your issues    " + (settings.linear === "own" ? "May change, within limits" : "Read only"),
    "Slack          " +
      (slack ? "Checked on every run" : "Not set up. Add your member ID to settings.json"),
    "Slack status   " + (settings.slackStatus === true ? "On" : "Off"),
    "Messages       Never sent",
    "Runs           " +
      (times.length
        ? times.length +
          " a workday, every " +
          p.sweepIntervalMinutes +
          " min, " +
          times[0] +
          " to " +
          times.at(-1)
        : "When you ask. Set sweepIntervalMinutes in your profile for a schedule"),
    ...(off.length
      ? ["", "Turn on these workflows so Home shows everything: " + off.join(", ")]
      : []),
    "",
    "Try one now. Open this folder as a project in T3 and say “Run the sweep.”",
    ...(times.length
      ? [
          "",
          "To schedule it, see sweep/README.md. Prompt for each task:",
          "  " + sweepPrompt,
          "Times: " + times.join(" "),
        ]
      : []),
  ].join("\n");
}
