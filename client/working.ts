// The Working list: tickets an agent is queued or running on, across the shown hosts.
import { useQueries } from "@tanstack/react-query";
import { type IssueCard } from "../shared/contracts";
import { isBusy, isWaiting } from "./activity";
import { waitingFirst, workingCards } from "./views";
import { mergeNewestFirst, type Tagged } from "./host-selection";
import { liveStateOf, useLiveSources } from "./live";
import { useHostWaves } from "./host-waves";
import { keyFor, sourceKey, type Source } from "./source";
import { loadIssues } from "./issues-query";

// The board's "all projects" list; the Working list shares its cache and live updates.
export const allIssuesKey = (source: Source) => keyFor(source, "issues", "all");

export function useWorking(sources: readonly Source[]) {
  useLiveSources(sources);
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: allIssuesKey(source),
      queryFn: () => loadIssues(source, null),
      refetchInterval: liveStateOf(source).live ? (false as const) : 30_000,
    })),
  });
  // A host that answers after another is shown below its rows, not among them (client/host-waves.ts).
  const waves = useHostWaves(sources.map(sourceKey), queries.map((query) => query.data !== undefined || Boolean(query.error)));
  // Waiting on you first (issue #96), then newest first.
  const tickets: Tagged<IssueCard>[] = waitingFirst(
    mergeNewestFirst(
      sources.map((source, index) => ({ ...source, wave: waves[index], items: workingCards(queries[index]?.data ?? []) })),
      (card) => card.updatedAt ?? card.lastActivityAt,
    ),
    (tagged) => tagged.item,
  );
  return {
    tickets,
    // The rail's "Working N": running, and waiting on you.
    running: tickets.filter(({ item }) => isBusy(item)).length,
    waiting: tickets.filter(({ item }) => isWaiting(item)).length,
    loading: queries.some((query) => query.data === undefined && !query.error),
    errors: queries.flatMap((query, index) => (query.error ? [{ hostId: sources[index].hostId, message: query.error.message }] : [])),
    refetch: () => Promise.all(queries.map((query) => query.refetch())),
  };
}
