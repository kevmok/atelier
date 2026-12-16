import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  checkedDirectory,
  installedVersion,
  read,
  revision,
  root,
  run,
  version,
} from "./system.mjs";

const cache = join(root, ".work");
const patch = join(root, "patches", "t3.patch");
const tag = "v" + version;
const upstream = "https://github.com/pingdotgg/t3code.git";
const overlay = "apps/web/src/atelier";
const defaultProfile = join(root, overlay, "profile.ts");
const stampName = "atelier-source";
// An older release may already have patched this Stable tag. Never layer patches.
const patchId = createHash("sha256").update(readFileSync(patch)).digest("hex").slice(0, 16);
export const sourceDir = join(cache, "t3-" + tag + "-" + patchId);

function mkdirPrivate(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  checkedDirectory(dir);
}

function git(dir, ...args) {
  return run("git", args, { cwd: dir, quiet: true });
}

// A disposable checkout keeps T3's version tag and the user's own projects separate.
export function prepare(localSource) {
  mkdirPrivate(cache);
  if (!existsSync(sourceDir)) {
    const temp = join(cache, "source-" + randomUUID());
    try {
      console.log("Preparing T3 Code " + tag);
      const url = localSource ? resolve(localSource) : upstream;
      run("git", [
        "clone",
        "--quiet",
        "--depth=1",
        "--no-local",
        "--single-branch",
        "--branch",
        tag,
        "--",
        url,
        temp,
      ]);
      if (git(temp, "rev-parse", "HEAD") !== revision)
        throw new Error("Unexpected commit for " + tag);
      writeFileSync(join(temp, ".git", stampName), revision);
      renameSync(temp, sourceDir);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  checkedDirectory(sourceDir);
  if (
    read(join(sourceDir, ".git", stampName)) !== revision ||
    git(sourceDir, "rev-parse", "HEAD") !== revision ||
    git(sourceDir, "rev-parse", tag + "^{commit}") !== revision
  )
    throw new Error("Unexpected T3 checkout. Move .work aside and retry.");
  try {
    git(sourceDir, "apply", "--reverse", "--check", patch);
  } catch {
    git(sourceDir, "apply", "--check", patch);
    git(sourceDir, "apply", patch);
  }
  return sourceDir;
}

export function stage() {
  const dest = join(sourceDir, overlay);
  const src = join(root, overlay);
  if (existsSync(dest)) checkedDirectory(dest);
  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true, filter: (p) => basename(p) !== "node_modules" });
  const routeDir = "apps/web/src/routes";
  for (const name of readdirSync(join(root, routeDir))) {
    if (!/^_chat\.(home|pulse|spaces\.(index|\$spaceId))\.tsx$/.test(name))
      throw new Error("Unexpected route " + name);
    cpSync(join(root, routeDir, name), join(sourceDir, routeDir, name));
  }
}

function tool(args, cwd = sourceDir, env = {}) {
  return run("vp", args, { cwd, env });
}

export function install() {
  const signature = createHash("sha256")
    .update(readFileSync(join(sourceDir, "pnpm-lock.yaml")))
    .digest("hex");
  const stamp = join(sourceDir, ".git", "atelier-installed");
  if (
    existsSync(stamp) &&
    read(stamp) === signature &&
    existsSync(join(sourceDir, "node_modules", "@effect", "tsgo"))
  )
    return;
  tool(["i", "--frozen-lockfile"]);
  writeFileSync(stamp, signature);
}

export function check() {
  const web = join(sourceDir, "apps/web");
  // Resolve the Vite plugin first so a clean checkout gets the new route types.
  run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "import {resolveConfig} from 'vite-plus'; await resolveConfig({root:process.cwd()},'build','production')",
    ],
    { cwd: web },
  );
  tool(["exec", "effect-tsgo", "tsrs", "--noEmit", "-p", "apps/web/tsconfig.json"]);
  tool(["test", "run", "--project", "unit", "src/atelier", "src/components/CommandPalette"], web);
}

// Only configuration consumed by the browser belongs in the local build.
export function frontendSettings(p, demo) {
  const {
    displayName,
    workspace,
    timeZone,
    workdayStart,
    workdayEnd,
    workdays,
    integrations,
    workflows,
    queuePort,
    sweepIntervalMinutes,
  } = p;
  return {
    displayName,
    workspace,
    timeZone,
    workdayStart,
    workdayEnd,
    workdays,
    integrations,
    workflows,
    queuePort,
    sweepIntervalMinutes,
    demo,
  };
}

// Only remove files listed by Vite in the previous build. In particular, a
// profile change must not leave the old name or workspace in a stale JS chunk.
function oldAssets(dir) {
  const manifest = join(dir, ".vite", "manifest.json");
  if (!existsSync(manifest)) return [];
  return Object.values(JSON.parse(read(manifest)))
    .map((entry) => entry.file)
    .filter((file) => typeof file === "string" && /^assets\/[^/\\]+\.[a-zA-Z0-9]+$/.test(file));
}
export function publish(stage, destination) {
  if (!existsSync(join(stage, "index.html")) || !existsSync(join(stage, "assets")))
    throw new Error("Incomplete build");
  if (existsSync(destination)) {
    checkedDirectory(destination);
    const marker = join(destination, ".atelier-output");
    if (!existsSync(marker) || read(marker) !== version)
      throw new Error("Refusing to overwrite an unknown folder at " + destination);
    for (const entry of readdirSync(destination, { recursive: true, withFileTypes: true })) {
      if (entry.isSymbolicLink())
        throw new Error("Remove links from the generated frontend before rebuilding.");
    }
  }
  const stale = oldAssets(destination)
    .flatMap((file) => [file, file + ".map"])
    .filter((file) => !existsSync(join(stage, file)));
  // Write the assets before the entry file. T3 watches index.html for a reload.
  mkdirPrivate(destination);
  writeFileSync(join(destination, ".atelier-output"), version);
  for (const file of readdirSync(stage)) {
    if (file !== "index.html")
      cpSync(join(stage, file), join(destination, file), { recursive: true });
  }
  const index = join(destination, "index.html");
  const next = join(destination, "index.next");
  cpSync(join(stage, "index.html"), next);
  renameSync(next, index);
  for (const file of stale) rmSync(join(destination, file), { force: true });
}

export function build(p, demo = false) {
  const found = installedVersion();
  if (found && found !== version)
    throw new Error(
      "This checkout targets Stable " +
        version +
        ". Found " +
        found +
        ". Choose a matching Atelier release.",
    );
  if (process.env.VITE_HTTP_URL || process.env.VITE_WS_URL)
    throw new Error("Unset VITE_HTTP_URL and VITE_WS_URL before a desktop build.");
  mkdirPrivate(cache);
  const lock = join(cache, "building");
  if (existsSync(lock))
    throw new Error(
      "A build is in progress. If it was interrupted, remove .work/building after it stops.",
    );
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  const temp = join(cache, "build-" + randomUUID());
  const target = join(sourceDir, overlay, "profile.ts");
  try {
    prepare();
    stage();
    install();
    check();
    const [contents, fixture] = read(defaultProfile).split("export const profile:");
    if (!fixture) throw new Error("Missing profile declaration in " + defaultProfile);
    try {
      writeFileSync(
        target,
        contents +
          "export const profile: AtelierProfile = " +
          JSON.stringify(frontendSettings(p, demo)) +
          ";\n",
      );
      tool(["build", "--outDir", temp], join(sourceDir, "apps/web"), {
        APP_VERSION: version,
        T3CODE_WEB_SOURCEMAP: "false",
      });
    } finally {
      cpSync(defaultProfile, target);
    }
    const dist = join(root, "dist");
    mkdirPrivate(dist);
    const path = join(dist, demo ? "demo" : "personal");
    publish(temp, path);
    console.log("\nReady. Save your drafts. In T3 Code, open View → Use Custom Frontend…");
    console.log(path);
    console.log("Choose Trust and Use only if you trust this checkout.");
  } finally {
    rmSync(temp, { recursive: true, force: true });
    rmSync(lock, { force: true });
  }
}
