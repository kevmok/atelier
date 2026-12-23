import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSweep, runTimes, sweepFiles } from "../sweep.mjs";
import { readProfile } from "../profile.mjs";
import { root } from "../system.mjs";

function temp(t) {
  const home = mkdtempSync(join(tmpdir(), "atelier sweep "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}
function run(home, ...args) {
  return spawnSync(process.execPath, [join(root, "atelier.mjs"), ...args], {
    encoding: "utf8",
    env: { ...process.env, ATELIER_HOME: join(home, "atelier") },
    timeout: 10000,
  });
}
const example = join(root, "templates", "profile.example.json");

test("sweep setup adds private files once and starts by asking", (t) => {
  const home = temp(t);
  const dir = join(home, "atelier", "sweep");
  assert.equal(run(home, "sweep").status, 1, "needs a profile first");
  assert.equal(run(home, "setup", "--from", example, "--save").status, 0);
  assert.equal(existsSync(dir), false, "setup alone never turns the sweep on");
  const first = run(home, "sweep");
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /You see each result first/);
  assert.match(first.stdout, /Read only/);
  assert.match(first.stdout, /When you ask/);
  assert.match(first.stdout, /Turn on these workflows.*triage/);
  assert.deepEqual(readdirSync(dir).sort(), [...sweepFiles].sort());
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "rules.md")).mode & 0o077, 0);
  writeFileSync(join(dir, "rules.md"), "mine");
  assert.equal(run(home, "sweep").status, 0);
  assert.equal(readFileSync(join(dir, "rules.md"), "utf8"), "mine");
});

test("one export carries the sweep to a new computer, without its logs", (t) => {
  const old = temp(t),
    fresh = temp(t),
    file = join(temp(t), "move.json");
  run(old, "setup", "--from", example, "--save");
  run(old, "sweep");
  const dir = join(old, "atelier", "sweep");
  writeFileSync(join(dir, "recurring.md"), "| `seed-weekly` |");
  writeFileSync(join(dir, "judge.md"), "message text");
  assert.equal(run(old, "export", file).status, 0);
  assert.doesNotMatch(readFileSync(file, "utf8"), /message text/);
  const seen = run(fresh, "setup", "--from", file);
  assert.match(seen.stdout, /Sweep files .*recurring\.md/);
  assert.equal(existsSync(join(fresh, "atelier")), false, "a preview writes nothing");
  const saved = run(fresh, "setup", "--from", file, "--save");
  assert.equal(saved.status, 0, saved.stderr);
  const moved = join(fresh, "atelier", "sweep");
  assert.equal(readFileSync(join(moved, "recurring.md"), "utf8"), "| `seed-weekly` |");
  assert.deepEqual(readProfile(join(fresh, "atelier", "profile.json")), readProfile(example));

  writeFileSync(join(moved, "recurring.md"), "newer");
  assert.equal(run(fresh, "setup", "--from", file, "--save").status, 1);
  assert.equal(readFileSync(join(moved, "recurring.md"), "utf8"), "newer");
  assert.equal(run(fresh, "setup", "--from", file, "--save", "--replace").status, 0);
  const backup = readdirSync(moved).filter((name) => name.startsWith("recurring.md."));
  assert.equal(readFileSync(join(moved, backup[0]), "utf8"), "newer");
});

test("an export never carries credentials or unknown files", () => {
  assert.throws(() => checkSweep({ "../profile.json": "x" }), /Unknown sweep file/);
  assert.throws(() => checkSweep({ "settings.json": "{" }), /Invalid JSON/);
  assert.throws(
    () => checkSweep({ "rules.md": "use xoxb-123456789" }),
    (error) => /credentials/.test(error.message) && !error.message.includes("xoxb"),
  );
  assert.ok(checkSweep({ "rules.md": "Ask Kit about the token: it moved." }));
});

test("run times follow the profile", () => {
  const p = { workdayStart: 9, workdayEnd: 10, sweepIntervalMinutes: 15 };
  assert.deepEqual(runTimes(p), ["09:00", "09:15", "09:30", "09:45", "10:00"]);
  assert.deepEqual(runTimes({ ...p, sweepIntervalMinutes: 0 }), []);
  assert.equal(
    runTimes({ workdayStart: 0, workdayEnd: 24, sweepIntervalMinutes: 60 }).at(-1),
    "23:00",
  );
});
