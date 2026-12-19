import type { PluginTheme } from "@getpaseo/plugin";
import { useShownHosts } from "./hosts";
import { SourceProvider, sourceKey, type Source } from "./source";
import { CreateTicketDialog } from "./create-ticket";
import { closeNewIssue, openNewIssue, useNewIssueOpen } from "./new-issue-draft";
import { parseSourceKey } from "./source-key";

// The navigation and standalone Inbox screens share the same form and draft.
export function useScreenCreate(theme: PluginTheme, compact: boolean, onCreated: (source: Source, issueId: string) => void) {
  const { board } = useShownHosts();
  const creatingOpen = useNewIssueOpen<{ source: string }>("screen");
  const creating = creatingOpen ? parseSourceKey(creatingOpen.meta.source) : null;

  function newIssue() {
    openNewIssue("screen", "screen", { source: sourceKey(board) });
  }

  const dialogs = creating && creatingOpen && (
    <SourceProvider source={creating}>
      <CreateTicketDialog
        theme={theme}
        compact={compact}
        open
        slot={creatingOpen.slot}
        restored={creatingOpen.restored}
        project={null}
        origin={null}
        onClose={() => closeNewIssue("screen")}
        onCreated={(issueId, source) => onCreated(source, issueId)}
      />
    </SourceProvider>
  );
  return { newIssue, dialogs };
}
