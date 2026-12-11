// The order of a screen's per-host sections while the hosts answer one by one (issue #155): the
// hosts that have answered, in the order they answered (hosts that answered together in host
// order), then those still waiting, each behind a skeleton. A section never appears above one the
// reader can already see. `query` is the host's list as its section loads it (same key and function,
// so this only watches the shared query).
import { useQueries } from "@tanstack/react-query";
import { useHostWaves, waveOrder } from "./host-waves";
import { keyFor, sourceKey, type Source } from "./source";

export interface OrderedSource {
  source: Source;
  // True once the host has answered (with a list or an error).
  landed: boolean;
}

export function useSectionOrder(sources: readonly Source[], part: string, load: (source: Source) => Promise<unknown>): OrderedSource[] {
  const queries = useQueries({ queries: sources.map((source) => ({ queryKey: keyFor(source, part), queryFn: () => load(source), staleTime: 60_000 })) });
  const landed = queries.map((query) => query.data !== undefined || Boolean(query.error));
  const waves = useHostWaves(sources.map(sourceKey), landed);
  return waveOrder(waves).map((index) => ({ source: sources[index]!, landed: landed[index]! }));
}
