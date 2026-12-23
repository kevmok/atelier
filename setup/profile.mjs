import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  renameSync,
  rmSync,
  realpathSync,
  constants,
  lstatSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, isAbsolute, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { checkSweep, saveSweep, sweepConflicts } from "./sweep.mjs";
import { checkedDirectory, root } from "./system.mjs";

export const flows = {
  triage: "Find requests and decisions that need my reply",
  meetings: "Prepare questions for upcoming and ongoing calls",
  "follow-ups": "Check replies to things I am waiting on",
  briefing: "Choose today's focus and flag risks",
  review: "Review the day and plan tomorrow",
};
export const profilePath = join(
  resolve(process.env.ATELIER_HOME || join(homedir(), ".atelier")),
  "profile.json",
);
export function defaults() {
  return {
    version: 1,
    displayName: "",
    workspace: "",
    role: "",
    priorities: [],
    ignore: [],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    workdayStart: 9,
    workdayEnd: 17,
    workdays: [1, 2, 3, 4, 5],
    integrations: [],
    workflows: [],
    sweepIntervalMinutes: 0,
    queuePort: 4510,
    mcpPort: 4511,
  };
}
function check(ok, message) {
  if (!ok) throw new Error(message);
}
function text(value, key, limit, optional = false) {
  check(
    typeof value === "string" &&
      (optional || value.trim()) &&
      value.length <= limit &&
      !/[\u0000-\u001f\u007f]/u.test(value),
    "Check " + key + " (one line, up to " + limit + " characters).",
  );
  check(
    !/(?:gh[opusr]_|github_pat_|xox[baprs]-|sk-[a-z0-9]{12}|:\/\/[^ /]+@|(?:api[_-]?key|token|password)\s*[=:])/i.test(
      value,
    ),
    "Remove credentials from " + key + ". Use your app’s own sign-in.",
  );
  return value.trim();
}
function number(value, key, min, max) {
  check(
    Number.isSafeInteger(value) && value >= min && value <= max,
    key + " must be an integer from " + min + " to " + max + ".",
  );
}
export function validate(input) {
  check(
    input && typeof input === "object" && !Array.isArray(input),
    "Use a JSON object for your profile.",
  );
  const base = defaults();
  for (const key of Object.keys(input))
    check(
      Object.hasOwn(base, key),
      "Unknown profile field. Use only keys in templates/profile.example.json.",
    );
  const p = { ...base, ...input };
  check(p.version === 1, "This version of Atelier expects profile version 1.");
  p.displayName = text(p.displayName, "displayName", 60);
  p.workspace = text(p.workspace, "workspace", 500);
  check(
    ![".", "..", "/", "~"].includes(p.workspace) &&
      !p.workspace.startsWith("~/") &&
      !/^[a-z]+:\/\//i.test(p.workspace),
    "Use the project folder name or its full path in T3.",
  );
  p.role = text(p.role, "role", 120, true);
  p.timeZone = text(p.timeZone, "timeZone", 80);
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: p.timeZone });
  } catch {
    throw new Error("Unknown timeZone. Try Europe/Berlin, Asia/Tokyo or UTC.");
  }
  number(p.workdayStart, "workdayStart", 0, 23);
  number(p.workdayEnd, "workdayEnd", p.workdayStart + 1, 24);
  check(
    Array.isArray(p.workdays) && p.workdays.length > 0 && p.workdays.length <= 7,
    "Choose one to seven workdays.",
  );
  for (const day of p.workdays) number(day, "Workday", 0, 6);
  p.workdays = [...new Set(p.workdays)];
  for (const key of ["priorities", "ignore", "workflows", "integrations"]) {
    check(
      Array.isArray(p[key]) && p[key].length <= 25,
      "Use a list of up to 25 items for " + key + ".",
    );
    p[key] = [...new Set(p[key].map((v) => text(v, key, key === "integrations" ? 50 : 200)))];
  }
  p.integrations = [...new Set(p.integrations.map((v) => v.toLowerCase()))];
  for (const app of p.integrations)
    check(
      /^[\p{L}\p{N}][\p{L}\p{N} ._+-]*$/u.test(app),
      "Use app names only. No URLs or credentials.",
    );
  for (const flow of p.workflows)
    check(
      Object.hasOwn(flows, flow),
      "Choose workflows from " + Object.keys(flows).join(", ") + ".",
    );
  if (p.sweepIntervalMinutes !== 0) number(p.sweepIntervalMinutes, "sweepIntervalMinutes", 5, 1440);
  for (const key of ["queuePort", "mcpPort"]) number(p[key], key, 1024, 65535);
  check(p.queuePort !== p.mcpPort, "The queue and MCP need different ports.");
  return p;
}
export function demoProfile() {
  return validate({
    displayName: "Alex",
    workspace: "workspace",
    workflows: Object.keys(flows),
    integrations: ["linear"],
  });
}
function parseProfile(contents) {
  let input;
  try {
    input = JSON.parse(contents);
  } catch {
    throw new Error("Invalid profile JSON. Check the format in templates/profile.example.json.");
  }
  // An export can carry the user's sweep files beside the profile.
  if (!input || typeof input !== "object" || !Object.hasOwn(input, "sweep"))
    return { profile: validate(input) };
  const { sweep, ...profile } = input;
  return { profile: validate(profile), sweep: checkSweep(sweep) };
}
export function readBundle(path = profilePath) {
  if (!existsSync(path))
    throw new Error(
      "No profile at " + path + ". Run node atelier.mjs setup or try node atelier.mjs demo.",
    );
  return parseProfile(readFileSync(path, "utf8"));
}
export const readProfile = (path) => readBundle(path).profile;
function inProject(path) {
  const rel = relative(realpathSync(root), path);
  return rel === "" || (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel));
}
export function saveProfile(input, { path = profilePath, replace = false, sweep } = {}) {
  const p = validate(input);
  path = resolve(path);
  const folder = dirname(path);
  if (inProject(path)) throw new Error("Keep personal profiles outside this checkout.");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (inProject(checkedDirectory(folder)))
    throw new Error("Keep personal profiles outside this checkout.");
  const tmp = join(folder, ".atelier-" + randomUUID());
  try {
    writeFileSync(
      tmp,
      JSON.stringify(sweep ? { ...p, sweep: checkSweep(sweep) } : p, null, 2) + "\n",
      { mode: 0o600, flag: "wx" },
    );
    if (existsSync(path)) {
      if (!replace)
        throw new Error(
          "Profile already exists. Preview your changes first, then add --replace to back it up and replace it.",
        );
      if (!lstatSync(path).isFile()) throw new Error("Expected a regular profile file.");
      const backup = path + "." + Date.now() + ".bak";
      copyFileSync(path, backup, constants.COPYFILE_EXCL);
      renameSync(tmp, path);
      return backup;
    }
    copyFileSync(tmp, path, constants.COPYFILE_EXCL);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function preview(p) {
  const days = p.workdays
    .map((n) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][n])
    .join(" ");
  const line = (list) => list.join(", ") || "None";
  return [
    "Atelier for " + p.displayName + (p.role ? " · " + p.role : ""),
    "Project       " + p.workspace,
    "Availability  " +
      days +
      " · " +
      p.workdayStart +
      ":00–" +
      p.workdayEnd +
      ":00 · " +
      p.timeZone,
    "App choices   " + line(p.integrations),
    "Workflows     " + line(p.workflows),
    "Priorities    " + line(p.priorities),
    "Ignore        " + line(p.ignore),
    "Local ports   " + p.queuePort + " (queue), " + p.mcpPort + " (MCP)",
    p.sweepIntervalMinutes
      ? "Expect existing refreshes every " + p.sweepIntervalMinutes + " min."
      : "Manual refresh only.",
    "These preferences do not connect accounts or start schedules.",
  ].join("\n");
}
export async function wizard(from, save, replace) {
  let rl;
  try {
    let p, sweep;
    if (from) {
      ({ profile: p, sweep } =
        from === "-" ? parseProfile(readFileSync(0, "utf8")) : readBundle(resolve(from)));
    } else {
      if (!process.stdin.isTTY)
        throw new Error("Use setup --from <file> for a noninteractive preview.");
      rl = createInterface({ input: process.stdin, output: process.stdout });
      const ask = async (label, def = "") =>
        (await rl.question(label + (def ? " [" + def + "]" : "") + "  ")).trim() || def;
      const list = (s) =>
        s
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
      const d = defaults();
      console.log(
        "Let's set up your Home. Skip any optional question. Keep credentials out of your answers.\n",
      );
      const displayName = await ask("What should Desk call you?");
      const workspace = await ask(
        "Which T3 project should Desk use? Enter a folder name or full path.",
      );
      const role = await ask("What do you do?");
      const priorities = list(
        await ask("Which projects or outcomes matter most? Separate them with commas."),
      );
      const ignore = list(await ask("What should Desk ignore?"));
      const timeZone = await ask("Time zone", d.timeZone);
      const workdays = list(await ask("Workdays from 0 (Sun) to 6 (Sat)", "1,2,3,4,5")).map(Number);
      const workdayStart = Number(await ask("Start hour, 24-hour clock", "9"));
      const workdayEnd = Number(await ask("End hour, exclusive", "17"));
      const integrations = list(
        await ask("Which connected apps may Desk use? Enter names only, or leave blank."),
      );
      for (const [id, desc] of Object.entries(flows)) console.log("  " + id.padEnd(11) + desc);
      const workflows = list(
        await ask("Select workflows by name, separated by commas. Blank means manual cards only."),
      );
      p = validate({
        displayName,
        workspace,
        role,
        priorities,
        ignore,
        timeZone,
        workdays,
        workdayStart,
        workdayEnd,
        integrations,
        workflows,
      });
    }
    console.log("\n" + preview(p) + "\n\nProfile location: " + profilePath);
    if (sweep) console.log("Sweep files       " + Object.keys(sweep).join(", "));
    if (rl) save = /^y(es)?$/i.test((await rl.question("Save these settings? [y/N] ")).trim());
    if (!save) {
      console.log("Preview only. No changes saved.");
      return;
    }
    // Check both before writing either.
    if (sweep && !replace && sweepConflicts(sweep, profilePath).length)
      throw new Error(
        "Your sweep files already exist. Add --replace to back them up and replace them.",
      );
    const backup = saveProfile(p, { replace });
    const stamp = sweep && saveSweep(sweep, profilePath, { replace });
    if (stamp) console.log("Previous sweep files kept with the ending " + stamp);
    if (backup) console.log("Previous profile saved at " + backup);
    console.log("Profile saved. Run node atelier.mjs plan to see your next steps.");
  } finally {
    rl?.close();
  }
}
