// Wiring for the ticket command prompt (issue #62): the host setting, the run subscription and the
// stop and "Keep running" calls. See commands.ts for the limits and the trust boundary.
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { commandExtendRpc, commandRunSubscription, commandSettings, commandStopRpc, type Connection } from "../shared/contracts.ts";
import { CommandRunner } from "./commands.ts";
import { connectionKey, withConnection } from "./connection.ts";
import { getTicketWorkDir } from "./workdirs.ts";

export const COMMANDS_OFF = "Running commands from tickets is turned off on this host";

interface Deps {
  resolve(connection: string | null | undefined): Promise<Connection>;
  runner?: CommandRunner;
  workDir?: typeof getTicketWorkDir;
}

export function commandHandlers(server: Pick<PluginServerContext, "registerSettings" | "handle">, deps: Deps) {
  const settings = server.registerSettings(commandSettings);
  const runner = deps.runner ?? new CommandRunner();
  const workDir = deps.workDir ?? getTicketWorkDir;

  async function allowed(): Promise<boolean> {
    const state = await settings.read().catch(() => null);
    return state?.status === "ready" ? state.values.allow : true;
  }

  const keyOf = (connection: Connection, issueId: string) => `${connectionKey(connection)}\0${issueId}`;

  server.handle(commandRunSubscription, async (input, { push, signal }) => {
    if (!(await allowed())) throw new Error(COMMANDS_OFF);
    const connection = await deps.resolve(input.connection);
    const key = keyOf(connection, input.issueId);
    if (!runner.reserve(key)) throw new Error("A command is already running on this ticket");
    let cwd: string;
    try {
      // The directory comes from the ticket's own latest run, checked on disk; nothing in the input names one.
      const dir = await withConnection(connection, () => workDir({ issueId: input.issueId }));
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

  server.handle(commandStopRpc, async (input) => ({ ok: runner.stop(keyOf(await deps.resolve(input.connection), input.issueId)) }));
  server.handle(commandExtendRpc, async (input) => runner.extend(keyOf(await deps.resolve(input.connection), input.issueId)));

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
