// Pull to refresh that shows its spinner only for a pull. Screens refetch in the background all the
// time (live updates, polling); tying the spinner to the query's own "refetching" flag made it drop
// in and push the list down every few seconds.
import { useCallback, useRef, useState } from "react";

// Longest the spinner stays if a refetch never settles.
const MAX_MS = 15_000;

export function usePullRefresh(refetch: () => unknown): { refreshing: boolean; onRefresh: () => void } {
  const [refreshing, setRefreshing] = useState(false);
  const run = useRef(0);
  const onRefresh = useCallback(() => {
    const id = ++run.current;
    setRefreshing(true);
    const done = () => {
      if (run.current === id) setRefreshing(false);
    };
    const timer = setTimeout(done, MAX_MS);
    void Promise.resolve()
      .then(refetch)
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(timer);
        done();
      });
  }, [refetch]);
  return { refreshing, onRefresh };
}
