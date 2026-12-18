// Settings → Plugins → Multica → Connections: the Multica instances this host can show, besides
// the CLI's own login. Stored on the host (its plugin runs the CLI with them); which one a device
// shows is chosen in the navigation and remembered per device.
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsRow, SettingsSection, SettingsSelect, type SettingsInputHandle } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Text } from "react-native";
import { connectionsRpc, connectionsSettings, DEFAULT_CONNECTION_ID, isLocalConnection, localSupportRpc, workspacesRpc, type Connection } from "../shared/contracts";
import { connectionsEdited } from "./connection-edits";
import { connectionHint, connectionIssue, localConnection, newConnection, PROFILE_DEFAULT, renameIssue } from "./connection-model";
import { localScope } from "./local-help";
import { LocalToolsSection } from "./local-help-view";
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
  // What the host said about local tickets, for the local tools' section; and whether the
  // connection list has answered (until then whether the default is local is unknown).
  const [support, setSupport] = useState<{ available: boolean; reason: string | null } | "checking" | "unknown">("checking");
  const [defaultKnown, setDefaultKnown] = useState(false);
  // The default connection's name as the switcher shows it ("Lumen": its workspace's, or the user's).
  const [defaultName, setDefaultName] = useState("Default");
  // Which connection is open for editing ("default" or a saved id), what is typed in its Name box,
  // and which one's Remove is waiting for its confirmation.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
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

  // Asks the host again (Check again on the local tools' section).
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    let current = true;
    setSupport("checking");
    localSupport({})
      .then((answer) => {
        if (!current) return;
        setLocalAvailable(answer.available);
        setSupport(answer);
      })
      .catch(() => {
        if (!current) return;
        setLocalAvailable(false);
        setSupport("unknown");
      });
    listConnections({})
      .then((list) => {
        if (!current) return;
        const main = list.find((item) => item.id === DEFAULT_CONNECTION_ID);
        setDefaultLocal(main?.local === true);
        setDefaultKnown(true);
        if (main) setDefaultName(main.label);
      })
      .catch(() => current && setSupport("unknown"));
    return () => {
      current = false;
    };
  }, [checks]);

  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text style={{ ...font.body }}>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  const saved: Connection[] = ready?.values.connections ?? [];
  const names = new Map((workspaces ?? []).map((item) => [item.id, item.name]));

  function save(next: Connection[], defaultLabel: string | null | undefined = ready?.values.defaultLabel) {
    if (!ready) return;
    const { defaultLabel: _before, ...rest } = ready.values;
    // No key at all when there is no name (the settings reject an explicit undefined).
    void ready.save({ ...rest, connections: next, ...(defaultLabel ? { defaultLabel } : {}) }, ready.revision).then((done) => {
      if (!done) return;
      connectionsEdited();
      // The default's name follows the saved one at once; the server's list settles it.
      if (defaultLabel !== ready.values.defaultLabel) listConnections({}).then((list) => setDefaultName(list.find((item) => item.id === DEFAULT_CONNECTION_ID)?.label ?? "Default")).catch(() => {});
    });
  }

  function add() {
    const made = newConnection(label, profile, workspace, saved, undefined, [defaultName]);
    if (!made) return;
    save([...saved, made]);
    setLabel("");
    setProfile("");
    setWorkspace(PROFILE_DEFAULT);
    labelInput.current?.replaceText("");
    profileInput.current?.replaceText("");
  }

  function startEdit(id: string, name: string) {
    setEditing(id);
    setDraft(name);
    setConfirming(null);
  }

  function stopEdit() {
    setEditing(null);
    setConfirming(null);
  }

  const local = localConnection(saved);
  // Why Add is off, in the hint's words (the plain "Needs a name..." until something is typed).
  const addIssue = connectionIssue(label, profile, workspace, saved, [defaultName]);
  const canAdd = Boolean(ready && !settings.saving && !addIssue);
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
          {editing === DEFAULT_CONNECTION_ID ? (
            <ConnectionEditor
              key={DEFAULT_CONNECTION_ID}
              id={DEFAULT_CONNECTION_ID}
              name={defaultName}
              original={ready?.values.defaultLabel ?? ""}
              draft={draft}
              onDraft={setDraft}
              error={draft.trim() ? renameIssue(DEFAULT_CONNECTION_ID, draft, saved) : "A connection needs a name."}
              hint="The name the switcher shows for the default connection. Leave it empty to use its workspace's name."
              allowEmpty
              disabled={!ready || settings.saving}
              onSave={() => {
                save(saved, draft.trim());
                stopEdit();
              }}
              onDone={stopEdit}
            />
          ) : (
            <SettingsAction
              testID="multica-connection-default"
              label={defaultLocal && !ready?.values.defaultLabel ? "Default · Local (Paseo)" : defaultName}
              hint={defaultLocal ? "Multica isn't set up on this host, so the default connection shows this host's own Paseo workspaces as tickets." : "The default connection: the multica CLI's own login and default workspace."}
              actionLabel="Edit"
              disabled={!ready || settings.saving}
              onPress={() => startEdit(DEFAULT_CONNECTION_ID, ready?.values.defaultLabel ?? "")}
            />
          )}
          {saved.map((connection) =>
            editing === connection.id ? (
              <ConnectionEditor
                key={connection.id}
                id={connection.id}
                name={connection.label}
                original={connection.label}
                draft={draft}
                onDraft={setDraft}
                error={renameIssue(connection.id, draft, saved, [defaultName])}
                hint="Renames it in the switcher. Its profile and workspace stay as they are: to point at another instance, remove it and add a new connection."
                disabled={!ready || settings.saving}
                onSave={() => {
                  save(saved.map((item) => (item.id === connection.id ? { ...item, label: draft.trim() } : item)));
                  stopEdit();
                }}
                onDone={stopEdit}
                removal={{
                  confirming: confirming === connection.id,
                  onPress: () => {
                    if (confirming !== connection.id) return setConfirming(connection.id);
                    save(saved.filter((item) => item.id !== connection.id));
                    stopEdit();
                  },
                }}
              />
            ) : (
              <SettingsAction
                key={connection.id}
                testID={`multica-connection-${connection.id}`}
                label={connection.label}
                hint={connectionHint(connection, names)}
                actionLabel="Edit"
                disabled={!ready || settings.saving}
                onPress={() => startEdit(connection.id, connection.label)}
              />
            ),
          )}
        </SettingsCard>
      </SettingsSection>
      <LocalToolsSection
        scope={localScope(support, defaultKnown ? defaultLocal : null, saved.some(isLocalConnection))}
        reason={typeof support === "object" ? support.reason : null}
        onRetry={() => setChecks((count) => count + 1)}
      />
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
            <SettingsInput ref={labelInput} testID="multica-connection-label" label="Name" hint="How the switcher labels it." placeholder="e.g. Staging" onChangeText={setLabel} />
            <SettingsInput ref={profileInput} testID="multica-connection-profile" label="Profile" hint="A multica CLI profile; empty for the default login." placeholder="e.g. staging" onChangeText={setProfile} />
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
              hint={addIssue ?? "Adds it to the switcher."}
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

// A connection opened for editing: its name, Save, Remove (asks again before it removes) and Done.
// Saved connections only rename: another profile or workspace is another instance, so it is a new
// connection, and the old one's caches and per-device settings never point at it.
function ConnectionEditor({ id, name, original, draft, onDraft, error, hint, allowEmpty, disabled, onSave, onDone, removal }: {
  id: string;
  name: string;
  // What the name is now (empty: the default connection has no name of its own yet).
  original: string;
  draft: string;
  onDraft(text: string): void;
  error: string | null;
  hint: string;
  allowEmpty?: boolean;
  disabled: boolean;
  onSave(): void;
  onDone(): void;
  removal?: { confirming: boolean; onPress(): void };
}) {
  const unchanged = draft.trim() === original;
  const blocked = allowEmpty && !draft.trim() ? false : Boolean(error);
  return (
    <>
      <SettingsInput testID={`multica-connection-name-${id}`} label={`Name · ${name}`} hint={hint} placeholder={allowEmpty ? "The workspace's name" : undefined} initialValue={draft} onChangeText={onDraft} error={allowEmpty && !draft.trim() ? null : error} disabled={disabled} />
      <SettingsAction testID={`multica-connection-save-${id}`} label="Save name" hint={blocked ? (error ?? undefined) : unchanged ? "Change the name to save it." : undefined} actionLabel="Save" disabled={disabled || blocked || unchanged} onPress={onSave} />
      {removal ? (
        <SettingsAction
          testID={`multica-connection-remove-${id}`}
          label="Remove connection"
          hint={removal.confirming ? `Remove ${name} from this host? Devices showing it go back to the default connection. This can't be undone; add it again to get it back.` : "Stops showing it on this host."}
          actionLabel={removal.confirming ? "Confirm remove" : "Remove"}
          disabled={disabled}
          onPress={removal.onPress}
        />
      ) : null}
      <SettingsAction testID={`multica-connection-done-${id}`} label="Close the editor" actionLabel="Done" onPress={onDone} />
    </>
  );
}
