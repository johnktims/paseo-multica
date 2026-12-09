// Where a component's Multica data comes from: a Paseo host and one of that host's Multica
// connections (null: the default one). Every query key starts with ["multica", sourceKey], and every RPC goes
// to the source's host through its installation (see host-links.ts), so a ticket, its actions and
// its cache always stay with the host it came from.
import type { PluginRpcContract } from "@getpaseo/plugin";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import type { input as ZodInput, output as ZodOutput, ZodType } from "zod";
import { noteCallFailed, noteCallOk } from "./host-down";
import { isOfflineError } from "./host-error";
import { transportFor } from "./host-links";

export { parseSourceKey, recordSource, sourceKey, sourceOf, sourceParams, type Source } from "./source-key";
import { sourceKey, type Source } from "./source-key";

export type QueryKey = readonly unknown[];

export function keyFor(source: Source, ...parts: unknown[]): QueryKey {
  return ["multica", sourceKey(source), ...parts];
}

const SourceContext = createContext<Source | null>(null);

export function SourceProvider({ source, children }: { source: Source; children: ReactNode }) {
  return <SourceContext.Provider value={source}>{children}</SourceContext.Provider>;
}

export function useOptionalSource(): Source | null {
  return useContext(SourceContext);
}

export function useSource(): Source {
  const source = useContext(SourceContext);
  if (!source) throw new Error("Multica component rendered outside a SourceProvider");
  return source;
}

// Builds this source's query keys: key("issue", id) is ["multica", <source>, "issue", id].
export function useKey(): (...parts: unknown[]) => QueryKey {
  const source = useSource();
  const key = sourceKey(source);
  return useCallback((...parts: unknown[]) => keyFor(source, ...parts), [key]);
}

export class HostUnavailableError extends Error {}

export function callOn<I extends ZodType, O extends ZodType>(source: Source, contract: PluginRpcContract<I, O>, input: ZodInput<I>): Promise<ZodOutput<O>> {
  const transport = transportFor(source.hostId);
  if (!transport) {
    noteCallFailed(source.hostId);
    return Promise.reject(new HostUnavailableError("Multica isn't reachable on this host"));
  }
  // Every contract's input takes the connection (shared/contracts.ts adds it).
  return transport.rpc(contract, (source.connection ? { ...(input as object), connection: source.connection } : input) as never).then(
    (output) => {
      noteCallOk(source.hostId);
      return output;
    },
    (error: unknown) => {
      if (isOfflineError(error instanceof Error ? error.message : String(error))) noteCallFailed(source.hostId);
      throw error;
    },
  );
}

// Like the SDK's useRpc, but for the surrounding source's host.
export function useRpc<I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>): (input: ZodInput<I>) => Promise<ZodOutput<O>> {
  const source = useSource();
  const key = sourceKey(source);
  return useCallback((input: ZodInput<I>) => callOn(source, contract, input), [key, contract]);
}
