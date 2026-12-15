import { connect } from "node:net";
import { resolve, join } from "node:path";
import { root, run } from "./system.mjs";

export const endpoints = (p) => ({
  queue: "http://127.0.0.1:" + p.queuePort,
  mcp: "http://127.0.0.1:" + p.mcpPort + "/mcp",
});
export function environment(p) {
  return {
    ATELIER_QUEUE_PORT: String(p.queuePort),
    ATELIER_MCP_PORT: String(p.mcpPort),
    ATELIER_TIME_ZONE: p.timeZone,
  };
}
export function validateHealth(q, m) {
  if (q?.ok !== true || q.service !== "queue") throw new Error("Unexpected queue response.");
  if (
    m?.ok !== true ||
    m.service !== "mcp" ||
    m.queue !== "ok" ||
    !Number.isSafeInteger(m.tools) ||
    m.tools < 10
  )
    throw new Error("MCP is unavailable or cannot reach its queue.");
  return m.tools;
}
export async function status(p) {
  const urls = endpoints(p);
  const check = async (origin) => {
    const url = new URL("/health", origin);
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } catch (error) {
      throw new Error("Could not verify " + url + ". " + error.message);
    }
  };
  const [queue, mcp] = await Promise.all([check(urls.queue), check(urls.mcp)]);
  const count = validateHealth(queue, mcp);
  console.log("Queue ready at " + urls.queue);
  console.log("MCP ready at " + urls.mcp + " with " + count + " tools.");
}

function inUse(port) {
  return new Promise((resolve, reject) => {
    const client = connect({ host: "127.0.0.1", port });
    client.once("connect", () => {
      client.destroy();
      resolve(true);
    });
    client.once("error", (e) => (e.code === "ECONNREFUSED" ? resolve(false) : reject(e)));
    client.setTimeout(1500, () => client.destroy(new Error("Port check timed out.")));
  });
}
export async function services(p, start) {
  const env = environment(p);
  const local =
    process.env.DOCKER_HOST ||
    run("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], {
      quiet: true,
    });
  if (!/^(unix|npipe):\/\//.test(local))
    throw new Error("Select a local Docker context for Atelier.");
  const folder = join(root, "services");
  const compose = (args, quiet = true) =>
    run(
      "docker",
      ["compose", "-p", "atelier-portable", "-f", join(folder, "docker-compose.yml"), ...args],
      { env, quiet },
    );
  const ids = compose(["ps", "--all", "--quiet"]).split(/\s+/).filter(Boolean);
  for (const id of ids) {
    const owner = run(
      "docker",
      [
        "inspect",
        "--format",
        '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}',
        id,
      ],
      { quiet: true },
    );
    if (!owner || resolve(owner) !== resolve(folder))
      throw new Error(
        "Another portable checkout owns this Compose project. Use the original folder or bring down its Compose project while keeping its volume.",
      );
  }
  if (!start) {
    compose(["stop"], false);
    return;
  }
  for (const [service, port, internal] of [
    ["queue", p.queuePort, 4410],
    ["mcp", p.mcpPort, 4411],
  ]) {
    if (!(await inUse(port))) continue;
    let mapped = "";
    if (ids.length) {
      try {
        mapped = compose(["port", service, String(internal)]);
      } catch {}
    }
    if (mapped !== "127.0.0.1:" + port)
      throw new Error(
        "Port " + port + " is in use. Set another port in your profile, then rebuild.",
      );
  }
  compose(["up", "--detach", "--build", "--wait", "--wait-timeout", "90"], false);
  await status(p);
}
