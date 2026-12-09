// Which backend answers for a connection: a "Local (Paseo)" connection reads this host's Paseo
// through the SDK handle the request came with; every other connection runs the multica CLI.
import type { Connection } from "../shared/contracts.ts";
import { isLocalConnection } from "../shared/contracts.ts";
import type { Backend } from "./backend.ts";
import { multicaBackend } from "./multica-backend.ts";
import { localPaseo, NO_LOCAL_API } from "./paseo-api.ts";
import { paseoBackend } from "./paseo-backend.ts";

export function backendFor(connection: Connection, paseo: unknown): Backend {
  if (!isLocalConnection(connection)) return multicaBackend;
  const api = localPaseo(paseo);
  if (!api) throw new Error(NO_LOCAL_API);
  return paseoBackend(api);
}
