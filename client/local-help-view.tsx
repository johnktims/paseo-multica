// The "how local agents use this" sections of Settings → Plugins → Multica (client/local-help.ts
// holds the words): one on Connections for the agent tools, one on Notifications for the routing.
// Each opens behind a Show/Hide row so the screens stay short.
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import type { PushPrefs } from "../shared/contracts";
import { LOCAL_ROUTES, LOCAL_TOOLS, LOCAL_TOOLS_SCOPE, localScopeText, routeState, ROUTING_NOTES, type LocalScope } from "./local-help";

function Disclosure({ testID, label, hint, open, onToggle }: { testID: string; label: string; hint: string; open: boolean; onToggle(): void }) {
  return <SettingsAction testID={testID} label={label} hint={hint} actionLabel={open ? "Hide" : "Show"} onPress={onToggle} />;
}

export function LocalToolsSection({ scope, reason, onRetry }: { scope: LocalScope; reason: string | null; onRetry(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <SettingsSection title="Local agent tools">
      <SettingsCard testID="multica-local-tools">
        <SettingsRow testID="multica-local-tools-state" label="On this host" hint={localScopeText(scope, reason)} />
        {scope === "unknown" ? <SettingsAction testID="multica-local-tools-retry" label="Ask the host again" actionLabel="Check again" onPress={onRetry} /> : null}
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
  return (
    <SettingsSection title="Local agents">
      <SettingsCard testID="multica-push-routing">
        {LOCAL_ROUTES.map((route) => (
          <SettingsRow key={route.kind} testID={`multica-push-route-${route.kind}`} label={route.event} hint={routeState(prefs, route)} />
        ))}
        <Disclosure testID="multica-push-routing-more" label="How pushes reach you" hint="Origin, destination, what's never pushed and where to look instead." open={open} onToggle={() => setOpen(!open)} />
        {open ? ROUTING_NOTES.map((note) => <SettingsRow key={note.label} label={note.label} hint={note.hint} />) : null}
      </SettingsCard>
    </SettingsSection>
  );
}
