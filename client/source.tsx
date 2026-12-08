// Where a component's Multica data comes from: a Paseo host (and, with connections, one of that
// host's Multica instances). Every query key starts with ["multica", sourceKey], and every RPC goes
// to the source's host through its installation (see host-links.ts), so a ticket, its actions and
// its cache always stay with the host it came from.
import type { PluginRpcContract } from "@getpaseo/plugin";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import type { input as ZodInput, output as ZodOutput, ZodType } from "zod";
import { transportFor } from "./host-links";

export interface Source {
  hostId: string;
}

export function sourceKey(source: Source): string {
  return source.hostId;
}

export function sameSource(a: Source, b: Source): boolean {
  return sourceKey(a) === sourceKey(b);
}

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
  return useCallback((...parts: unknown[]) => keyFor(source, ...parts), [source.hostId]);
}

export class HostUnavailableError extends Error {}

export function callOn<I extends ZodType, O extends ZodType>(source: Source, contract: PluginRpcContract<I, O>, input: ZodInput<I>): Promise<ZodOutput<O>> {
  const transport = transportFor(source.hostId);
  if (!transport) return Promise.reject(new HostUnavailableError("Multica isn't reachable on this host"));
  return transport.rpc(contract, input as never);
}

// Like the SDK's useRpc, but for the surrounding source's host.
export function useRpc<I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>): (input: ZodInput<I>) => Promise<ZodOutput<O>> {
  const source = useSource();
  return useCallback((input: ZodInput<I>) => callOn(source, contract, input), [source.hostId, contract]);
}
