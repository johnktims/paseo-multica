import { ATTACHMENT_LIMIT, recordId } from "../shared/contracts.ts";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { currentConnection } from "./connection.ts";
import * as tls from "node:tls";
import type { RawFolders } from "./tree.ts";
import { noteHttp, perfEnabled } from "./perf.ts";

const REQUEST_TIMEOUT_MS = 15_000;
const trustedCertificates =
  typeof tls.getCACertificates === "function" ? [...tls.getCACertificates("default"), ...tls.getCACertificates("system")] : undefined;

interface MulticaConfig {
  server_url: string;
  token: string;
  workspace_id: string;
}

// PASEO_MULTICA_CONFIG lets the dev harness point the plugin at a throwaway config. A profile's
// config sits beside it, the way the CLI keeps it: profiles/<name>/config.json.
export function configPath(env: NodeJS.ProcessEnv = process.env, profile: string | null = null): string {
  // The contracts already refuse such names; this keeps a profile from ever leaving profiles/.
  if (profile !== null && !/^\w[\w.-]*$/.test(profile)) throw new Error(`"${profile}" isn't a profile name`);
  const base = env.PASEO_MULTICA_CONFIG || join(homedir(), ".multica", "config.json");
  return profile ? join(dirname(base), "profiles", profile, "config.json") : base;
}

// The current connection's server and token; its workspace id, when set, wins over the config's.
async function readConfig(): Promise<MulticaConfig> {
  const connection = currentConnection();
  if (connection.type === "paseo") throw new Error("A local (Paseo) connection doesn't call Multica");
  const path = configPath(process.env, connection.profile);
  let config: MulticaConfig;
  try {
    config = JSON.parse(await readFile(path, "utf8")) as MulticaConfig;
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    throw new Error(missing && connection.profile ? `profile "${connection.profile}" has no config: run multica login --profile ${connection.profile}` : `can't read the multica config: ${(error as Error).message}`);
  }
  return connection.workspaceId ? { ...config, workspace_id: connection.workspaceId } : config;
}

// The connection's web app address and workspace (issue #126: recognising ticket links). Only the
// app URL leaves the server, and only an http(s) one; the token never does.
export async function appLocation(): Promise<{ appUrl: string | null; workspaceId: string | null }> {
  const config = (await readConfig()) as MulticaConfig & { app_url?: unknown };
  return { appUrl: webOrigin(config.app_url), workspaceId: typeof config.workspace_id === "string" && config.workspace_id ? config.workspace_id : null };
}

// The connection's server, token and workspace, for the live stream (issue #134). The token stays in
// the server process like the HTTP calls' does.
export async function streamCredentials(): Promise<{ serverUrl: string; token: string; workspaceId: string }> {
  const config = await readConfig();
  return { serverUrl: config.server_url, token: config.token, workspaceId: config.workspace_id };
}

// An http(s) URL without its query, hash or trailing slash; null for anything else.
export function webOrigin(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

// A route's refusal, with its HTTP status and the reason the server gave (its JSON `error`), if any.
export class ApiError extends Error {
  readonly status: number;
  readonly reason: string | null;
  constructor(message: string, status: number, reason: string | null) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

// No answer within REQUEST_TIMEOUT_MS: the request may or may not have been carried out.
export class ApiTimeoutError extends Error {}

export const API_TIMEOUT_MS = REQUEST_TIMEOUT_MS;

function errorReason(text: string): string | null {
  try {
    const reason = (JSON.parse(text) as { error?: unknown } | null)?.error;
    return typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 300) : null;
  } catch {
    return null;
  }
}

export async function multicaApi(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  const config = await readConfig();
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const url = `${config.server_url}${path}`;
  const secure = !url.startsWith("http:");
  const request = secure ? httpsRequest : httpRequest;
  const started = perfEnabled ? performance.now() : 0;
  return new Promise((resolve, reject) => {
    const call = request(
      url,
      {
        method,
        ...(secure ? { ca: trustedCertificates } : {}),
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${config.token}`,
          "X-Workspace-ID": config.workspace_id,
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (text += chunk));
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          if (perfEnabled) noteHttp(method, path, performance.now() - started, Buffer.byteLength(text));
          if (status < 200 || status >= 300) {
            const reason = errorReason(text);
            return reject(new ApiError(`${method} ${path}: HTTP ${status}${reason ? `: ${reason}` : ""}`, status, reason));
          }
          if (!text.trim()) return resolve(null);
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(`${method} ${path}: response is not JSON`));
          }
        });
      },
    );
    call.on("timeout", () => call.destroy(new ApiTimeoutError(`${method} ${path}: timed out`)));
    call.on("error", (error) => reject(error instanceof ApiTimeoutError ? error : new Error(`${method} ${path}: ${error.message}`)));
    call.end(payload);
  });
}

export async function fetchFolders(): Promise<RawFolders> {
  const body = (await multicaApi("GET", "/api/project-folders")) as Partial<RawFolders> | null;
  if (!Array.isArray(body?.folders) || !Array.isArray(body?.filed)) {
    throw new Error("project folders: unexpected response shape");
  }
  return { folders: body.folders, filed: body.filed };
}

// Pinned item ids by type ("project", "issue"), in pin order.
export async function listPins(): Promise<{ projectIds: string[]; issueIds: string[] }> {
  const pins = (await multicaApi("GET", "/api/pins")) as { item_type: string; item_id: string; position: number }[];
  const sorted = [...pins].sort((a, b) => a.position - b.position);
  const ids = (type: string) => sorted.filter((pin) => pin.item_type === type).map((pin) => pin.item_id);
  return { projectIds: ids("project"), issueIds: ids("issue") };
}

export async function setProjectPin(projectId: string, pinned: boolean): Promise<void> {
  if (pinned) await multicaApi("POST", "/api/pins", { item_type: "project", item_id: projectId });
  else await multicaApi("DELETE", `/api/pins/project/${encodeURIComponent(projectId)}`);
}

// Only the Multica origin can receive credentials, including on a storage redirect.
export async function downloadAttachment(attachmentId: string): Promise<Uint8Array<ArrayBuffer>> {
  const config = await readConfig();
  const start = new URL(`${config.server_url}/api/attachments/${recordId.parse(attachmentId)}/download`);
  const started = performance.now();
  let url = start;
  for (let hop = 0; hop <= 3; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Invalid attachment redirect");
    const secure = url.protocol === "https:";
    const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const call = (secure ? httpsRequest : httpRequest)(url.href, {
        ...(secure ? { ca: trustedCertificates } : {}),
        headers: url.origin === start.origin ? {
          Authorization: `Bearer ${config.token}`,
          "X-Workspace-ID": config.workspace_id,
        } : {},
        timeout: REQUEST_TIMEOUT_MS,
      }, resolve);
      call.on("timeout", () => call.destroy(new Error("Attachment timed out")));
      call.on("error", () => reject(new Error("Attachment request failed")));
      call.end();
    });
    const status = response.statusCode ?? 0;
    let size = 0;
    try {
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        url = new URL(response.headers.location, url);
        continue;
      }
      if (status < 200 || status >= 300) throw new Error(`Attachment HTTP ${status}`);
      if (Number(response.headers["content-length"]) > ATTACHMENT_LIMIT) throw new Error("Too large to preview");
      const chunks: Buffer[] = [];
      for await (const chunk of response) {
        size += chunk.length;
        if (size > ATTACHMENT_LIMIT) throw new Error("Too large to preview");
        chunks.push(chunk);
      }
      return new Uint8Array(Buffer.concat(chunks, size));
    } finally {
      response.destroy();
      if (perfEnabled) noteHttp("GET", "/api/attachments/:id/download", performance.now() - started, size);
    }
  }
  throw new Error("Too many attachment redirects");
}

// One file to Multica's upload route (SWE-1658): multipart, field "file", answered with the
// attachment record. Chat messages then name it in `attachment_ids`.
export async function uploadFile(bytes: Uint8Array, name: string, contentType: string): Promise<{ id: string; url?: string; markdown_url?: string; download_url?: string }> {
  const config = await readConfig();
  const boundary = `----paseo-multica-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const safe = name.replace(/["\r\n\\]/g, "_");
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safe}"\r\nContent-Type: ${contentType}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const payload = Buffer.concat([head, Buffer.from(bytes), tail]);
  const url = `${config.server_url}/api/upload-file`;
  const secure = !url.startsWith("http:");
  const started = perfEnabled ? performance.now() : 0;
  return new Promise((resolve, reject) => {
    const call = (secure ? httpsRequest : httpRequest)(
      url,
      {
        method: "POST",
        ...(secure ? { ca: trustedCertificates } : {}),
        timeout: REQUEST_TIMEOUT_MS * 4,
        headers: {
          Authorization: `Bearer ${config.token}`,
          "X-Workspace-ID": config.workspace_id,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": String(payload.length),
        },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (text += chunk));
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          if (perfEnabled) noteHttp("POST", "/api/upload-file", performance.now() - started, Buffer.byteLength(text));
          if (status < 200 || status >= 300) {
            const reason = errorReason(text);
            return reject(new ApiError(`Multica didn't take ${name}: HTTP ${status}${reason ? `: ${reason}` : ""}`, status, reason));
          }
          try {
            const record = JSON.parse(text) as { id?: unknown };
            if (typeof record?.id !== "string" || !recordId.safeParse(record.id).success) throw new Error("no id");
            resolve(record as { id: string });
          } catch {
            reject(new Error(`Multica's answer to the upload of ${name} had no attachment id`));
          }
        });
      },
    );
    call.on("timeout", () => call.destroy(new ApiTimeoutError(`The upload of ${name} timed out`)));
    call.on("error", (error) => reject(error instanceof ApiTimeoutError ? error : new Error(`The upload of ${name} failed: ${error.message}`)));
    call.end(payload);
  });
}
