// The "how local agents use this" sections of Settings → Plugins → Multica (client/local-help.ts
// holds the words): one on Connections for the agent tools, one on Notifications for the routing.
// Each opens behind a Show/Hide row so the screens stay short.
import { useRpc } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { connectionsRpc, DEFAULT_CONNECTION_ID, localSupportRpc, type PushPrefs } from "../shared/contracts";
import { LOCAL_ROUTES, LOCAL_TOOLS, LOCAL_TOOLS_SCOPE, localPushText, localScope, localScopeText, localWorks, routeState, ROUTING_NOTES, type Answer, type ConnectionFacts, type LocalScope, type Support } from "./local-help";

// What this host says about local tickets: Paseo's support and the connection list, asked together
// and kept apart, so one failing shows "unknown" (with Check again) whatever the other says.
// `reload` asks both again; `answers` counts finished rounds, for a screen that keeps its own copy.
export function useLocalHost() {
  const localSupport = useRpc(localSupportRpc);
  const listConnections = useRpc(connectionsRpc);
  const [support, setSupport] = useState<Answer<Support>>("checking");
  const [list, setList] = useState<Answer<ConnectionFacts & { defaultName: string | null }>>("checking");
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setSupport("checking");
    setList("checking");
    localSupport({})
      .then((answer) => current && setSupport(answer))
      .catch(() => current && setSupport("unknown"));
    listConnections({})
      .then((items) => {
        if (!current) return;
        const main = items.find((item) => item.id === DEFAULT_CONNECTION_ID);
        setList({ defaultLocal: main?.local === true, anyLocal: items.some((item) => item.local === true), defaultName: main?.label ?? null });
      })
      .catch(() => current && setList("unknown"));
    return () => {
      current = false;
    };
  }, [round]);
  return { support, list, reload: () => setRound((count) => count + 1) };
}

function Disclosure({ testID, label, hint, open, onToggle }: { testID: string; label: string; hint: string; open: boolean; onToggle(): void }) {
  return <SettingsAction testID={testID} label={label} hint={hint} actionLabel={open ? "Hide" : "Show"} onPress={onToggle} />;
}

function Retry({ testID, onPress }: { testID: string; onPress(): void }) {
  return <SettingsAction testID={testID} label="Ask the host again" actionLabel="Check again" onPress={onPress} />;
}

export function LocalToolsSection({ scope, reason, onRetry }: { scope: LocalScope; reason: string | null; onRetry(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <SettingsSection title="Local agent tools">
      <SettingsCard testID="multica-local-tools">
        <SettingsRow testID="multica-local-tools-state" label="On this host" hint={localScopeText(scope, reason)} />
        {scope === "unknown" ? <Retry testID="multica-local-tools-retry" onPress={onRetry} /> : null}
        <Disclosure testID="multica-local-tools-more" label="What agents can do" hint="Three tools for the ticket an agent works on." open={open} onToggle={() => setOpen(!open)} />
        {open ? (
          <>
            {LOCAL_TOOLS.map((tool) => (
              <SettingsRow key={tool.label} label={tool.label} hint={tool.hint} />
            ))}
            <SettingsRow testID="multica-local-tools-scope" label="Which agents" hint={LOCAL_TOOLS_SCOPE} />
          </>
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}

export function LocalRoutingSection({ prefs }: { prefs: PushPrefs }) {
  const [open, setOpen] = useState(false);
  const host = useLocalHost();
  const scope = localScope(host.support, host.list);
  const reason = typeof host.support === "object" ? host.support.reason : null;
  const blocked = localPushText(scope, reason);
  return (
    <SettingsSection title="Local agents">
      <SettingsCard testID="multica-push-routing">
        {blocked ? <SettingsRow testID="multica-push-routing-state" label="On this host" hint={blocked} /> : null}
        {scope === "unknown" ? <Retry testID="multica-push-routing-retry" onPress={host.reload} /> : null}
        {localWorks(scope)
          ? LOCAL_ROUTES.map((route) => <SettingsRow key={route.kind} testID={`multica-push-route-${route.kind}`} label={route.event} hint={routeState(prefs, route)} />)
          : null}
        <Disclosure testID="multica-push-routing-more" label="How pushes reach you" hint="Origin, destination, what's never pushed and where to look instead." open={open} onToggle={() => setOpen(!open)} />
        {open ? ROUTING_NOTES.map((note) => <SettingsRow key={note.label} label={note.label} hint={note.hint} />) : null}
      </SettingsCard>
    </SettingsSection>
  );
}
