import { useEffect, type ReactNode } from "react";
import { noteOwnHost } from "./host-links";
import { HostsProvider } from "./hosts";
import { SourceProvider } from "./source";

// Every surface of the plugin renders under this: the hosts the navigation shows, and the source
// its components read from (a ticket's host when the screen params name one, else the screen's).
export function ScreenRoot({ screenHost, sourceHost, children }: { screenHost: string; sourceHost?: string; children: ReactNode }) {
  useEffect(() => noteOwnHost(screenHost), [screenHost]);
  return (
    <HostsProvider screenHost={screenHost}>
      <SourceProvider source={{ hostId: sourceHost || screenHost }}>{children}</SourceProvider>
    </HostsProvider>
  );
}
