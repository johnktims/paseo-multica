// Invented GitHub data for the fake gh. Every repo, person, file and comment here is made up.
//
// lumen-demo/checkout-web#101  open, needs review: 5 files, threads (open, resolved, outdated, on a
//                              deleted line, with a suggestion), one approval of two required,
//                              mixed checks, behind its base branch. Linked to LUM-1.
// lumen-demo/checkout-web#102  draft with a 3,000-line generated file. Linked to LUM-3.
// lumen-demo/status-page#7     approved and mergeable, checks green. Linked to LUM-9.
// lumen-demo/mobile-app#31     conflicts with its base. In LUM-13's description.

export const VIEWER = "casey-dev";

const USERS = [
  { login: "casey-dev", name: "Casey Dev" },
  { login: "riley-qa", name: "Riley Q." },
  { login: "morgan-ops", name: "Morgan Ops" },
  { login: "lumen-builder", name: "Lumen Builder (agent)" },
  { login: "lumen-reviewer", name: "Lumen Reviewer (agent)" },
];

const LABELS = [
  { name: "bug", color: "d73a4a" },
  { name: "enhancement", color: "a2eeef" },
  { name: "needs-tests", color: "fbca04" },
  { name: "payments", color: "5319e7" },
  { name: "ui", color: "0e8a16" },
];

const REPOS = {
  "lumen-demo/checkout-web": { permission: "ADMIN", protected: true, methods: { merge: false, squash: true, rebase: true }, defaultMethod: "SQUASH", deleteBranchOnMerge: false, autoMergeAllowed: true, requiredApprovals: 2 },
  "lumen-demo/status-page": { permission: "WRITE", protected: true, methods: { merge: true, squash: true, rebase: true }, defaultMethod: "MERGE", deleteBranchOnMerge: true, autoMergeAllowed: true, requiredApprovals: 1 },
  "lumen-demo/mobile-app": { permission: "ADMIN", protected: true, methods: { merge: true, squash: true, rebase: false }, defaultMethod: "SQUASH", deleteBranchOnMerge: false, autoMergeAllowed: false, requiredApprovals: 1 },
};

const lines = (...rows) => rows.join("\n") + "\n";

const RETRY_BASE = lines(
  'import { chargeCard, type ChargeRequest, type ChargeResult } from "./client";',
  "",
  "export async function chargeWithRetry(request: ChargeRequest): Promise<ChargeResult> {",
  "  const result = await chargeCard(request);",
  "  if (result.ok) return result;",
  "  // TODO: retry once the gateway tells us why it failed",
  "  return result;",
  "}",
);

const RETRY_HEAD = lines(
  'import { chargeCard, type ChargeRequest, type ChargeResult } from "./client";',
  'import { RETRY_DEFAULTS } from "../config/defaults";',
  "",
  "export interface RetryOptions {",
  "  attempts: number;",
  "  baseDelayMs: number;",
  "}",
  "",
  "function isRetryable(result: ChargeResult): boolean {",
  '  return !result.ok && result.reason === "timeout";',
  "}",
  "",
  "function wait(ms: number): Promise<void> {",
  "  return new Promise((resolve) => setTimeout(resolve, ms));",
  "}",
  "",
  "export async function chargeWithRetry(request: ChargeRequest, options: RetryOptions = RETRY_DEFAULTS): Promise<ChargeResult> {",
  "  let result = await chargeCard(request);",
  "  for (let attempt = 1; attempt < options.attempts && isRetryable(result); attempt++) {",
  "    await wait(options.baseDelayMs * 2 ** (attempt - 1));",
  "    result = await chargeCard({ ...request, idempotencyKey: request.idempotencyKey });",
  "  }",
  "  return result;",
  "}",
);

const CLIENT_BASE = lines(
  "export interface ChargeRequest {",
  "  amountCents: number;",
  "  cardToken: string;",
  "  idempotencyKey: string;",
  "}",
  "",
  "export type ChargeResult = { ok: true; chargeId: string } | { ok: false; reason: string };",
  "",
  "const GATEWAY_URL = process.env.GATEWAY_URL ?? \"https://gateway.example.test\";",
  "",
  "export async function chargeCard(request: ChargeRequest): Promise<ChargeResult> {",
  "  const response = await fetch(`${GATEWAY_URL}/charges`, {",
  '    method: "POST",',
  '    headers: { "content-type": "application/json", "idempotency-key": request.idempotencyKey },',
  "    body: JSON.stringify(request),",
  "  });",
  "  if (!response.ok) return { ok: false, reason: String(response.status) };",
  "  const body = (await response.json()) as { id: string };",
  "  return { ok: true, chargeId: body.id };",
  "}",
);

const CLIENT_HEAD = lines(
  "export interface ChargeRequest {",
  "  amountCents: number;",
  "  cardToken: string;",
  "  idempotencyKey: string;",
  "}",
  "",
  'export type ChargeResult = { ok: true; chargeId: string } | { ok: false; reason: "timeout" | "declined" | "error" };',
  "",
  "const GATEWAY_URL = process.env.GATEWAY_URL ?? \"https://gateway.example.test\";",
  "const TIMEOUT_MS = 8000;",
  "",
  "export async function chargeCard(request: ChargeRequest): Promise<ChargeResult> {",
  "  let response: Response;",
  "  try {",
  "    response = await fetch(`${GATEWAY_URL}/charges`, {",
  '      method: "POST",',
  '      headers: { "content-type": "application/json", "idempotency-key": request.idempotencyKey },',
  "      body: JSON.stringify(request),",
  "      signal: AbortSignal.timeout(TIMEOUT_MS),",
  "    });",
  "  } catch {",
  '    return { ok: false, reason: "timeout" };',
  "  }",
  '  if (response.status === 402) return { ok: false, reason: "declined" };',
  '  if (!response.ok) return { ok: false, reason: "error" };',
  "  const body = (await response.json()) as { id: string };",
  "  return { ok: true, chargeId: body.id };",
  "}",
);

const RETRY_TEST = lines(
  'import assert from "node:assert/strict";',
  'import { test } from "node:test";',
  'import { chargeWithRetry } from "./retry";',
  "",
  'test("retries a timeout with the same idempotency key", async () => {',
  "  const keys: string[] = [];",
  "  const result = await chargeWithRetry(fakeRequest(), { attempts: 2, baseDelayMs: 0 });",
  "  assert.equal(result.ok, true);",
  "  assert.deepEqual(keys, [\"key-1\", \"key-1\"]);",
  "});",
  "",
  'test("does not retry a decline", async () => {',
  "  const result = await chargeWithRetry(declinedRequest(), { attempts: 3, baseDelayMs: 0 });",
  "  assert.equal(result.ok, false);",
  "});",
);

const DEFAULTS_BASE = lines("export const CURRENCY = \"EUR\";", "export const MAX_CART_ITEMS = 50;", "");
const DEFAULTS_HEAD = lines("export const CURRENCY = \"EUR\";", "export const MAX_CART_ITEMS = 50;", "", "export const RETRY_DEFAULTS = { attempts: 2, baseDelayMs: 250 };");

const DOCS_BASE = lines(
  "# Payments",
  "",
  "Card payments go through the gateway client in `src/payments/client.ts`.",
  "",
  "## Errors",
  "",
  "Every failed charge shows the generic error banner.",
  "",
  "## Refunds",
  "",
  "Refunds are issued from the admin console only.",
);
const DOCS_HEAD = lines(
  "# Payments",
  "",
  "Card payments go through the gateway client in `src/payments/client.ts`.",
  "",
  "## Errors",
  "",
  "A charge that times out is retried once with the same idempotency key, after 250 ms.",
  "Declines are never retried. The error banner only shows after the retry fails.",
  "",
  "## Refunds",
  "",
  "Refunds are issued from the admin console only.",
);

// A long generated file, so the diff view has something to scroll.
// With FAKE_GH_REPLACED_CARDS=1 (the rotate set, issue #187), #102's file was already there: its first
// 60 cards are replaced (added and removed lines with the same numbers) and card 900 changes, a second
// hunk far down the file.
function replacedCards(count) {
  const rows = testCards(count).split("\n");
  for (let i = 2; i < 62; i++) rows[i] = `  { id: "old-${String(i - 1).padStart(4, "0")}", brand: "visa", last4: "0000", expires: "01/29", outcome: "approved" },`;
  rows[901] = rows[901].replace("approved", "declined").replace("timeout", "approved");
  return rows.join("\n");
}

function testCards(count) {
  const rows = ["// Generated test card numbers for the checkout steps. Not real cards.", "export const TEST_CARDS = ["];
  for (let i = 0; i < count; i++) {
    const brand = ["visa", "mastercard", "amex", "discover"][i % 4];
    rows.push(`  { id: "card-${String(i + 1).padStart(4, "0")}", brand: "${brand}", last4: "${String(1000 + ((i * 37) % 9000)).slice(-4)}", expires: "${String((i % 12) + 1).padStart(2, "0")}/${30 + (i % 5)}", outcome: "${["approved", "declined", "timeout"][i % 3]}" },`);
  }
  rows.push("];");
  return lines(...rows);
}

const STEPS_BASE = lines(
  "export function CheckoutForm() {",
  "  return (",
  "    <form>",
  "      <ShippingFields />",
  "      <PaymentFields />",
  "      <SubmitButton />",
  "    </form>",
  "  );",
  "}",
);
const STEPS_HEAD = lines(
  'import { useState } from "react";',
  "",
  'const STEPS = ["shipping", "payment", "review"] as const;',
  "",
  "export function CheckoutForm() {",
  "  const [step, setStep] = useState(0);",
  "  return (",
  "    <form>",
  "      <Progress steps={STEPS} current={step} />",
  '      {STEPS[step] === "shipping" && <ShippingFields onNext={() => setStep(1)} />}',
  '      {STEPS[step] === "payment" && <PaymentFields onBack={() => setStep(0)} onNext={() => setStep(2)} />}',
  '      {STEPS[step] === "review" && <ReviewStep onBack={() => setStep(1)} />}',
  "    </form>",
  "  );",
  "}",
);

const CHART_BASE = lines("export function StatusPage() {", "  return <ServiceList />;", "}");
const CHART_HEAD = lines(
  'import { LatencyChart } from "./latency-chart";',
  "",
  "export function StatusPage() {",
  "  return (",
  "    <>",
  "      <ServiceList />",
  '      <LatencyChart percentiles={["p50", "p95"]} hours={24} />',
  "    </>",
  "  );",
  "}",
);
const CHART_NEW = lines(
  "export function LatencyChart({ percentiles, hours }: { percentiles: string[]; hours: number }) {",
  "  const series = useLatency(percentiles, hours);",
  "  return <LineChart series={series} unit=\"ms\" />;",
  "}",
);

const THEME_BASE = lines("export const settingsColors = {", '  background: "#ffffff",', '  text: "#111111",', "};");
const THEME_HEAD = lines("export const settingsColors = (theme: Theme) => ({", "  background: theme.surface0,", "  text: theme.foreground,", "});");
// The base branch changed the same lines, so the PR conflicts.
const THEME_BASE_NOW = lines("export const settingsColors = {", '  background: "#fafafa",', '  text: "#0a0a0a",', '  border: "#e5e5e5",', "};");

function check(name, result, ids = {}) {
  const map = {
    passed: { status: "COMPLETED", conclusion: "SUCCESS" },
    failed: { status: "COMPLETED", conclusion: "FAILURE" },
    skipped: { status: "COMPLETED", conclusion: "SKIPPED" },
    pending: { status: "IN_PROGRESS", conclusion: null },
  };
  return { name, ...map[result], runId: ids.runId ?? null, jobId: ids.jobId ?? null };
}

// Threads name their line by a snippet of the file; the store works out the number.
// side RIGHT looks in the head version, LEFT in the base version.
export function seedGh(now = Date.now()) {
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const prs = [
    {
      repo: "lumen-demo/checkout-web",
      number: 101,
      title: "Retry card payments once on a gateway timeout",
      body: "Closes LUM-1.\n\n- One retry with the same idempotency key, after 250 ms\n- Declines are never retried\n- The error banner only shows after the retry fails",
      author: "lumen-builder",
      headRef: "lum-1-retry-timeouts",
      baseRef: "main",
      state: "OPEN",
      isDraft: false,
      behind: true,
      conflict: false,
      createdAt: at(300),
      updatedAt: at(20),
      assignees: ["lumen-builder"],
      labels: ["payments"],
      reviewRequests: ["casey-dev"],
      files: [
        { path: "src/payments/retry.ts", base: RETRY_BASE, head: RETRY_HEAD },
        { path: "src/payments/client.ts", base: CLIENT_BASE, head: CLIENT_HEAD },
        { path: "src/payments/retry.test.ts", base: null, head: RETRY_TEST },
        { path: "src/config/defaults.ts", base: DEFAULTS_BASE, head: DEFAULTS_HEAD },
        { path: "docs/payments.md", base: DOCS_BASE, head: DOCS_HEAD },
      ],
      reviews: [
        { author: "riley-qa", state: "APPROVED", body: "Tested against the sandbox gateway; timeouts retry once.", minutesAgo: 90 },
        { author: "morgan-ops", state: "COMMENTED", body: "Left a note about the backoff.", minutesAgo: 60 },
      ],
      comments: [{ author: "lumen-builder", body: "Ready for review. The retry only covers timeouts, as agreed on LUM-1.", minutesAgo: 120 }],
      threads: [
        {
          path: "src/payments/retry.ts",
          side: "RIGHT",
          match: "for (let attempt = 1;",
          resolved: false,
          comments: [
            { author: "morgan-ops", body: "Should this cap the total wait? With attempts: 5 the last wait is 4 s.", minutesAgo: 60 },
            { author: "lumen-builder", body: "Defaults to 2 attempts, so one wait of 250 ms. I can add a cap if you want one.", minutesAgo: 40 },
          ],
        },
        {
          path: "src/payments/client.ts",
          side: "RIGHT",
          match: "signal: AbortSignal.timeout",
          resolved: true,
          comments: [
            { author: "riley-qa", body: "Is 8 s long enough for 3-D Secure redirects?", minutesAgo: 80 },
            { author: "lumen-builder", body: "3-D Secure happens before this call, so yes.", minutesAgo: 70 },
          ],
        },
        {
          path: "src/payments/retry.ts",
          side: "RIGHT",
          outdated: { originalLine: 6, diffHunk: "@@ -3,6 +3,6 @@\n   const result = await chargeCard(request);\n   if (result.ok) return result;\n-  // TODO: retry once the gateway tells us why it failed\n+  await new Promise((r) => setTimeout(r, 250));" },
          resolved: false,
          comments: [{ author: "riley-qa", body: "A fixed sleep here blocks every caller for 250 ms, even on success.", minutesAgo: 200 }],
        },
        {
          path: "src/payments/client.ts",
          side: "LEFT",
          match: "if (!response.ok) return { ok: false, reason: String(response.status) };",
          resolved: false,
          comments: [{ author: "riley-qa", body: "Good riddance. The status code leaked into the banner copy.", minutesAgo: 85 }],
        },
        {
          path: "src/config/defaults.ts",
          side: "RIGHT",
          match: "RETRY_DEFAULTS",
          resolved: false,
          comments: [{ author: "morgan-ops", body: "Name the unit so nobody reads it as seconds:\n\n```suggestion\nexport const RETRY_DEFAULTS = { attempts: 2, baseDelayMs: 250 /* ms */ };\n```", minutesAgo: 55 }],
        },
      ],
      checks: [
        check("build", "passed", { runId: 9001, jobId: 7001 }),
        check("unit tests", "failed", { runId: 9001, jobId: 7002 }),
        check("lint", "passed", { runId: 9001, jobId: 7003 }),
        check("e2e", "pending", { runId: 9002, jobId: 7004 }),
        check("deploy preview", "skipped", { runId: 9003, jobId: 7005 }),
      ],
    },
    {
      repo: "lumen-demo/checkout-web",
      number: 102,
      title: "Split the checkout form into three steps",
      body: "Work in progress for LUM-3. Shipping, payment and review steps, plus generated test cards for the step tests.",
      author: "lumen-reviewer",
      headRef: "lum-3-checkout-steps",
      baseRef: "main",
      state: "OPEN",
      isDraft: true,
      behind: false,
      conflict: false,
      createdAt: at(200),
      updatedAt: at(30),
      assignees: [],
      labels: ["ui"],
      reviewRequests: [],
      files: [
        { path: "src/checkout/checkout-form.tsx", base: STEPS_BASE, head: STEPS_HEAD },
        { path: "src/checkout/test-cards.ts", base: process.env.FAKE_GH_REPLACED_CARDS === "1" ? replacedCards(3000) : null, head: testCards(3000) },
      ],
      reviews: [],
      comments: [],
      threads: [],
      checks: [check("build", "passed", { runId: 9101, jobId: 7101 }), check("unit tests", "pending", { runId: 9101, jobId: 7102 })],
    },
    {
      repo: "lumen-demo/status-page",
      number: 7,
      title: "Add a p50/p95 latency chart",
      body: "For LUM-9. Shows the last 24 hours.",
      author: "casey-dev",
      headRef: "latency-chart",
      baseRef: "main",
      state: "OPEN",
      isDraft: false,
      behind: false,
      conflict: false,
      createdAt: at(400),
      updatedAt: at(50),
      assignees: ["casey-dev"],
      labels: ["enhancement"],
      reviewRequests: [],
      files: [
        { path: "src/status-page.tsx", base: CHART_BASE, head: CHART_HEAD },
        { path: "src/latency-chart.tsx", base: null, head: CHART_NEW },
      ],
      reviews: [{ author: "riley-qa", state: "APPROVED", body: "Looks good.", minutesAgo: 55 }],
      comments: [],
      threads: [],
      checks: [check("build", "passed", { runId: 9201, jobId: 7201 }), check("unit tests", "passed", { runId: 9201, jobId: 7202 })],
    },
    // Text the way real GitHub PRs carry it (issue: the Conversation tab crashed on real data): an
    // author who is gone (null), embedded images, raw HTML and comments, a table, task lists, a very
    // long line, a link whose fragment has a broken percent escape (decodeURIComponent threw on it),
    // an approval with no text, and a bot comment. On LUM-22 only, so no list or count changes.
    {
      repo: "lumen-demo/status-page",
      number: 9,
      title: "Rewrite the uptime banner copy",
      body: [
        "<!-- template: describe the change -->",
        "## Summary",
        "![before](https://github.com/lumen-demo/status-page/blob/main/docs/before.png?raw=true) ![after](https://example.com/after.png \"after\")",
        "<img width=\"320\" alt=\"banner\" src=\"https://example.com/banner.png\">",
        "",
        "<details><summary>Test matrix</summary>",
        "",
        "| Browser | Result |",
        "| --- | :---: |",
        "| Chrome | pass |",
        "| Safari | `fail` |",
        "",
        "</details>",
        "",
        "- [x] copy reviewed",
        "- [ ] screenshots updated",
        "",
        "See https://github.com/lumen-demo/status-page/pull/7#discussion_r%E0%A4%A and [the thread](https://github.com/lumen-demo/status-page/pull/7#50%).",
        "",
        "x".repeat(6000),
      ].join("\n"),
      author: null,
      headRef: "banner-copy",
      baseRef: "main",
      state: "OPEN",
      isDraft: false,
      behind: false,
      conflict: false,
      createdAt: at(500),
      updatedAt: at(40),
      assignees: [],
      labels: [],
      reviewRequests: [],
      files: [{ path: "src/banner.ts", base: null, head: lines("export const BANNER = \"All systems operational\";") }],
      reviews: [
        { author: null, state: "APPROVED", body: "", minutesAgo: 60 },
        { author: "riley-qa", state: "CHANGES_REQUESTED", body: "<sub>nit</sub> Please link the [ticket](https://github.com/lumen-demo/status-page/pull/9#issuecomment-1%).", minutesAgo: 45 },
      ],
      comments: [
        { author: null, body: "<!-- bot: deploy preview -->\n| Preview | Status |\n| --- | --- |\n| ![ok](https://example.com/ok.svg) | ready |", minutesAgo: 120 },
        { author: "lumen-builder", body: "", minutesAgo: 30 },
      ],
      threads: [],
      checks: [check("build", "pending", { runId: 9401, jobId: 7401 })],
    },
    {
      repo: "lumen-demo/mobile-app",
      number: 31,
      title: "Use theme tokens on the settings screen",
      body: "For LUM-13: dark mode for settings.",
      author: "lumen-builder",
      headRef: "lum-13-settings-dark",
      baseRef: "main",
      state: "OPEN",
      isDraft: false,
      behind: true,
      conflict: true,
      createdAt: at(260),
      updatedAt: at(170),
      assignees: [],
      labels: ["ui"],
      reviewRequests: ["casey-dev"],
      files: [{ path: "src/settings/colors.ts", base: THEME_BASE, head: THEME_HEAD, baseNow: THEME_BASE_NOW }],
      reviews: [],
      comments: [{ author: "lumen-builder", body: "The base changed the same palette, so this needs a rebase.", minutesAgo: 168 }],
      threads: [],
      checks: [check("build", "failed", { runId: 9301, jobId: 7301 })],
    },
  ];
  if (process.env.FAKE_MULTICA_HEAVY === "1" || process.env.FAKE_GH_WIDE_PR === "1") prs.push(widePr(at, { talk: process.env.FAKE_GH_WIDE_PR === "1" }));
  return { viewer: VIEWER, users: USERS, labels: LABELS, repos: REPOS, prs, counter: 0 };
}

// FAKE_MULTICA_HEAVY=1 (performance round 3): lumen-demo/checkout-web#103, 50 changed files with
// review threads on a third of them, linked to the long-thread ticket (fake-multica/heavy.mjs).
// FAKE_GH_WIDE_PR=1 (check-all's rotate set) adds it alone, with `talk`: a long conversation (30
// comments of different lengths) and 24 checks, so its file list, conversation and checks all scroll.
function widePr(at, { talk = false } = {}) {
  const files = Array.from({ length: 50 }, (_, f) => {
    const name = `src/payments/module-${String(f + 1).padStart(2, "0")}.ts`;
    const body = (tag) => lines(...Array.from({ length: 40 + (f % 5) * 10 }, (_, i) => (i % 4 === 0 ? `export const ${tag}Value${i} = computeRetry(${i}, "${tag}");` : `// line ${i}: retry handling for case ${i} in module ${f + 1}`)));
    return { path: name, base: f % 10 === 9 ? null : body("old"), head: body("new") };
  });
  const threads = files
    .filter((_, f) => f % 3 === 0)
    .map((file, t) => ({ path: file.path, side: "RIGHT", match: "export const newValue4 ", resolved: t % 4 === 3, comments: [{ author: "riley-qa", body: `Does module ${t * 3 + 1} need the same cap as the others?`, minutesAgo: 90 - t }, { author: "lumen-builder", body: "Yes, it reads the shared default now.", minutesAgo: 80 - t }] }));
  return {
    repo: "lumen-demo/checkout-web",
    number: 103,
    title: "Move retry handling into one module per payment method",
    body: "Part of the long-thread rollout. Fifty modules, one per payment method.",
    author: "lumen-builder",
    headRef: "retry-modules",
    baseRef: "main",
    state: "OPEN",
    isDraft: false,
    behind: false,
    conflict: false,
    createdAt: at(500),
    updatedAt: at(10),
    assignees: [],
    labels: ["payments"],
    reviewRequests: ["casey-dev"],
    files,
    reviews: [{ author: "riley-qa", state: "COMMENTED", body: "First pass over the modules.", minutesAgo: 95 }],
    comments: talk
      ? Array.from({ length: 30 }, (_, c) => ({
          author: c % 2 ? "riley-qa" : "lumen-builder",
          body: `Note ${c + 1} on the retry modules. ${`Module ${c + 1} keeps its own cap and backs off from the shared default. `.repeat(1 + (c % 4))}`.trim(),
          minutesAgo: 400 - c * 10,
        }))
      : [],
    threads,
    checks: talk
      ? Array.from({ length: 24 }, (_, c) => check(`payments module ${String(c + 1).padStart(2, "0")}`, "passed", { runId: 9401, jobId: 7410 + c }))
      : [check("build", "passed", { runId: 9401, jobId: 7401 })],
  };
}

// Steps and a log for each job, in the shape `gh api repos/R/actions/jobs/ID` returns.
export function jobFor(check, now = Date.now()) {
  const start = new Date(now - 30 * 60_000);
  const iso = (offset) => new Date(start.getTime() + offset * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  const failed = check.conclusion === "FAILURE";
  const done = check.status === "COMPLETED";
  const steps = [
    { number: 1, name: "Set up job", status: "completed", conclusion: "success", started_at: iso(0), completed_at: iso(2) },
    { number: 2, name: "Install dependencies", status: "completed", conclusion: "success", started_at: iso(3), completed_at: iso(40) },
    { number: 3, name: `Run ${check.name}`, status: done ? "completed" : "in_progress", conclusion: done ? (failed ? "failure" : "success") : null, started_at: iso(41), completed_at: done ? iso(70) : null },
  ];
  const log = [
    `${iso(0)} Current runner version: '2.300.0'`,
    `${iso(1)} Runner name: 'fake-runner-1'`,
    `${iso(4)} npm ci`,
    `${iso(39)} added 412 packages in 35s`,
    `${iso(42)} > npm test`,
    ...(failed
      ? [`${iso(60)} not ok 2 - does not retry a decline`, `${iso(61)}   AssertionError: expected false, got true`, `${iso(62)}   at retry.test.ts:14:10`, `${iso(69)} ##[error]Process completed with exit code 1.`]
      : [`${iso(60)} ok 1 - all tests passed`]),
  ].join("\n");
  return { job: { status: done ? "completed" : "in_progress", conclusion: done ? check.conclusion.toLowerCase() : null, steps }, log };
}
