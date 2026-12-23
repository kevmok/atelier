#!/usr/bin/env node
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { doctor, version } from "./setup/system.mjs";
import { demoProfile, profilePath, readProfile, saveProfile, wizard } from "./setup/profile.mjs";
import { plan, prompt } from "./setup/prompts.mjs";
import { services, status } from "./setup/services.mjs";
import { initSweep, readSweep, sweepPlan } from "./setup/sweep.mjs";
import { build } from "./setup/build.mjs";

const help = [
  "Atelier · unofficial frontend for T3 Code Stable " + version,
  "",
  "node atelier.mjs doctor                     Check requirements",
  "node atelier.mjs demo                       Build with example data, no Docker needed",
  "node atelier.mjs setup                      Answer questions and preview settings",
  "node atelier.mjs setup --from <file>        Preview JSON from a file or - for stdin",
  "                  [--save] [--replace]      Save it, backing up an existing profile if replacing",
  "node atelier.mjs plan                       See your local plan and selected workflows",
  "node atelier.mjs prompt <workflow>          Print a one-time prompt for your agent",
  "node atelier.mjs start | status | stop      Manage the local queue and MCP server",
  "node atelier.mjs build                      Test and build your personal frontend",
  "node atelier.mjs sweep                      Set up the automatic sweep, or see its settings",
  "node atelier.mjs export <file>              Copy settings for another computer",
].join("\n");

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "string" },
      save: { type: "boolean" },
      replace: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, arg] = positionals;
  if (!command || command === "help" || values.help) console.log(help);
  else {
    if (positionals.length > (["export", "prompt"].includes(command) ? 2 : 1))
      throw new Error(help);
    if (command !== "setup" && Object.keys(values).length) throw new Error(help);
    switch (command) {
      case "doctor":
        doctor();
        break;
      case "setup":
        await wizard(values.from, values.save, values.replace);
        break;
      case "demo":
        build(demoProfile(), true);
        break;
      case "plan":
        console.log(plan(readProfile()));
        break;
      case "prompt":
        console.log(prompt(readProfile(), arg));
        break;
      case "start":
      case "stop":
        await services(readProfile(), command === "start");
        break;
      case "status":
        await status(readProfile());
        break;
      case "build":
        build(readProfile());
        break;
      case "sweep": {
        const p = readProfile();
        const added = initSweep(profilePath);
        if (added.length) console.log("Added " + added.join(", ") + "\n");
        console.log(sweepPlan(p, profilePath));
        break;
      }
      case "export":
        if (!arg) throw new Error("Choose a private file outside this checkout.");
        saveProfile(readProfile(), { path: resolve(arg), sweep: readSweep(profilePath) });
        console.log(
          "Saved a private copy of your profile and sweep files. Queue history, notes and connections stay on this computer.",
        );
        break;
      default:
        throw new Error(help);
    }
  }
} catch (error) {
  console.error("Atelier: " + error.message);
  process.exitCode = 1;
}
