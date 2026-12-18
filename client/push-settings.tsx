import { useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { ALL_PUSH_KINDS, DEFAULT_PUSH_KINDS, PUSH_KINDS, pushSettings, type PushKind, type PushPrefs } from "../shared/contracts";
import { LocalRoutingSection } from "./local-help-view";
import { font } from "./tokens";

const sameKinds = (a: PushKind[], b: PushKind[]) => a.length === b.length && b.every((kind) => a.includes(kind));

// Settings → Plugins → Multica: which new inbox items reach your phone. Stored on the host,
// since the host's watcher sends the pushes.
export function PushSettings() {
  const settings = useSettings(pushSettings);
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text style={{ ...font.body }}>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  const values: PushPrefs = ready?.values ?? { enabled: true, onlyNeedsMe: true, kinds: DEFAULT_PUSH_KINDS };
  const busy = !ready || settings.saving;
  const save = (next: PushPrefs) => {
    if (ready) void ready.save(next, ready.revision);
  };
  const toggle = (kind: PushKind, on: boolean) =>
    save({ ...values, kinds: on ? [...values.kinds.filter((k) => k !== kind), kind] : values.kinds.filter((k) => k !== kind) });
  return (
    <>
      <SettingsSection title="Phone notifications">
        <SettingsCard>
          <SettingsSwitch
            testID="multica-push-enabled"
            label="Notify me about new inbox items"
            hint="Sent while you're away from Paseo. If you're using Paseo on another device, it shows there instead. Covers every connection on this host, local ones included; with more than one, each title starts with the connection's name."
            value={values.enabled}
            disabled={busy}
            error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
            onValueChange={(enabled) => save({ ...values, enabled })}
          />
          <SettingsSwitch
            testID="multica-push-needs-me"
            label="Only what needs me"
            hint="Skip routine finished runs and agent updates on every device this host pushes to. Questions and failures still follow the switches below."
            value={values.onlyNeedsMe ?? true}
            disabled={busy || !values.enabled}
            onValueChange={(onlyNeedsMe) => save({ ...values, onlyNeedsMe })}
          />
        </SettingsCard>
        <SettingsCard>
          {PUSH_KINDS.map((kind) => (
            <SettingsSwitch
              key={kind.value}
              testID={`multica-push-${kind.value}`}
              label={kind.label}
              hint={"hint" in kind ? kind.hint : undefined}
              value={values.kinds.includes(kind.value)}
              disabled={busy || !values.enabled}
              onValueChange={(on) => toggle(kind.value, on)}
            />
          ))}
          <SettingsAction
            testID="multica-push-everything"
            label="Every new item"
            hint="Switch every kind on."
            actionLabel="Everything"
            disabled={busy || (values.enabled && sameKinds(values.kinds, ALL_PUSH_KINDS))}
            onPress={() => save({ ...values, enabled: true, kinds: ALL_PUSH_KINDS })}
          />
          <SettingsAction
            testID="multica-push-defaults"
            label="Defaults"
            hint="Mentions, comments from agents, assignments to you, failed runs and agents waiting on you."
            actionLabel="Reset"
            disabled={busy || (values.enabled && values.onlyNeedsMe && sameKinds(values.kinds, DEFAULT_PUSH_KINDS))}
            onPress={() => save({ enabled: true, onlyNeedsMe: true, kinds: DEFAULT_PUSH_KINDS })}
          />
        </SettingsCard>
      </SettingsSection>
      <LocalRoutingSection prefs={values} />
    </>
  );
}
