import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { INBOX_SNOOZES } from "../shared/contracts";
import { useInboxActions, useInboxRows, type TicketRef, type Until } from "./inbox-data";
import { nextAfter, rowKey } from "./inbox-list";
import { useShownHosts } from "./hosts";
import { RapidBanner, RapidBar, useRapid } from "./rapid-view";
import { SourceProvider, sourceOf, sourceParams } from "./source";
import { useOpener } from "./open-on";
import { TicketPage } from "./ticket-page";
import { KeyHint, useShortcut, useShortcutScope } from "./shortcut-runtime";

interface InboxTicketProps {
  theme: PluginTheme;
  compact: boolean;
  ticket: TicketRef;
  // Called with the ticket to show next (perhaps on another host), or null when the inbox has
  // nothing left to show.
  onSelect(ticket: TicketRef | null): void;
  openScreen(input: PluginOpenScreenInput): void;
  // The ticket key the host shows in its title (a phone); see TicketPage.
  hostKey?: string;
}

// An open inbox ticket: the ticket itself with Snooze, Archive and a menu above it. Archiving or
// snoozing moves on to the next row; with rapid review's "Jump to next" on, it goes to the next
// ticket needing you instead (unread inbox first), with Undo and Stay.
export function InboxTicket(props: InboxTicketProps) {
  return (
    <SourceProvider source={sourceOf(props.ticket)}>
      <InboxTicketBody {...props} />
    </SourceProvider>
  );
}

function InboxTicketBody({ theme, compact, ticket, onSelect, openScreen, hostKey }: InboxTicketProps) {
  const source = sourceOf(ticket);
  const { issueId } = ticket;
  const { colors } = theme;
  const [panel, setPanel] = useState<"snooze" | "more" | null>(null);
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  const { rows } = useInboxRows("inbox", hosts.shown);
  const { act, undo } = useInboxActions();
  const key = rowKey(source.hostId, issueId, source.connection);
  const row = rows.find((candidate) => candidate.key === key);
  const rapid = useRapid({
    currentId: issueId,
    jump: (target) => onSelect({ ...target.source, issueId: target.issueId, ...(target.identifier ? { identifier: target.identifier } : {}) }),
    openBoard: opener.openBoard,
  });

  function leave(change: "archive" | "snooze", until: Until | null = null) {
    if (!row) return;
    if (rapid.on) {
      const gone = row;
      act(gone, change, until);
      setPanel(null);
      rapid.handedBack(change === "archive" ? `Archived ${gone.identifier}.` : `Snoozed ${gone.identifier}.`, () => act(gone, change === "archive" ? "unarchive" : "unsnooze"));
      return;
    }
    const next = nextAfter(rows, key, (candidate) => candidate.key);
    act(row, change, until);
    if (next?.unread) act(next, "read");
    setPanel(null);
    onSelect(next ? { ...sourceOf(next), issueId: next.issueId, identifier: next.identifier } : null);
  }

  // Keyboard: E archives, H opens the snooze times, U marks read or unread; Z first undoes what Jump
  // to next is waiting on. On a phone this screen also takes J / K (the next and previous rows) and
  // Z; on wide layouts the list beside it does.
  const scope = useShortcutScope("inbox");
  const moveTo = (by: number) => {
    const at = rows.findIndex((candidate) => candidate.key === key);
    const next = at < 0 ? rows[0] : rows[at + by];
    if (!next) return false;
    if (next.unread) act(next, "read");
    onSelect({ ...sourceOf(next), issueId: next.issueId, identifier: next.identifier });
  };
  useShortcut("inbox.archive", () => (row ? leave("archive") : false), { scope });
  useShortcut("inbox.snooze", () => (row ? setPanel(panel === "snooze" ? null : "snooze") : false), { scope });
  useShortcut("inbox.unread", () => (row ? act(row, row.unread ? "read" : "unread", null, true) : false), { scope });
  useShortcut(
    "inbox.undo",
    () => {
      if (rapid.banner?.undo) return rapid.undo();
      if (!compact) return false;
      const back = undo();
      if (!back) return false;
      onSelect({ ...sourceOf(back), issueId: back.issueId, identifier: back.identifier });
    },
    { scope },
  );
  useShortcut("inbox.next", () => moveTo(1), { scope, enabled: compact });
  useShortcut("inbox.previous", () => moveTo(-1), { scope, enabled: compact });

  const button = (label: string, onPress: () => void, accessibilityLabel: string, active = false, shortcut?: string) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: active }}
      onPress={onPress}
      hitSlop={8}
      style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: active ? colors.surface2 : colors.surface1 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ color: colors.foreground, fontSize: 13 }}>{label}</Text>
        {shortcut ? <KeyHint action={shortcut} /> : null}
      </View>
    </Pressable>
  );

  // Snooze / Archive / … sit at the end of the ticket's own header bar; what they open goes under it.
  const actions = row ? (
    <>
      {button("Snooze", () => setPanel(panel === "snooze" ? null : "snooze"), "Snooze this ticket", panel === "snooze", "inbox.snooze")}
      {button("Archive", () => leave("archive"), "Archive this ticket", false, "inbox.archive")}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="More inbox actions"
        accessibilityState={{ expanded: panel === "more" }}
        onPress={() => setPanel(panel === "more" ? null : "more")}
        hitSlop={6}
        style={{ padding: 8, borderRadius: 6 }}
      >
        <Icon name="Ellipsis" size={18} color={colors.foregroundMuted} />
      </Pressable>
    </>
  ) : null;
  const actionsPanel =
    row && panel ? (
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end", paddingHorizontal: compact ? 12 : 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        {panel === "snooze"
          ? INBOX_SNOOZES.map((option) => button(option.label, () => leave("snooze", option.until), `Snooze for ${option.label}`))
          : button(
              "Mark unread",
              () => {
                act(row, "unread");
                setPanel(null);
              },
              "Mark this ticket unread",
              false,
              "inbox.unread",
            )}
      </View>
    ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <TicketPage
        key={key}
        theme={theme}
        compact={compact}
        issueId={issueId}
        hostKey={hostKey}
        highlightCommentId={row?.commentId ?? undefined}
        onOpenPr={(repo, number) => opener.open(source.hostId, { screenId: "pr", params: { repo, number: String(number), issueId, ...sourceParams(source) } })}
        onOpenIssue={(id, identifier) => opener.open(source.hostId, { screenId: "issue", params: { issueId: id, scope: "all", ...sourceParams(source), ...(identifier ? { identifier } : {}) } })}
        rapid={
          <>
            <RapidBar theme={theme} rapid={rapid} compact={compact} />
            <RapidBanner theme={theme} rapid={rapid} compact={compact} />
          </>
        }
        onCommentSent={() => rapid.handedBack("Sent to the agent.")}
        actions={actions}
        actionsPanel={actionsPanel}
      />
    </View>
  );
}
