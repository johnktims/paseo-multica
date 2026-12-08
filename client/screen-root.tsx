import { useEffect, type ReactNode } from "react";
import { noteOwnHost } from "./host-links";
import { HostsProvider, useShownHosts } from "./hosts";
import { SourceProvider, type Source } from "./source";

// Every surface of the plugin renders under this: the hosts the navigation shows, and the source
// its components read from. A screen that shows one record (a ticket, a PR) passes `source`, from
// its params (see recordSource): pushes and links name their host and connection, and the record
// stays there whatever the device picks later. Without `source` (the board, the navigation) the
// screen reads its own host with the connection chosen for it on this device. `pin` limits the
// navigation's hosts to one source (an inbox list opened from a connection's push).
export function ScreenRoot({ screenHost, source, pin, children }: { screenHost: string; source?: Source; pin?: Source; children: ReactNode }) {
  useEffect(() => noteOwnHost(screenHost), [screenHost]);
  return (
    <HostsProvider screenHost={screenHost} pin={pin}>
      <ScreenSource screenHost={screenHost} source={source ?? pin}>
        {children}
      </ScreenSource>
    </HostsProvider>
  );
}

function ScreenSource({ screenHost, source, children }: { screenHost: string; source?: Source; children: ReactNode }) {
  const hosts = useShownHosts();
  return <SourceProvider source={source ?? hosts.sourceFor(screenHost)}>{children}</SourceProvider>;
}
