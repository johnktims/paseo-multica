import type { PluginTheme } from "@getpaseo/plugin";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { adoptHandoff } from "./open-on";
import { usePriorityTickets } from "./priority-tickets";
import { useActiveTickets } from "./active-tickets";
import { useOutboxRuntime } from "./outbox-store";
import { noteOwnHost } from "./host-links";
import { HostsProvider, useShownHosts } from "./hosts";
import { ShortcutLayer } from "./shortcut-layer";
import { SourceProvider, type Source } from "./source";
import { PaseoNavProvider, type PaseoNavInput } from "./paseo-nav";
import { ChatHost, type ChatHostProps } from "./chat-host";
import { LinkOpenProvider } from "./link-chips";
import { justFlipped, noteLayout } from "./layout-flip";
import { FLIP_MOUNT_MS, homeId, screenMounted, screenUnmounted } from "./screen-top";

// Every surface of the plugin renders under this: the hosts the navigation shows, and the source
// its components read from. A screen that shows one record (a ticket, a PR) passes `source`, from
// its params (see recordSource): pushes and links name their host and connection, and the record
// stays there whatever the device picks later. Without `source` (the board, the navigation) the
// screen reads its own host with the connection chosen for it on this device. `pin` limits the
// navigation's hosts to one source (an inbox list opened from a connection's push). A screen (not
// the sidebar view) passes `keys`, its theme and layout, for the keyboard shortcuts it takes, and
// `paseo`, Paseo's navigation, for opening Paseo's workspaces, agents and terminals (paseo-nav.tsx).
// A screen passes `chat` too: the chat button and panel every screen has (chat-host.tsx, issue #105),
// opened on the host of the screen's record. `linkChips: false` keeps the chat without the chips (the
// phone's sidebar view, whose reader has never opened them).
export function ScreenRoot({ screenHost, source, pin, keys, paseo, chat, linkChips = true, children }: { screenHost: string; source?: Source; pin?: Source; keys?: { theme: PluginTheme; compact: boolean }; paseo?: PaseoNavInput; chat?: Omit<ChatHostProps, "viewHost">; linkChips?: boolean; children: ReactNode }) {
  // Before the children render, so their first calls reach this host (host-links.ts).
  noteOwnHost(screenHost);
  if (keys) noteLayout(keys.compact);
  // What another host's copy had loaded when it opened this screen (open-on.ts), before anything reads.
  const cache = useQueryClient();
  useState(() => adoptHandoff(screenHost, cache));
  // The comment outbox: loaded, saved and sending whatever screen is open (outbox-store.ts).
  useActiveTickets();
  usePriorityTickets();
  useOutboxRuntime(cache);
  // Which screen is on top, for a narrowing window (screen-top.ts): a screen, not the sidebar view.
  const screenKey = keys ? homeId(screenHost, chat?.params ?? {}) : null;
  useEffect(() => {
    if (!screenKey) return;
    screenMounted(screenKey, justFlipped(Date.now(), FLIP_MOUNT_MS));
    return () => screenUnmounted(screenKey, justFlipped(Date.now(), FLIP_MOUNT_MS));
  }, []);
  // Chips under text bodies open pull requests and tickets with the screen's openScreen (issue #126).
  const links = useMemo(() => (chat && linkChips ? { openScreen: chat.openScreen, screenHost, compact: chat.compact } : null), [chat?.openScreen, screenHost, chat?.compact, linkChips]);
  const body = (
    <LinkOpenProvider value={links}>
    <PaseoNavProvider input={paseo}>
      <ScreenSource screenHost={screenHost} source={source ?? pin}>
        {chat ? (
          <ChatHost {...chat} viewHost={(source ?? pin)?.hostId ?? null}>
            {children}
          </ChatHost>
        ) : (
          children
        )}
      </ScreenSource>
    </PaseoNavProvider>
    </LinkOpenProvider>
  );
  return (
    <HostsProvider screenHost={screenHost} pin={pin}>
      {keys ? (
        <ShortcutLayer theme={keys.theme} compact={keys.compact}>
          {body}
        </ShortcutLayer>
      ) : (
        body
      )}
    </HostsProvider>
  );
}

function ScreenSource({ screenHost, source, children }: { screenHost: string; source?: Source; children: ReactNode }) {
  const hosts = useShownHosts();
  return <SourceProvider source={source ?? hosts.sourceFor(screenHost)}>{children}</SourceProvider>;
}
