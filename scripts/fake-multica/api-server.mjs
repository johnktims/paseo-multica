// The few Multica HTTP routes the plugin calls directly, served from the fake state file.
// Usage: node api-server.mjs --config <path> [--port <n>]
// Listens on 127.0.0.1, then writes a throwaway multica config ({ server_url, token,
// workspace_id }) to --config so the plugin (via PASEO_MULTICA_CONFIG) talks to this server.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PROFILES } from "./fixtures.mjs";
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { createIssue, load, mutate, notify, selectWorkspace } from "./store.mjs";

const { values } = parseArgs({ options: { config: { type: "string" }, port: { type: "string", default: "0" } } });
if (!values.config) {
  console.error("usage: api-server.mjs --config <path> [--port <n>]");
  process.exit(2);
}
const token = `fake-${randomBytes(8).toString("hex")}`;

function send(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(body === undefined ? "" : JSON.stringify(body));
}

async function readBody(request) {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text ? JSON.parse(text) : {};
}

async function route(request) {
  const url = new URL(request.url ?? "/", "http://localhost");
  const method = request.method;
  // The body is read first, so nothing awaits between choosing the workspace and using it.
  const body = method === "POST" ? await readBody(request) : null;
  // Every route reads the workspace the request names, like the real server.
  selectWorkspace({ workspaceId: request.headers["x-workspace-id"] || null });
  if (method === "GET" && url.pathname === "/api/project-folders") {
    const state = load();
    return [200, { folders: state.folders, filed: state.filed }];
  }
  if (method === "GET" && url.pathname === "/api/inbox") {
    // The real route returns active inbox items with a severity of action_required, attention or info.
    const now = new Date().toISOString();
    return [200, load().notifications.filter((item) => !item.archived && !(item.snoozed_until && item.snoozed_until > now))];
  }
  if (method === "GET" && url.pathname === "/api/agent-task-snapshot") {
    // Like the real route: every queued, dispatched, running or waiting task in the workspace, plus
    // each agent's latest finished task. FAKE_MULTICA_NO_TASK_SNAPSHOT=1 makes it fail, to try the
    // plugin's per-agent fallback.
    if (process.env.FAKE_MULTICA_NO_TASK_SNAPSHOT === "1") return [404, { error: "not found" }];
    const active = new Set(["queued", "dispatched", "running", "waiting_local_directory"]);
    const newestFirst = [...load().runs].sort((x, y) => y.created_at.localeCompare(x.created_at));
    const latestFinished = new Map();
    for (const task of newestFirst) if (!active.has(task.status) && !latestFinished.has(task.agent_id)) latestFinished.set(task.agent_id, task);
    return [200, newestFirst.filter((task) => active.has(task.status) || latestFinished.get(task.agent_id) === task)];
  }
  if (method === "GET" && url.pathname === "/api/pins") return [200, load().pins];
  if (method === "POST" && url.pathname === "/api/pins") {
    const { item_type: itemType, item_id: itemId } = body;
    return [201, mutate((state) => {
      if (!state.pins.some((pin) => pin.item_type === itemType && pin.item_id === itemId)) {
        state.pins.push({ item_type: itemType, item_id: itemId, position: state.pins.length });
      }
      return state.pins.at(-1);
    })];
  }
  const unpin = url.pathname.match(/^\/api\/pins\/([^/]+)\/([^/]+)$/);
  if (method === "DELETE" && unpin) {
    const [, itemType, itemId] = unpin.map(decodeURIComponent);
    mutate((state) => {
      state.pins = state.pins.filter((pin) => !(pin.item_type === itemType && pin.item_id === itemId));
    });
    return [204, undefined];
  }
  if (method === "POST" && url.pathname === "/api/issues/quick-create") {
    const { agent_id: agentId, prompt, project_id: projectId } = body;
    return [202, mutate((state) => {
      const agent = state.agents.find((item) => item.id === agentId);
      if (!agent) return { error: "unknown agent" };
      const issue = createIssue(state, {
        title: prompt.length > 80 ? `${prompt.slice(0, 77)}...` : prompt,
        description: `Written by ${agent.name} from: "${prompt}"`,
        projectId: projectId ?? null,
        creatorId: agent.id,
        creatorType: "agent",
      });
      notify(state, issue.id, "agent", agent.name, `Created ${issue.identifier} from your Quick Create request`, "issue_created");
      return { ok: true };
    })];
  }
  return [404, { error: `fake multica API has no ${method} ${url.pathname}` }];
}

const server = createServer(async (request, response) => {
  if (process.env.FAKE_MULTICA_LOG) appendFileSync(process.env.FAKE_MULTICA_LOG, `${new Date().toISOString()} api ${request.method} ${request.url}\n`);
  if (request.headers.authorization !== `Bearer ${token}`) return send(response, 401, { error: "bad token" });
  try {
    const [status, body] = await route(request);
    send(response, status, body);
  } catch (error) {
    send(response, 500, { error: error.message });
  }
});

server.listen(Number(values.port), "127.0.0.1", () => {
  const { port } = server.address();
  const state = load();
  writeFileSync(values.config, JSON.stringify({ server_url: `http://127.0.0.1:${port}`, token, workspace_id: state.workspace_id }, null, 2));
  // Each profile has its own config beside it, laid out like ~/.multica/profiles/<name>/config.json.
  for (const [profile, workspaceId] of Object.entries(PROFILES)) {
    const path = join(dirname(values.config), "profiles", profile, "config.json");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ server_url: `http://127.0.0.1:${port}`, token, workspace_id: workspaceId }, null, 2));
  }
  console.log(`fake multica API on http://127.0.0.1:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
