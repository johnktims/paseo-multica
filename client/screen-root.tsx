import { useEffect, type ReactNode } from "react";
import { noteOwnHost } from "./host-links";
import { HostsProvider, useShownHosts } from "./hosts";
import { SourceProvider } from "./source";

// Every surface of the plugin renders under this: the hosts the navigation shows, and the source
// its components read from. Screen params can name a ticket's host and connection (`host`,
// `connection`); a host without a connection means its default one (pushes and older links). With
// no host the screen reads its own host, with the connection chosen for it on this device.
export function ScreenRoot({ screenHost, sourceHost, sourceConnection, children }: { screenHost: string; sourceHost?: string; sourceConnection?: string; children: ReactNode }) {
  useEffect(() => noteOwnHost(screenHost), [screenHost]);
  return (
    <HostsProvider screenHost={screenHost}>
      <ScreenSource screenHost={screenHost} sourceHost={sourceHost} sourceConnection={sourceConnection}>
        {children}
      </ScreenSource>
    </HostsProvider>
  );
}

function ScreenSource({ screenHost, sourceHost, sourceConnection, children }: { screenHost: string; sourceHost?: string; sourceConnection?: string; children: ReactNode }) {
  const hosts = useShownHosts();
  const source = sourceHost ? { hostId: sourceHost, connection: sourceConnection || null } : hosts.sourceFor(screenHost);
  return <SourceProvider source={source}>{children}</SourceProvider>;
}
