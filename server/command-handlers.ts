// Wiring for the ticket command prompt (issue #62): the host setting, the run subscription and the
// stop and "Keep running" calls. See commands.ts for the limits and the trust boundary.
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { commandExtendRpc, commandRunSubscription, commandSettings, commandStopRpc, type Connection } from "../shared/contracts.ts";
import { CommandRunner } from "./commands.ts";
import type { Backend } from "./backend.ts";
import { connectionKey, withConnection } from "./connection.ts";
import { multicaBackend } from "./multica-backend.ts";
import type { getTicketWorkDir } from "./workdirs.ts";

export const COMMANDS_OFF = "Running commands from tickets is turned off on this host";

interface Deps {
  resolve(connection: string | null | undefined, paseo?: unknown): Promise<Connection>;
  runner?: CommandRunner;
  workDir?: typeof getTicketWorkDir;
  // The backend a connection reads its tickets from (default: the multica CLI's).
  backendFor?: (connection: Connection, paseo: unknown) => Backend;
}

export function commandHandlers(server: Pick<PluginServerContext, "registerSettings" | "handle">, deps: Deps) {
  const settings = server.registerSettings(commandSettings);
  const runner = deps.runner ?? new CommandRunner();
  const workDir = (input: { issueId: string }, connection: Connection, paseo: unknown) =>
    deps.workDir ? deps.workDir(input) : (deps.backendFor?.(connection, paseo) ?? multicaBackend).ticketWorkDir(input);

  async function allowed(): Promise<boolean> {
    const state = await settings.read().catch(() => null);
    return state?.status === "ready" ? state.values.allow : true;
  }

  const keyOf = (connection: Connection, issueId: string) => `${connectionKey(connection)}\0${issueId}`;

  server.handle(commandRunSubscription, async (input, { push, signal, paseo }) => {
    if (!(await allowed())) throw new Error(COMMANDS_OFF);
    const connection = await deps.resolve(input.connection, paseo);
    const key = keyOf(connection, input.issueId);
    if (!runner.reserve(key)) throw new Error("A command is already running on this ticket");
    let cwd: string;
    try {
      // The directory comes from the ticket's own latest run, checked on disk; nothing in the input names one.
      const dir = await withConnection(connection, () => workDir({ issueId: input.issueId }, connection, paseo));
      if (!dir.path) throw new Error(dir.reason ?? "This ticket has no run directory on this host");
      cwd = dir.path;
    } catch (error) {
      runner.release(key);
      throw error;
    }
    if (signal.aborted) {
      runner.release(key);
      return;
    }
    await runner.run({ key, label: input.identifier ?? input.issueId, cwd, command: input.command, emit: (event) => push(event), signal });
  });

  server.handle(commandStopRpc, async (input, { paseo }) => ({ ok: runner.stop(keyOf(await deps.resolve(input.connection, paseo), input.issueId)) }));
  server.handle(commandExtendRpc, async (input, { paseo }) => runner.extend(keyOf(await deps.resolve(input.connection, paseo), input.issueId)));

  const killAll = () => runner.stopAll();
  process.once("exit", killAll);
  return {
    allowed,
    stop() {
      process.off("exit", killAll);
      runner.stopAll();
    },
  };
}
