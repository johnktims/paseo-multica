// The Working list: tickets an agent is queued or running on, across the shown hosts.
import { useQueries } from "@tanstack/react-query";
import { issuesRpc, type IssueCard } from "../shared/contracts";
import { isWorking } from "./activity";
import { workingCards } from "./views";
import { mergeNewestFirst, type Tagged } from "./host-selection";
import { liveStateOf, useLiveSources } from "./live";
import { callOn, keyFor, type Source } from "./source";

// The board's "all projects" list; the Working list shares its cache and live updates.
export const allIssuesKey = (source: Source) => keyFor(source, "issues", "all");

export function useWorking(sources: readonly Source[]) {
  useLiveSources(sources);
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: allIssuesKey(source),
      queryFn: () => callOn(source, issuesRpc, { projectIds: null }),
      refetchInterval: liveStateOf(source).live ? (false as const) : 30_000,
    })),
  });
  const tickets: Tagged<IssueCard>[] = mergeNewestFirst(
    sources.map((source, index) => ({ hostId: source.hostId, items: workingCards(queries[index]?.data ?? []) })),
    (card) => card.updatedAt ?? card.lastActivityAt,
  );
  return {
    tickets,
    running: tickets.filter(({ item }) => isWorking(item)).length,
    loading: queries.some((query) => query.data === undefined && !query.error),
    refreshing: queries.some((query) => query.isRefetching),
    errors: queries.flatMap((query, index) => (query.error ? [{ hostId: sources[index].hostId, message: query.error.message }] : [])),
    refetch: () => queries.forEach((query) => void query.refetch()),
  };
}
