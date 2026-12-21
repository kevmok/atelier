import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, lstatSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const version = "0.1.17";
export const revision = "7d83e0cad934e53da313b1e4e410695d9706669d";
export const read = (path) => readFileSync(path, "utf8");

export function checkedDirectory(path) {
  if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) {
    throw new Error("Expected a directory, not a link or file at " + path);
  }
  return realpathSync(path);
}

export function run(file, args, { cwd = root, env = {}, quiet = false } = {}) {
  const result = spawnSync(file, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
    windowsHide: true,
  });
  if (result.error?.code === "ENOENT")
    throw new Error("Missing " + file + ". Run node atelier.mjs doctor.");
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error((result.stderr || "").trim() || file + " " + args[0] + " failed.");
  return result.stdout?.trim() ?? "";
}

export function installedVersion() {
  if (process.platform !== "darwin") return undefined;
  const versions = new Set();
  for (const bundle of ["T3 Code (Beta)", "T3 Code"]) {
    const file = "/Applications/" + bundle + ".app/Contents/Info.plist";
    if (!existsSync(file)) continue;
    const readKey = (key) =>
      run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", file], { quiet: true });
    if (readKey("CFBundleIdentifier") === "com.t3tools.t3code")
      versions.add(readKey("CFBundleShortVersionString"));
  }
  return [...versions].join(", ") || undefined;
}

export function doctor() {
  const found = installedVersion();
  console.log("Atelier targets T3 Code Stable " + version);
  console.log("Desktop    " + (found || "Check Settings → About in T3 Code"));
  console.log("Node       " + process.version + " (the pinned build uses 26.14.0)");
  for (const [label, file, args, optional] of [
    ["Git", "git", ["--version"], false],
    ["Vite+", "vp", ["--version"], false],
    ["Docker", "docker", ["compose", "version"], true],
  ]) {
    try {
      console.log(label.padEnd(11) + run(file, args, { quiet: true }).split("\n")[0]);
    } catch {
      console.log(
        label.padEnd(11) + (optional ? "Unavailable. Demo still works." : "Required for a build."),
      );
    }
  }
  if (found && found !== version) {
    console.log("Use a matching release before loading this frontend.");
  }
}
