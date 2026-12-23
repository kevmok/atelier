# Atelier

Atelier adds a daily work queue, meeting prep, and a project assistant to T3 Code. It is an **unofficial frontend**. T3 Tools, Inc. does not maintain, sponsor, or endorse it.

## Try it with sample data

Open this checkout in T3 Code and tell your agent

> Set up Atelier for me. Start with the demo. Ask what I want help with before connecting any apps.

The [setup guide for agents](AGENTS.md) gives the agent the questions and commands. To try it yourself, run these commands from the folder you cloned.

```sh
node atelier.mjs doctor
node atelier.mjs demo
```

Use **T3 Code Stable 0.1.17**, Git, Node.js 26.14.0, and [Vite+](https://viteplus.dev/) (`vp`). The first build downloads the pinned T3 source and dependencies. It checks the commit, applies the Atelier changes in `.work/`, type-checks the frontend, and runs its unit tests. The demo needs no Docker, profile, or app connections.

Save your drafts. If you already use a custom frontend, note its folder so you can return to it. In T3 Code, choose **View → Use Custom Frontend…**, select the printed `dist/demo` folder, and choose **Trust and Use** only if you trust the source. This reloads the window. To switch back, choose **View → Restore Bundled Frontend** or select your old folder.

In **Home**, pick a meeting in progress, edit the sample notes, and open **Discuss in T3**. Check the draft before going back to your notes. Try a decision card, then browse **Projects** and **Pulse**. Atelier simulates demo actions. Sample notes can stay on this device. The usual T3 project, chat, and terminal controls are still live.

## Use your own work

Start Docker with Compose on this computer. Open the project you want to use in T3. From the Atelier checkout run

```sh
node atelier.mjs setup
node atelier.mjs plan
node atelier.mjs start
node atelier.mjs status
```

1. During setup, give Desk a name to call you and the folder name of your project. Use its full path if two projects share a name. Choose your hours, priorities, and what to ignore. Leave apps and workflows blank to start with manual tasks.
2. Check the preview before saving. A profile stays in `~/.atelier/profile.json`. Choose a different private folder outside the checkout with `ATELIER_HOME` if needed.
3. Check that status reports the queue and **15 tools**. In T3, add the HTTP MCP server named `atelier-portable` at the address printed by `plan`. The default is `http://127.0.0.1:4511/mcp`. An agent can do this with your approval. Keep any existing server separate.
4. Run `node atelier.mjs build`. Select the printed `dist/personal` folder using the View menu above. A rebuild of an active frontend can also reload T3.
5. Open **Home**. Capture one small task and check it appears. Open **Desk** in your chosen project and ask it to list your open cards. That tests both the frontend and the agent connection.

### Pick one thing to try

| If you want help with | Enable | Try asking |
| --- | --- | --- |
| Planning today | `briefing` | “Which three outcomes matter most, and what can wait?” |
| Finding requests | `triage` | “Show me direct asks I haven't answered. Skip FYIs.” |
| Meeting prep | `meetings` | “Here’s my agenda. What should I ask before we decide?” |
| Waiting on someone | `follow-ups` | “Has anyone replied since I asked? Draft a reminder if needed.” |
| Wrapping up | `review` | “What changed today? What should I carry into tomorrow?” |

Run `node atelier.mjs prompt meetings` or substitute any enabled workflow. Review the text and paste it into Desk. It includes your selected apps, role, priorities, and exclusions. The agent asks before updating Home. [Meeting prep](setup/meeting-brief.md) works with a pasted agenda.

The app list tells the agent which connected tools it may use. Adding a name does not install a connector or grant account access. Use the provider's own sign-in. Other apps work through tools available to your agent. Slack reply matching and the Linear issue action have dedicated UI support. A teammate can choose neither. The prompts guide the agent, so also set tool permissions in T3.

Each prompt runs once, and setup creates no schedules. Leave `sweepIntervalMinutes` at `0` for manual use. A nonzero value tells Home when to flag a late refresh, and sets the times for the automatic sweep.

### Let it run by itself

The [automatic sweep](sweep/README.md) does all of these on a schedule you choose. It also keeps your projects’ next steps current, suggests something to build, drafts the updates you owe every week and can set your Slack status. You decide whether it saves to Home by itself or asks first. It never sends messages. Run `node atelier.mjs sweep` to set it up.

The sidebar and Home give every thread in play one of three marks: **Your turn** (an approval, a question or a failure), **Working** or **Finished**. When an agent ends its turn with a typed question, Atelier reads the last message as it arrives and shows the question. The reading is done by fixed rules in your browser, so it can miss an unusual phrasing; that thread shows as Finished.

The count on **Home** stays visible while you scroll through threads. Select **Home** to see what needs you. In **All cards**, expand an outcome to see the related steps. During the last hour of your workday, Home shows what remains and what’s due tomorrow. If a source check failed, Home shows the gap.

## Update an existing installation

Save your T3 drafts. In a clean checkout, run `git pull --ff-only`. For a demo, run `node atelier.mjs demo`. For a personal installation, run `node atelier.mjs start`, then `node atelier.mjs status` and `node atelier.mjs build`. Keep your existing profile and Docker volume. T3 reloads when the build replaces the frontend you’re using.

## Move to a new computer

Clone this repository on the new computer. To reuse preferences, export them on the old one.

```sh
node atelier.mjs export ~/atelier-settings.json
```

Transfer that **private** file separately. Preview it on the new machine, check the project folder, time zone, and available apps, and save when ready.

```sh
node atelier.mjs setup --from ~/atelier-settings.json
node atelier.mjs setup --from ~/atelier-settings.json --save
```

Continue with `plan`, `start`, `status`, and `build` above. Reconnect your own accounts. The export carries your profile and, if you use the automatic sweep, its private files. T3 history, account sessions, cards, projects, and meeting notes stay on the original machine. Use the [example profile](templates/profile.example.json) for a coworker.

## Keep the setup private

- Share a clean clone or a Git archive. Keep `.work/`, `dist/`, `~/.atelier`, exports, and database backups private. The personal frontend contains your display name, workspace, hours, time zone, and selected apps and workflows.
- The queue and MCP server listen on this machine at ports `4510` and `4511` by default. Local software can access them. Keep them off shared networks. Each person should run their own copy. All profiles using the same Compose project share one local database.
- The [services](services/README.md) keep cards, projects, and the Home brief in a Docker volume. Home keeps personal meeting notes and your day plan in local app storage. Review anything you include in a thread before sharing it with an agent.
- To change settings, run `node atelier.mjs setup --replace`. Check the preview and confirm. Setup backs up the previous profile. Run `start` and `build` again. If ports changed, update the MCP address. An existing Desk thread retains its earlier instructions, so tell it about changed permissions or start a fresh Desk.
- To pause services run `node atelier.mjs stop`. Running services restart with the Docker engine. Enable your Docker app at login if you want that after a restart. Use `status` to check.
- If your desktop version differs, stay on the bundled frontend until you have a matching release. If an interrupted build left `.work/building`, first check that no build is still running. Move the disposable `.work` folder aside to retry a clean build.

## Source

This repository contains the Atelier frontend changes, the local services, and the setup tools. The build uses [T3 Code v0.1.17](https://github.com/pingdotgg/t3code/tree/7d83e0cad934e53da313b1e4e410695d9706669d). See the [MIT license](LICENSE) and [upstream branding policy](https://github.com/pingdotgg/t3code/blob/v0.1.17/TRADEMARK.md). Run `npm test` for onboarding tests, `npm run test:sweep` for the sweep, and see the [service tests](services/README.md#tests) for queue and MCP coverage.
