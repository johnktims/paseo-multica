import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useRpc, useKey, useSource, sourceParams } from "./source";
import { useIssuesLoader } from "./issues-query";
import { useOpener } from "./open-on";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { treeRpc } from "../shared/contracts";
import { parseSelection, projectIdsFor, selectionKey } from "./picker";
import { useLiveUpdates } from "./live";
import { QueueView } from "./queue-view";
import { TicketScreen } from "./ticket-screen";
import { useViewPrefs } from "./view-prefs";
import { font, space } from "./tokens";
import { paletteOf } from "./palette";

export const INBOX_LIST_SCOPE = "inbox-list";
export { INBOX_TICKET_SCOPE } from "./screen-title";

interface TicketQueueProps {
  theme: PluginTheme;
  compact: boolean;
  scope: string | undefined;
  issueId: string | undefined;
  // The ticket key the host already shows in its title.
  hostKey?: string;
  openScreen(input: PluginOpenScreenInput): void;
  // On its own wide screen, the ticket page gets a back button to the board.
  backToBoard?: boolean;
  // A comment to scroll to and tint (a link to it, issue #127).
  highlightCommentId?: string;
  forceLatest?: boolean;
}

export function TicketQueue(props: TicketQueueProps) {
  useLiveUpdates();
  return <TicketQueueBody {...props} />;
}

function TicketQueueBody({ theme, compact, scope, issueId, hostKey, openScreen, backToBoard, highlightCommentId, forceLatest }: TicketQueueProps) {
  const source = useSource();
  const opener = useOpener(openScreen);
  const qk = useKey();
  const params = { scope, issueId };
  const layout = { compact };
  const selection = parseSelection(params.scope);
  const getTree = useRpc(treeRpc);
  const getIssues = useIssuesLoader();

  const prefs = useViewPrefs();
  // The board just loaded this data before pushing a phone ticket. Reuse it on mount
  // while still fetching on a cold link and observing live invalidations.
  const staleTime = compact && issueId ? 30_000 : undefined;
  const tree = useQuery({ queryKey: qk("tree"), queryFn: () => getTree({}), staleTime });
  const projectIds = tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: qk("issues", selectionKey(selection)),
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: projectIds !== undefined,
    staleTime,
  });
  // An explicit ticket link opens the full ticket page.
  if (params.issueId) {
    return (
      <TicketScreen
        key={params.issueId}
        theme={theme}
        compact={layout.compact}
        forceLatest={forceLatest}
        issueId={params.issueId}
        hostKey={hostKey}
        {...(highlightCommentId ? { highlightCommentId } : {})}
        issues={issues.data}
        onBack={backToBoard ? () => opener.open(opener.here, { screenId: "board", params: { section: "board" } }) : undefined}
        openScreen={openScreen}
      />
    );
  }

  const list = issues.data;
  const error = tree.error ?? issues.error;
  const initialIssueId = list?.[0]?.id ?? "";

  if (list && prefs.ready && initialIssueId) {
    return (
      <QueueView
        theme={theme}
        issues={list}
        initialIssueId={initialIssueId}
        compact={layout.compact}
        onRefresh={() => issues.refetch()}
        onOpenPr={(repo, number, issueId) => opener.open(source.hostId, { screenId: "pr", params: { repo, number: String(number), issueId, from: "ticket", ...sourceParams(source) } })}
      />
    );
  }

  return (
    <View style={{ flex: 1, padding: layout.compact ? space[3] : space[6], gap: space[3], backgroundColor: paletteOf(theme).page }}>
      {error && <Text style={{ ...font.body, color: paletteOf(theme).danger }}>{error.message}</Text>}
      {list && list.length === 0 ? <Text style={{ ...font.body, color: paletteOf(theme).textMuted }}>No tickets here.</Text> : !error && <Loading />}
    </View>
  );
}
