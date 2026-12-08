import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { homedir } from "node:os";
import { join } from "node:path";
import * as tls from "node:tls";
import type { RawFolders } from "./tree.ts";

const REQUEST_TIMEOUT_MS = 15_000;
const trustedCertificates =
  typeof tls.getCACertificates === "function" ? [...tls.getCACertificates("default"), ...tls.getCACertificates("system")] : undefined;

interface MulticaConfig {
  server_url: string;
  token: string;
  workspace_id: string;
}

// PASEO_MULTICA_CONFIG lets the dev harness point the plugin at a throwaway config.
export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.PASEO_MULTICA_CONFIG || join(homedir(), ".multica", "config.json");
}

async function readConfig(): Promise<MulticaConfig> {
  return JSON.parse(await readFile(configPath(), "utf8")) as MulticaConfig;
}

export async function multicaApi(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  const config = await readConfig();
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const url = `${config.server_url}${path}`;
  const secure = !url.startsWith("http:");
  const request = secure ? httpsRequest : httpRequest;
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
          if (status < 200 || status >= 300) return reject(new Error(`${method} ${path}: HTTP ${status}`));
          if (!text.trim()) return resolve(null);
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(`${method} ${path}: response is not JSON`));
          }
        });
      },
    );
    call.on("timeout", () => call.destroy(new Error(`${method} ${path}: timed out`)));
    call.on("error", (error) => reject(new Error(`${method} ${path}: ${error.message}`)));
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
