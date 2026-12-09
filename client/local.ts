// Whether the surrounding source is a local (Paseo) connection (issue #89): the "Local (Paseo)"
// connection, or the default one on a host without Multica. A local connection has no Quick
// Create, project pins, parents, blockers or moving between projects, so those are left out of the
// UI there instead of failing on tap; it has an "Automatic" status and archiving instead.
import { useQuery } from "@tanstack/react-query";
import { connectionsRpc, DEFAULT_CONNECTION_ID } from "../shared/contracts";
import { callOn, keyFor, useOptionalSource } from "./source";

export function useIsLocal(): boolean {
  const source = useOptionalSource();
  const base = { hostId: source?.hostId ?? "", connection: null };
  // The same query (and cache) as the navigation's connection list (client/hosts.tsx).
  const list = useQuery({ queryKey: keyFor(base, "connections"), queryFn: () => callOn(base, connectionsRpc, {}), staleTime: 60_000, enabled: Boolean(source) });
  const id = source?.connection ?? DEFAULT_CONNECTION_ID;
  return list.data?.find((item) => item.id === id)?.local === true;
}
