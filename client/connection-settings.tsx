// Settings → Plugins → Multica → Connections: the Multica instances this host can show, besides
// the CLI's own login. Stored on the host (its plugin runs the CLI with them); which one a device
// shows is chosen in the navigation and remembered per device.
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsRow, SettingsSection, SettingsSelect, type SettingsInputHandle } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Text } from "react-native";
import { connectionsRpc, connectionsSettings, DEFAULT_CONNECTION_ID, localSupportRpc, workspacesRpc, type Connection } from "../shared/contracts";
import { connectionsEdited } from "./connection-edits";
import { connectionHint, localConnection, newConnection, PROFILE_DEFAULT } from "./connection-model";
import { font } from "./tokens";

const LOOKUP_DELAY_MS = 600;

export function ConnectionSettings() {
  const settings = useSettings(connectionsSettings);
  const listWorkspaces = useRpc(workspacesRpc);
  const localSupport = useRpc(localSupportRpc);
  // Whether this host's Paseo lets the plugin read its workspaces and agents; the local option is
  // offered only then.
  const [localAvailable, setLocalAvailable] = useState(false);
  // On a host without Multica the default connection is already the local one.
  const listConnections = useRpc(connectionsRpc);
  const [defaultLocal, setDefaultLocal] = useState(false);
  const [label, setLabel] = useState("");
  const [profile, setProfile] = useState("");
  const [workspace, setWorkspace] = useState(PROFILE_DEFAULT);
  const [workspaces, setWorkspaces] = useState<{ id: string; name: string }[] | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const labelInput = useRef<SettingsInputHandle>(null);
  const profileInput = useRef<SettingsInputHandle>(null);

  // The workspaces the typed profile can open (the default login's when empty), shortly after typing stops.
  useEffect(() => {
    let current = true;
    setLookupError(null);
    const timer = setTimeout(() => {
      listWorkspaces({ profile: profile.trim() || null })
        .then((list) => current && setWorkspaces(list))
        .catch((error: Error) => {
          if (!current) return;
          setWorkspaces(null);
          setLookupError(error.message);
        });
    }, LOOKUP_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [profile]);

  useEffect(() => {
    let current = true;
    localSupport({})
      .then((support) => current && setLocalAvailable(support.available))
      .catch(() => current && setLocalAvailable(false));
    listConnections({})
      .then((list) => current && setDefaultLocal(list.some((item) => item.id === DEFAULT_CONNECTION_ID && item.local === true)))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text style={{ ...font.body }}>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  const saved: Connection[] = ready?.values.connections ?? [];
  const names = new Map((workspaces ?? []).map((item) => [item.id, item.name]));

  function save(next: Connection[]) {
    if (!ready) return;
    void ready.save({ ...ready.values, connections: next }, ready.revision).then((saved) => saved && connectionsEdited());
  }

  function add() {
    const made = newConnection(label, profile, workspace, saved);
    if (!made) return;
    save([...saved, made]);
    setLabel("");
    setProfile("");
    setWorkspace(PROFILE_DEFAULT);
    labelInput.current?.replaceText("");
    profileInput.current?.replaceText("");
  }

  const local = localConnection(saved);
  const canAdd = Boolean(ready && !settings.saving && newConnection(label, profile, workspace, saved));
  const workspaceOptions = [
    {
      label: profile.trim() ? "The profile's default" : "The default workspace",
      value: PROFILE_DEFAULT,
    },
    ...(workspaces ?? []).map((item) => ({ label: item.name, value: item.id })),
  ];

  return (
    <>
      <SettingsSection
        title="Connections"
        info="Each connection shows another Multica instance in the navigation: a CLI profile (multica --profile, logged in with multica login --profile <name>) and/or one of its workspaces. Hosts with more than one connection get a switcher under the host buttons; the choice is remembered per device."
      >
        <SettingsCard testID="multica-connections">
          <SettingsRow
            label={defaultLocal ? "Default · Local (Paseo)" : "Default"}
            hint={defaultLocal ? "Multica isn't set up on this host, so the default connection shows this host's own Paseo workspaces as tickets." : "The multica CLI's own login and default workspace."}
          />
          {saved.map((connection) => (
            <SettingsAction
              key={connection.id}
              testID={`multica-connection-${connection.id}`}
              label={connection.label}
              hint={connectionHint(connection, names)}
              actionLabel="Remove"
              disabled={!ready || settings.saving}
              onPress={() => save(saved.filter((item) => item.id !== connection.id))}
            />
          ))}
        </SettingsCard>
      </SettingsSection>
      {localAvailable && local && !defaultLocal ? (
        <SettingsSection title="Without Multica">
          <SettingsCard>
            <SettingsAction
              testID="multica-connection-local"
              label="Local (Paseo)"
              hint="This host's own Paseo workspaces as tickets and its agents as their conversations and runs."
              actionLabel="Add"
              disabled={!ready || settings.saving}
              onPress={() => save([...saved, local])}
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}
      {/* Without the multica CLI there is no Multica instance to add, only lookup errors. */}
      {defaultLocal ? null : (
        <SettingsSection title="Add a connection">
          <SettingsCard>
            <SettingsInput ref={labelInput} testID="multica-connection-label" label="Name" hint="How the switcher labels it." placeholder="Operations" onChangeText={setLabel} />
            <SettingsInput ref={profileInput} testID="multica-connection-profile" label="Profile" hint="A multica CLI profile; empty for the default login." placeholder="ops" onChangeText={setProfile} />
            <SettingsSelect
              testID="multica-connection-workspace"
              label="Workspace"
              hint={lookupError || workspaces ? undefined : "Looking up the workspaces…"}
              error={lookupError}
              value={workspace}
              options={workspaceOptions}
              onValueChange={setWorkspace}
            />
            <SettingsAction
              testID="multica-connection-add"
              label="Add connection"
              hint="Needs a name, and a profile or a workspace."
              error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
              actionLabel="Add"
              disabled={!canAdd}
              onPress={add}
            />
          </SettingsCard>
        </SettingsSection>
      )}
    </>
  );
}
