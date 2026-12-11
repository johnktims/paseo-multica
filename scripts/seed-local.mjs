#!/usr/bin/env node
// Seeds a dev daemon (scripts/dev-daemon.sh seed-local) with invented Paseo projects, workspaces and
// agents for the "Local (Paseo)" connection: tickets in every derived state, with metadata, labels
// and agent conversations from the harness's fake agent provider (scripts/fake-agent). And three chats
// (issue #106) as the plugin makes them: background agents marked "multica.chat" in the plugin's
// scratch folder, one read, one with an unread reply, one still replying. Idempotent: a workspace
// whose title is already there, or a chat whose first message is, is left alone.
//
//   node scripts/seed-local.mjs <home> <port>
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPaseoClient } from "@getpaseo/client";

const [home, port] = process.argv.slice(2);
if (!home || !port) {
  console.error("usage: seed-local.mjs <home> <port>");
  process.exit(2);
}

const META = "multica.ticket";
const CHAT_META = "multica.chat";

// Oldest first, so the list (newest first) shows the replying one on top. `read`: the chat carries a
// read mark past its reply (the plugin's own store has none for it yet); `holds`: still replying.
const CHATS = [
  { prompt: "How do I run the checkout tests locally?", read: true },
  { prompt: "Draft release notes for the retry change." },
  { prompt: "Compare the two plans for the router upgrade.", holds: true },
];
const agent = "fake-agent/echo-1";

// What the fake agent does with each prompt (its tool call, its answer, holding the turn or failing
// it) is scripted in scripts/fake-agent/script.json, matched by the prompt's text.
const PROJECTS = [
  {
    dir: "lumen-web",
    files: { "README.md": "# lumen-web\n\nThe storefront.\n" },
    tickets: [
      {
        title: "Retry timeouts on checkout",
        branch: "retry-timeouts",
        labels: ["bug"],
        meta: { priority: "high", description: "Checkout gives up after 5 s when the payment service is slow. Retry twice with backoff before showing the error." },
        turns: [
          "Make checkout retry slow payment calls twice with backoff before it shows an error.",
          "Can you also cover a 429 from the payment service?",
        ],
      },
      {
        title: "Dark mode for settings",
        branch: "dark-mode-settings",
        labels: ["feature", "design"],
        meta: { priority: "medium", description: "The settings pages ignore the dark theme." },
        turns: ["Make the settings pages follow the dark theme."],
        holds: true,
      },
      {
        title: "Flaky payment tests",
        branch: "flaky-payment-tests",
        labels: ["bug"],
        meta: { priority: "low" },
        turns: ["Find out why the payment tests fail one run in ten."],
      },
      { title: "Upgrade the router", branch: "upgrade-router", labels: ["tech debt"], meta: { priority: "medium", description: "Move to the router's next major version." }, turns: [] },
      {
        title: "Search suggestions",
        branch: "search-suggestions",
        labels: ["feature"],
        meta: { priority: "medium", description: "Suggest popular searches while the user types." },
        turns: ["Suggest searches as the user types, from the most common ones."],
      },
      {
        title: "Copy for the empty cart",
        branch: "empty-cart-copy",
        labels: ["design"],
        meta: { priority: "none", status: "done" },
        turns: ["Write friendlier copy for the empty cart."],
      },
    ],
  },
  {
    dir: "status-api",
    files: { "README.md": "# status-api\n\nThe public status endpoint.\n" },
    tickets: [
      {
        title: "Rate limit the status endpoint",
        branch: "rate-limit-status",
        labels: ["performance"],
        meta: { priority: "urgent", description: "One client polls every 100 ms. Limit each IP to 10 requests a second." },
        turns: ["Add a per-IP rate limit of 10 requests a second to /status."],
        holds: true,
      },
      {
        title: "Rotate the API keys",
        branch: "rotate-api-keys",
        labels: ["security"],
        meta: { priority: "high", description: "The staging keys are a year old." },
        turns: ["Rotate the staging API keys with the rotate-keys script."],
        // It asks permission to run the script, and waits for the answer.
        holds: true,
      },
      { title: "Export incident history", branch: "incident-export", labels: ["feature"], meta: { priority: "low", status: "backlog", description: "A CSV of past incidents for the quarterly report." }, turns: [] },
      {
        title: "Cache headers for status",
        branch: "cache-headers",
        labels: ["performance"],
        meta: { priority: "medium" },
        turns: ["Send Cache-Control on /status so the CDN keeps it for 10 s."],
      },
    ],
  },
];

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Dev", "-c", "user.email=dev@example.invalid", ...args], { cwd, stdio: "ignore" });

function ensureRepo(dir, files) {
  if (existsSync(join(dir, ".git"))) return;
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "Initial commit");
}

const client = createPaseoClient({ url: `ws://127.0.0.1:${port}/ws` });
await client.connect();
try {
  // The fake agent provider must be up before an agent can start.
  for (let i = 0; i < 60; i++) {
    const { providers } = await client.providers.listAvailable();
    if (providers.some((provider) => provider.provider === "fake-agent" && provider.available)) break;
    if (i === 59) throw new Error("the fake agent provider isn't available; is scripts/fake-agent installed in this home?");
    await new Promise((done) => setTimeout(done, 500));
  }
  const existing = new Set((await client.workspaces.list()).entries.map((workspace) => workspace.title ?? workspace.name));
  let made = 0;
  for (const project of PROJECTS) {
    const dir = join(home, "local", project.dir);
    ensureRepo(dir, project.files);
    for (const ticket of project.tickets) {
      if (existing.has(ticket.title)) continue;
      const workspace = await client.workspaces.create({
        source: { kind: "worktree", cwd: dir, action: "branch-off", branchName: ticket.branch, baseBranch: "main", worktreeSlug: ticket.branch },
        title: ticket.title,
        metadata: { [META]: ticket.meta },
      });
      for (const label of ticket.labels) await workspace.setLabel(label, { assigned: true });
      if (ticket.turns.length > 0) {
        const [first, ...rest] = ticket.turns;
        const handle = await workspace.agents.create({ config: { provider: agent }, title: ticket.title, prompt: first });
        if (!ticket.holds) await handle.waitForFinish(15_000);
        for (const text of rest) await handle.run(text, { timeoutMs: 15_000 });
      }
      made++;
    }
  }
  console.log(made ? `seeded ${made} local tickets` : "local tickets already seeded");

  // Chats: in the plugin's scratch folder, as the plugin starts them (paseo-chat.ts).
  const folder = join(home, "plugin-data", "multica", "chats");
  mkdirSync(folder, { recursive: true });
  const { entries: everyAgent } = await client.agents.list({ includeBackground: true, page: { limit: 200 } });
  const seeded = new Set(everyAgent.map((entry) => entry.agent.metadata?.[CHAT_META]?.seed).filter(Boolean));
  let chats = 0;
  for (const chat of CHATS) {
    if (seeded.has(chat.prompt)) continue;
    const meta = { createdAt: new Date().toISOString(), seed: chat.prompt };
    const handle = await client.agents.create({ config: { provider: agent }, cwd: folder, background: true, title: "Chat", prompt: chat.prompt, metadata: { [CHAT_META]: meta } });
    if (!chat.holds) await handle.waitForFinish(15_000);
    if (chat.read) await handle.setMetadata({ [CHAT_META]: { ...meta, readThrough: new Date(Date.now() + 1000).toISOString() } });
    chats++;
  }
  console.log(chats ? `seeded ${chats} local chats` : "local chats already seeded");
} finally {
  await client.close();
}
