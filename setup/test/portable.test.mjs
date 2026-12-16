import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  statSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { validate, readProfile, saveProfile, demoProfile } from "../profile.mjs";
import { frontendSettings, publish } from "../build.mjs";
import { plan, prompt } from "../prompts.mjs";
import { environment, endpoints, validateHealth } from "../services.mjs";
import { root } from "../system.mjs";

function temp(t) {
  const home = mkdtempSync(join(tmpdir(), "atelier example "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}
const bare = { displayName: "Riley", workspace: "My workspace" };
function run(home, ...args) {
  return spawnSync(process.execPath, [join(root, "atelier.mjs"), ...args], {
    encoding: "utf8",
    cwd: home,
    env: { ...process.env, ATELIER_HOME: join(home, "profile") },
    timeout: 10000,
  });
}

test("a blank profile uses no external apps, schedules or preselected workflows", () => {
  const p = validate(bare);
  assert.deepEqual(p.integrations, []);
  assert.deepEqual(p.workflows, []);
  assert.equal(p.sweepIntervalMinutes, 0);
  assert.match(plan(p), /Manual refresh only/);
  assert.throws(() => prompt(p, "triage"), /enabled workflow/);
  assert.throws(() => validate({ ...bare, workflows: ["constructor"] }), /Choose workflows/);
});

test("preview, confirm, backup and move work without accounts or Docker", (t) => {
  const dir = temp(t),
    profile = join(dir, "profile", "profile.json"),
    example = join(root, "templates", "profile.example.json");
  const preview = run(dir, "setup", "--from", example);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Preview only/);
  assert.equal(existsSync(profile), false);
  const apply = run(dir, "setup", "--from", example, "--save");
  assert.equal(apply.status, 0, apply.stderr);
  assert.deepEqual(readProfile(profile), readProfile(example));
  if (process.platform !== "win32") assert.equal(statSync(profile).mode & 0o077, 0);
  assert.equal(run(dir, "setup", "--from", example, "--save").status, 1);
  const dest = join(dir, "portable profile.json");
  assert.equal(run(dir, "export", dest).status, 0);
  assert.equal(run(dir, "export", dest).status, 1);
  const backup = saveProfile(bare, { path: profile, replace: true });
  assert.deepEqual(readProfile(backup), readProfile(dest));
  const moved = temp(t);
  assert.equal(run(moved, "setup", "--from", dest, "--save").status, 0);
  assert.deepEqual(readProfile(join(moved, "profile", "profile.json")), readProfile(example));
  assert.equal(readProfile(profile).displayName, "Riley");
  assert.equal(run(dir, "prompt", "meetings").status, 1);
  assert.equal(run(moved, "prompt", "review").status, 0);
});

test("invalid data is rejected before any write, without exposing credentials", (t) => {
  const dir = temp(t),
    path = join(dir, "private", "profile.json");
  for (const bad of [
    { token: "do-not-echo" },
    { workspace: " " },
    { displayName: "unsafe\nname" },
    { timeZone: "Mars/Europa" },
    { workdays: [] },
    { workdays: [7] },
    { workdayEnd: 6 },
    { integrations: ["https://bad.test"] },
    { queuePort: 4511 },
    { mcpPort: 1 },
    { integrations: ["token=do-not-echo"] },
    { sweepIntervalMinutes: -1 },
    { workflows: ["unknown"] },
  ]) {
    assert.throws(
      () => saveProfile({ ...bare, ...bad }, { path }),
      (err) => !err.message.includes("do-not-echo"),
    );
    assert.equal(existsSync(path), false);
  }
  assert.throws(
    () => saveProfile(bare, { path: join(root, "accidental.profile.json") }),
    /outside/,
  );
  if (process.platform !== "win32") {
    symlinkSync(root, join(dir, "project"));
    assert.throws(
      () => saveProfile(bare, { path: join(dir, "project", "profile.json") }),
      /link|outside/,
    );
  }
});

test("each workflow gets the approved app list and keeps private priorities out of UI settings", () => {
  const p = validate({
    ...bare,
    workspace: "D:\\work\\project",
    integrations: ["Teams", "teams", "Google Calendar"],
    priorities: ["private review"],
    ignore: ["network events"],
    timeZone: "Asia/Kathmandu",
    workdays: [0, 1, 2],
    workflows: ["meetings", "follow-ups"],
  });
  assert.deepEqual(p.integrations, ["teams", "google calendar"]);
  const text = prompt(p, "meetings");
  assert.match(text, /private review/);
  assert.match(text, /teams/);
  assert.doesNotMatch(text, /Linear|Slack/);
  assert.match(text, /Wait for approval/);
  assert.match(text, /get_home_brief/);
  assert.match(text, /update_home_brief/);
  assert.doesNotMatch(prompt(p, "follow-ups"), /Slack|update_home_brief/);
  assert.match(prompt({ ...p, integrations: ["slack"] }, "follow-ups"), /Slack replies/);
  assert.match(prompt({ ...p, workflows: ["triage"] }, "triage"), /list_recent_dismissals/);
  const triage = prompt({ ...p, workflows: ["triage"] }, "triage");
  assert.match(triage, /signals as a list/);
  assert.match(triage, /unavailable/);
  assert.match(triage, /Wait for approval/);
  assert.match(prompt({ ...p, integrations: [] }, "follow-ups"), /Use no external apps/);
  const browser = frontendSettings(p, false);
  assert.equal(browser.timeZone, "Asia/Kathmandu");
  assert.equal(browser.demo, false);
  assert.equal("priorities" in browser, false);
  assert.equal("ignore" in browser, false);
  assert.equal(frontendSettings(demoProfile(), true).demo, true);
  assert.doesNotMatch(JSON.stringify(demoProfile()), /Riley|private review/);
});

test("the browser and both services agree on custom ports and zone", () => {
  const p = validate({ ...bare, queuePort: 5510, mcpPort: 5511, timeZone: "Asia/Tokyo" });
  assert.deepEqual(environment(p), {
    ATELIER_QUEUE_PORT: "5510",
    ATELIER_MCP_PORT: "5511",
    ATELIER_TIME_ZONE: "Asia/Tokyo",
  });
  assert.equal(endpoints(p).queue, "http://127.0.0.1:" + frontendSettings(p, false).queuePort);
  assert.equal(endpoints(p).mcp, "http://127.0.0.1:5511/mcp");
  assert.match(plan(p), /5511\/mcp/);
  const queue = { ok: true, service: "queue" },
    mcp = { ok: true, service: "mcp", tools: 10, queue: "ok" };
  assert.equal(validateHealth(queue, mcp), 10);
  assert.throws(() => validateHealth(queue, { ...mcp, tools: 8 }), /MCP/);
  assert.throws(() => validateHealth(queue, { ...mcp, queue: "unreachable" }), /MCP/);
  assert.throws(() => validateHealth({ ok: true }, mcp), /queue/);
});

test("an incomplete build never replaces the trusted index or a foreign folder", (t) => {
  const dir = temp(t),
    build = join(dir, "new"),
    dist = join(dir, "target");
  mkdirSync(build);
  mkdirSync(dist);
  const index = join(dist, "index.html");
  writeFileSync(index, "untouched");
  assert.throws(() => publish(build, dist), /Incomplete/);
  mkdirSync(join(build, "assets"));
  writeFileSync(join(build, "index.html"), "complete");
  assert.throws(() => publish(build, dist), /overwrite/);
  assert.equal(readFileSync(index, "utf8"), "untouched");
  const demo = join(dir, "demo");
  publish(build, demo);
  assert.equal(readFileSync(join(demo, "index.html"), "utf8"), "complete");
});

test("an agent can preview and apply stdin without exposing invalid JSON", (t) => {
  const home = temp(t),
    path = join(home, "profile.json");
  const from = (input, ...flags) =>
    spawnSync(process.execPath, [join(root, "atelier.mjs"), "setup", "--from", "-", ...flags], {
      encoding: "utf8",
      input,
      env: { ...process.env, ATELIER_HOME: home },
      timeout: 5000,
    });
  const invalid = from("bad-secret-never-echo{", "--save");
  assert.equal(invalid.status, 1);
  assert.doesNotMatch(invalid.stderr + invalid.stdout, /bad-secret-never-echo/);
  const input = JSON.stringify({ ...bare, integrations: [], workflows: ["meetings"] });
  assert.equal(from(input).status, 0);
  assert.equal(existsSync(path), false);
  const result = from(input, "--save");
  assert.equal(result.status, 0, result.stderr);
  const p = readProfile(path);
  assert.deepEqual(p.integrations, []);
  assert.match(prompt(p, "meetings"), /A supplied agenda works/);
});

test("a rebuild removes managed profile chunks and keeps unrelated files", (t) => {
  const home = temp(t),
    dist = join(home, "dist");
  function build(name) {
    const path = join(home, name);
    mkdirSync(join(path, "assets"), { recursive: true });
    mkdirSync(join(path, ".vite"));
    writeFileSync(join(path, "index.html"), name);
    writeFileSync(
      join(path, ".vite", "manifest.json"),
      JSON.stringify({
        entry: { file: "assets/" + name + ".js" },
        outside: { file: "assets/../../outside.js" },
      }),
    );
    writeFileSync(join(path, "assets", name + ".js"), name);
    writeFileSync(join(path, "assets", name + ".js.map"), name);
    return path;
  }
  publish(build("old"), dist);
  writeFileSync(join(home, "outside.js"), "unmanaged");
  writeFileSync(join(dist, "assets", "other.js"), "unmanaged");
  publish(build("new"), dist);
  assert.equal(existsSync(join(dist, "assets", "old.js")), false);
  assert.equal(existsSync(join(dist, "assets", "old.js.map")), false);
  assert.equal(readFileSync(join(dist, "assets", "new.js"), "utf8"), "new");
  assert.equal(readFileSync(join(dist, "index.html"), "utf8"), "new");
  assert.equal(readFileSync(join(dist, "assets", "other.js"), "utf8"), "unmanaged");
  assert.equal(readFileSync(join(home, "outside.js"), "utf8"), "unmanaged");
  if (process.platform !== "win32") {
    symlinkSync(home, join(dist, "back"));
    assert.throws(() => publish(build("more"), dist), /links/);
    assert.equal(readFileSync(join(dist, "index.html"), "utf8"), "new");
  }
});
