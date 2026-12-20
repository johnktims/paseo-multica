import type { PluginTheme } from "@getpaseo/plugin";
import { SourceProvider, sourceKey, useKey, useRpc, useSource, type Source } from "./source";
import { useShownHosts } from "./hosts";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Switch, Text, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardInHostSheet, TextInput } from "./keyboard";
import { KeyHint, useCompactKeys } from "./shortcut-runtime";
import { createIssueRpc, PRIORITIES, quickCreateRpc, statusesRpc, usableAgentsRpc } from "../shared/contracts";
import { useMe } from "./assignee-chips";
import { choiceLabel, groupChoices } from "./assignee-picker";
import { COLUMN_LABELS } from "./board";
import { StatusIcon } from "./status-icon";
import { agentStartNote, statusForColumn } from "./statuses";
import { Option, Options, PRIORITY_LABELS, ProjectOptions, useProjectsState } from "./field-editors";
import { HostPip } from "./host-tag";
import { linkProtocol } from "./host-links";
import { carryAssignee, carryByName, carryNote, defaultTarget, needsTargetField, targetOptions, type Carried, type TargetOption } from "./create-target";
import { showCreatedNotice } from "./created-notice";
import { ValueDropdown } from "./value-dropdown";
import { useIsLocal } from "./local";
import { updateViewSettings, useUpdateViewPrefs, useViewPrefs, useViewSettings } from "./view-prefs";
import { failureText } from "./outbox";
import { buttonBox, font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { EMPTY_FIELDS, readNewIssueFields, useNewIssueTarget, writeNewIssueFields, type NewIssueFields, type NewIssueFocus } from "./new-issue-draft";

type Mode = "agent" | "manual";

interface CreateTicketDialogProps {
  theme: PluginTheme;
  // Phone apps: the form scrolls on its own above a docked Create button, so the keyboard covers
  // neither. Phone browsers keep the host's scrolling body; the browser keeps inputs in view.
  compact: boolean;
  open: boolean;
  // Where what is typed is kept (new-issue-draft.ts), so it outlives this component: a rotation that
  // flips the layout draws the form again from it. One slot per place the form opens from.
  slot: string;
  // The form came back with an unsent draft in it: it says so, with Discard.
  restored?: boolean;
  project: { id: string; label: string } | null;
  // Set when a board column's + opened the form: the ticket starts in that column's first status.
  statusCategory?: string | null;
  // "Make this a ticket" from a chat (issue #100): opens on "Write it myself" with these filled in.
  prefill?: { title: string; description: string; assigneeId: string | null } | null;
  // The host the form was opened from (a board column's, a chat's); the form starts there.
  origin?: Source | null;
  // Whether the site can show a ticket of that host in place (else the notice with Open says where it went).
  opensHere?(source: Source): boolean;
  onClose(): void;
  onCreated(issueId: string, source: Source): void;
}

export function CreateTicketDialog({ theme, compact: compactLayout, open, slot, restored = false, project, origin, opensHere, statusCategory = null, prefill = null, onClose, onCreated }: CreateTicketDialogProps) {
  const source = useSource();
  const compact = compactLayout && Platform.OS !== "web";
  return (
    <Modal title="New ticket" open={open} onOpenChange={(next) => !next && onClose()}>
      <Modal.Content
        scrollable={!compact}
        contentContainerStyle={compact ? { padding: 0, gap: 0 } : undefined}
        style={{ backgroundColor: paletteOf(theme).dialog }}
      >
        {open && (
          <KeyboardInHostSheet>
            <CreateTicketTarget theme={theme} compact={compact} slot={slot} restored={restored} project={project} origin={origin === undefined ? source : origin} opensHere={opensHere} statusCategory={statusCategory} prefill={prefill} onClose={onClose} onCreated={onCreated} />
          </KeyboardInHostSheet>
        )}
      </Modal.Content>
    </Modal>
  );
}

// Where the ticket goes (issue #190): any host with the plugin and each of its connections, in the
// navigation or not. The form's fields don't depend on it, so the text stays when it changes; the
// parts that belong to a workspace load again for the new one.
function CreateTicketTarget({ theme, compact, slot, restored, project, origin, opensHere, statusCategory, prefill, onClose, onCreated }: Omit<CreateTicketDialogProps, "open" | "origin"> & { origin: Source | null }) {
  const hosts = useShownHosts();
  const last = useViewSettings().settings.lastCreateTarget;
  const options = targetOptions({ buttons: hosts.buttons, connections: (hostId) => hosts.connections(hostId), protocolOf: linkProtocol });
  const picked = useNewIssueTarget(slot);
  // Opened from somewhere (a column, a chat): that host. From the navigation: the one used last, else the board's.
  const preferred = last && options.some((option) => option.key === last && !option.disabled) ? last : sourceKey(hosts.board);
  const targetKey = (picked && options.find((option) => option.key === picked && !option.disabled)?.key) ?? defaultTarget(options, origin, preferred) ?? sourceKey(hosts.board);
  const target = options.find((option) => option.key === targetKey)?.source ?? hosts.board;
  const sameAsOrigin = origin !== null && targetKey === sourceKey(origin);
  return (
    <SourceProvider source={target}>
      <CreateTicketForm
        key={targetKey}
        theme={theme}
        compact={compact}
        slot={slot}
        restored={restored}
        project={sameAsOrigin ? project : null}
        statusCategory={statusCategory}
        prefill={sameAsOrigin ? prefill : prefill ? { ...prefill, assigneeId: null } : null}
        options={options}
        targetKey={targetKey}
        shown={hosts.shown.some((item) => sourceKey(item) === targetKey)}
        opensHere={opensHere ? opensHere(target) : true}
        onClose={onClose}
        onCreated={onCreated}
      />
    </SourceProvider>
  );
}

// The form's fields, kept in the store on every change (the state is only for drawing them).
function useFields(slot: string, initial: NewIssueFields) {
  const [fields, setFields] = useState<NewIssueFields>(() => ({ ...initial, ...readNewIssueFields(slot) }));
  const latest = useRef(fields);
  latest.current = fields;
  function patch(change: Partial<NewIssueFields>) {
    const next = { ...latest.current, ...change };
    latest.current = next;
    setFields(next);
    writeNewIssueFields(slot, next);
  }
  return [fields, patch, latest] as const;
}

interface FormProps extends Omit<CreateTicketDialogProps, "open" | "origin" | "opensHere" | "onCreated"> {
  options: TargetOption[];
  targetKey: string;
  // Whether the navigation shows the target, and whether this screen can open its ticket in place.
  shown: boolean;
  opensHere: boolean;
  onCreated(issueId: string, source: Source): void;
}

function CreateTicketForm({ theme, compact, slot, restored, project, statusCategory, prefill, options, targetKey, shown, opensHere, onClose, onCreated }: FormProps) {
  const hosts = useShownHosts();
  const target = useSource();
  const phone = useCompactKeys();
  const updateViewPrefs = useUpdateViewPrefs();
  const qk = useKey();
  const colors = paletteOf(theme);
  const toast = useToast();
  const queryClient = useQueryClient();
  const savedAgentId = useViewPrefs().prefs.quickCreateAgentId;
  const listAgents = useRpc(usableAgentsRpc);
  const agentsQuery = useQuery({ queryKey: qk("usable-agents"), queryFn: () => listAgents({}), staleTime: 5 * 60_000 });
  const agents = agentsQuery.data ?? [];
  // Quick Create can't take a status, so a column's + starts on "Write it myself". A local
  // connection has no Quick Create: you write the ticket, and picking an agent starts it.
  const local = useIsLocal();
  const [values, patch] = useFields(slot, { ...EMPTY_FIELDS, title: prefill?.title ?? "", description: prefill?.description ?? "" });
  const { prompt, title, description, priority, another } = values;
  const pickedMode: Mode = values.mode ?? (statusCategory || prefill ? "manual" : "agent");
  const [choosingAgent, setChoosingAgent] = useState(false);
  const setMode = (value: Mode) => {
    setChoosingAgent(false);
    patch({ mode: value });
  };
  const mode: Mode = local ? "manual" : pickedMode;
  const pickedAgentId = values.agentId ?? null;
  const setPickedAgentId = (value: string | null) => patch({ agentId: value });
  const setPrompt = (value: string) => patch({ prompt: value });
  const setTitle = (value: string) => patch({ title: value });
  const setDescription = (value: string) => patch({ description: value });
  // The box that had the cursor gets it back when the form is drawn again.
  const focusTarget: NewIssueFocus = mode === "agent" ? "prompt" : values.focus && values.focus !== "prompt" ? values.focus : "title";
  const focusing = (which: NewIssueFocus) => () => patch({ focus: which });
  const me = useMe();
  const agent =
    agents.find((candidate) => candidate.id === (pickedAgentId ?? savedAgentId)) ??
    agents.find((candidate) => me?.agentIds.includes(candidate.id)) ??
    agents[0];
  // Write it myself: the ticket's assignee and priority. The assignee starts as the agent last
  // picked under "Agent writes it", if any; picking "Unassigned" (null) is a choice of its own.
  const pickedAssignee = values.assignee !== undefined ? values.assignee : prefill ? prefill.assigneeId : undefined;
  const setPickedAssignee = (value: string | null) => patch({ assignee: value });
  const assigneeId = pickedAssignee === undefined ? (agents.find((candidate) => candidate.id === savedAgentId)?.id ?? null) : pickedAssignee;
  const assigneeChoice = agents.find((candidate) => candidate.id === assigneeId);
  const assigneeName = assigneeChoice ? choiceLabel(assigneeChoice) : null;
  // An agent assigned here starts at once unless the ticket starts in Backlog (issue #154).
  const startNote = agentStartNote(assigneeChoice?.name, statusCategory);
  const setPriority = (value: (typeof PRIORITIES)[number]) => patch({ priority: value });
  const [choosing, setChoosing] = useState<"assignee" | "priority" | null>(null);
  const setAnother = (value: boolean) => patch({ another: value });
  const [lastCreated, setLastCreated] = useState<{ id: string; identifier: string } | null>(null);
  const titleRef = useRef<{ focus?(): void; setSelection?(start: number, end: number): void; setSelectionRange?(start: number, end: number): void } | null>(null);
  // A title given in advance (Make this a ticket) shows from its start, not scrolled to its end
  // where the focus leaves the cursor.
  useEffect(() => {
    if (!prefill?.title) return;
    const timer = setTimeout(() => (titleRef.current?.setSelection ?? titleRef.current?.setSelectionRange)?.call(titleRef.current, 0, 0), 50);
    return () => clearTimeout(timer);
  }, []);
  const projectId = values.projectId !== undefined ? values.projectId : (project?.id ?? null);
  const setProjectId = (value: string | null) => patch({ projectId: value });
  const [choosingProject, setChoosingProject] = useState(false);
  const projectsState = useProjectsState();
  const projectTitle = projectsState.projects.find((candidate) => candidate.id === projectId)?.title ?? (projectId === project?.id ? project?.label : undefined);
  // Where the ticket goes, and the field that changes it (issue #190).
  const optionLabel = (option: TargetOption) => (option.connectionLabel ? `${option.hostLabel} · ${option.connectionLabel}` : option.hostLabel);
  const targetOption = options.find((option) => option.key === targetKey);
  const targetLabel = targetOption ? optionLabel(targetOption) : hosts.label(target.hostId);
  const [choosingHost, setChoosingHost] = useState(false);
  function pickTarget(next: TargetOption) {
    setChoosingHost(false);
    if (next.key === targetKey || next.disabled) return;
    setChoosingAgent(false);
    // The text, mode and priority stay; what belongs to the workspace is looked up by name in the new one.
    patch({
      target: next.key,
      carry: values.carry ?? {
        project: projectId ? (projectTitle ?? null) : null,
        assignee: assigneeChoice ?? null,
        agent: values.agentId ? (agent ?? null) : null,
      },
      projectId: null,
      assignee: null,
      agentId: null,
      note: undefined,
    });
  }
  const agentsLoaded = agentsQuery.isSuccess || agentsQuery.isError;
  useEffect(() => {
    const carry = values.carry;
    if (!carry || !projectsState.loaded || !agentsLoaded) return;
    const cleared: Carried[] = [];
    const change: Partial<NewIssueFields> = { carry: undefined };
    if (carry.project) {
      const id = carryByName(carry.project, projectsState.projects.map((item) => ({ id: item.id, name: item.title })));
      if (id) change.projectId = id;
      else cleared.push({ field: "project", name: carry.project });
    }
    if (carry.assignee) {
      const id = carryAssignee(carry.assignee, agents);
      if (id) change.assignee = id;
      else cleared.push({ field: "assignee", name: carry.assignee.group ? `${carry.assignee.group} · ${carry.assignee.name}` : carry.assignee.name });
    }
    if (carry.agent) {
      const id = carryAssignee(carry.agent, agents);
      if (id) change.agentId = id;
      else cleared.push({ field: "agent", name: carry.agent.group ? `${carry.agent.group} · ${carry.agent.name}` : carry.agent.name });
    }
    const note = carryNote(targetLabel, cleared);
    if (note) change.note = note;
    patch(change);
  }, [values.carry, projectsState.loaded, agentsLoaded]);

  const quickCreate = useRpc(quickCreateRpc);
  const createIssue = useRpc(createIssueRpc);
  const listStatuses = useRpc(statusesRpc);
  const send = useMutation({
    mutationFn: async () => {
      if (mode === "manual") {
        const status = statusCategory
          ? statusForColumn(
              await queryClient.fetchQuery({
                queryKey: qk("statuses", projectId),
                queryFn: () => listStatuses({ projectId }),
                staleTime: 5 * 60_000,
              }),
              statusCategory,
            )
          : null;
        const created = await createIssue({ title, description, projectId, status, assigneeId, priority: priority as (typeof PRIORITIES)[number] });
        // On a local connection the agent and model picked here are the next ticket's default.
        if (local && assigneeId) updateViewPrefs({ quickCreateAgentId: assigneeId });
        return created;
      }
      await quickCreate({ agentId: agent!.id, prompt, projectId });
      updateViewPrefs({ quickCreateAgentId: agent!.id });
      return null;
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: qk() });
      updateViewSettings((current) => (current.lastCreateTarget === targetKey ? current : { ...current, lastCreateTarget: targetKey }));
      const where = options.length > 1 ? ` on ${targetLabel}` : "";
      if (created && another) {
        // Stay open for the next one: the project, assignee and priority carry over, the text does not.
        toast.show(`Created ${created.identifier}${where}.`, { variant: "success" });
        setLastCreated(created);
        patch({ title: "", description: "", focus: "title" });
        setTimeout(() => titleRef.current?.focus?.(), 0);
        return;
      }
      // Sent: nothing is left to offer back.
      writeNewIssueFields(slot, null);
      onClose();
      if (created) {
        // A host the navigation doesn't show (or this screen can't open) is not shown to you: a notice says
        // where the ticket is, with Open, and the screen stays where it is.
        if (shown && opensHere) {
          toast.show(`Created ${created.identifier}${where}.`, { variant: "success" });
          onCreated(created.id, target);
        } else showCreatedNotice({ identifier: created.identifier, issueId: created.id, source: sourceKey(target), where: targetLabel });
      } else {
        toast.show(`${agent!.name} is writing the ticket${where}. It will show up in its inbox.`, { variant: "success" });
      }
    },
    onError: (failure: Error) => toast.error(`Couldn't create the ticket: ${failureText(failure.message)}`),
  });
  // A local ticket is a workspace in one of the host's projects, so it needs one.
  const needsProject = local && !projectId;
  const ready = mode === "manual" ? title.trim().length > 0 && !needsProject : Boolean(agent) && prompt.trim().length > 0;
  const canSubmit = ready && !values.carry && !send.isPending;

  const inputStyle = {
    color: colors.text,
    ...font.body,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: space[2.5],
    paddingVertical: space[2],
    backgroundColor: colors.surface,
  };

  function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress(): void }) {
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        aria-checked={selected}
        onPress={onPress}
        style={{
          height: heights.button,
          justifyContent: "center",
          paddingHorizontal: space[2.5],
          borderRadius: radii.full,
          borderWidth: 1,
          borderColor: selected ? colors.primary : colors.border,
          backgroundColor: selected ? colors.primary : colors.surface,
        }}
      >
        <Text style={{ ...font.body, color: selected ? colors.primaryText : colors.text }}>{label}</Text>
      </Pressable>
    );
  }

  const hostRow = needsTargetField(options) ? (
    <>
      <View style={{ flexDirection: "row" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose host"
          accessibilityState={{ expanded: choosingHost }}
          onPress={() => setChoosingHost(!choosingHost)}
          hitSlop={4}
          style={({ pressed }) => ({ flex: 1, flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.md, borderWidth: 1, borderColor: choosingHost ? colors.selectedBorder : colors.border, backgroundColor: pressed ? colors.pressed : colors.surface })}
        >
          <HostPip color={hosts.tint(target.hostId, theme)} size={8} />
          <Text numberOfLines={1} style={{ ...font.body, flexShrink: 1, color: colors.text }}>{targetOption?.hostLabel ?? hosts.hostName(target.hostId)}</Text>
          {targetOption?.connectionLabel ? <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.textMuted }}>{`· ${targetOption.connectionLabel}`}</Text> : <View style={{ flex: 1 }} />}
          <Icon name={choosingHost ? "ChevronUp" : "ChevronDown"} size={iconSize.md} color={colors.textMuted} />
        </Pressable>
      </View>
      {choosingHost && (
        <View accessibilityRole="menu" accessibilityLabel="Hosts" style={{ gap: space[0.5] }}>
          {options.map((option) => (
            <Pressable
              key={option.key}
              accessibilityRole="menuitem"
              accessibilityLabel={`Create on ${optionLabel(option)}`}
              accessibilityState={{ selected: option.key === targetKey, disabled: option.disabled }}
              disabled={option.disabled}
              onPress={() => pickTarget(option)}
              style={({ pressed }) => ({ gap: 2, paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.md, opacity: option.disabled ? 0.6 : 1, backgroundColor: option.key === targetKey ? colors.selected : pressed ? colors.pressed : "transparent" })}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
                <HostPip color={hosts.tint(option.source.hostId, theme)} size={8} hollow={option.disabled} />
                <Text numberOfLines={1} style={{ ...font.body, color: colors.text }}>{option.hostLabel}</Text>
                {option.connectionLabel ? <Text numberOfLines={1} style={{ ...font.body, color: colors.textMuted }}>{`· ${option.connectionLabel}`}</Text> : null}
              </View>
              {option.reason ? <Text style={{ ...font.caption, color: colors.textMuted }}>{option.reason}</Text> : option.older ? <Text style={{ ...font.caption, color: colors.textMuted }}>An older plugin: its default Multica only.</Text> : null}
            </Pressable>
          ))}
        </View>
      )}
      {values.note && !choosingHost ? <Text accessibilityLabel="Not carried over" style={{ ...font.caption, color: colors.textMuted }}>{values.note}</Text> : null}
    </>
  ) : null;

  const fields = (
    <>
      {hostRow}
      {!local && (
        <View style={{ flexDirection: "row", gap: space[1.5] }}>
          <Chip label="Agent writes it" selected={mode === "agent"} onPress={() => setMode("agent")} />
          <Chip label="Write it myself" selected={mode === "manual"} onPress={() => setMode("manual")} />
        </View>
      )}
      <View style={{ flexDirection: "row" }}>
        <ValueDropdown
          theme={theme}
          icon="Folder"
          accessibilityLabel="Choose project"
          value={projectId ? (projectTitle ?? "Project") : "No project"}
          open={choosingProject}
          onPress={() => setChoosingProject(!choosingProject)}
        />
      </View>
      {needsProject && !choosingProject && <Text style={{ color: colors.textMuted, ...font.caption }}>Pick a project: the ticket gets a workspace in it.</Text>}
      {choosingProject && (
        <ProjectOptions
          theme={theme}
          selectedId={projectId}
          onPick={(picked) => {
            setProjectId(picked);
            setChoosingProject(false);
          }}
        />
      )}
      {mode === "manual" && statusCategory && (
        <View accessibilityLabel={`Status ${COLUMN_LABELS[statusCategory] ?? statusCategory}`} style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          <Text style={{ ...font.body, color: colors.textMuted }}>Status</Text>
          <StatusIcon theme={theme} category={statusCategory} />
          <Text style={{ ...font.body, color: colors.text }}>{COLUMN_LABELS[statusCategory] ?? statusCategory}</Text>
        </View>
      )}
      {mode === "agent" ? (
        <>
          {phone && agent ? (
            <>
              <View style={{ flexDirection: "row" }}>
                <ValueDropdown theme={theme} icon="Bot" accessibilityLabel="Choose agent" value={choiceLabel(agent)} open={choosingAgent} compact onPress={() => setChoosingAgent(!choosingAgent)} />
              </View>
              {choosingAgent && (
                <Options>
                  {agents.map((candidate) => (
                    <Option key={candidate.id} theme={theme} label={choiceLabel(candidate)} selected={candidate.id === agent.id} compact onPress={() => {
                      setPickedAgentId(candidate.id);
                      setChoosingAgent(false);
                    }} />
                  ))}
                </Options>
              )}
            </>
          ) : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
              {agents.map((candidate) => (
                <Chip key={candidate.id} label={candidate.name} selected={candidate.id === agent?.id} onPress={() => setPickedAgentId(candidate.id)} />
              ))}
            </View>
          )}
          <TextInput
            accessibilityLabel="What the ticket is about"
            placeholder="What should the ticket cover?"
            placeholderTextColor={colors.textMuted}
            value={prompt}
            onChangeText={setPrompt}
            onSend={() => send.mutate()}
            canSend={canSubmit}
            multiline
            autoFocus={focusTarget === "prompt"}
            onFocus={focusing("prompt")}
            style={{ ...inputStyle, minHeight: 96, textAlignVertical: "top" }}
          />
        </>
      ) : (
        <>
          <TextInput
            ref={titleRef as never}
            accessibilityLabel="Title"
            placeholder="Title"
            placeholderTextColor={colors.textMuted}
            value={title}
            onChangeText={setTitle}
            onSend={() => send.mutate()}
            canSend={canSubmit}
            autoFocus={focusTarget === "title"}
            onFocus={focusing("title")}
            style={inputStyle}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
            <View style={{ flexGrow: 1, flexBasis: 150, flexDirection: "row" }}>
              <ValueDropdown
                theme={theme}
                icon="User"
                accessibilityLabel="Choose assignee"
                value={assigneeName ?? "Unassigned"}
                open={choosing === "assignee"}
                onPress={() => setChoosing(choosing === "assignee" ? null : "assignee")}
              />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 150, flexDirection: "row" }}>
              <ValueDropdown
                theme={theme}
                icon="Flag"
                accessibilityLabel="Choose priority"
                value={PRIORITY_LABELS[priority]}
                open={choosing === "priority"}
                onPress={() => setChoosing(choosing === "priority" ? null : "priority")}
              />
            </View>
          </View>
          {startNote && choosing !== "assignee" && (
            <View accessibilityLabel={startNote} style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
              <Icon name="Info" size={iconSize.sm} color={colors.textMuted} />
              <Text style={{ flex: 1, color: colors.textMuted, ...font.caption }}>{startNote}</Text>
            </View>
          )}
          {choosing === "assignee" && (
            <Options>
              <Option theme={theme} label="Unassigned" selected={assigneeId === null} onPress={() => { setPickedAssignee(null); setChoosing(null); }} />
              {groupChoices(agents).map(({ group, items }) => {
                const options = items.map((candidate) => (
                  <Option key={candidate.id} theme={theme} label={candidate.name} accessibilityLabel={choiceLabel(candidate)} selected={candidate.id === assigneeId} onPress={() => { setPickedAssignee(candidate.id); setChoosing(null); }} />
                ));
                // Ungrouped agents (Multica's) sit in the row beside Unassigned; a provider's models stack under its heading.
                if (!group) return options;
                return (
                  <View key={group} style={{ gap: space[0.5] }}>
                    <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.semibold, paddingHorizontal: space[2.5], paddingTop: space[1.5] }}>{group}</Text>
                    {options}
                  </View>
                );
              })}
              {local && agents.length === 0 && (
                <Text style={{ color: colors.textMuted, ...font.caption, paddingHorizontal: space[2.5], paddingVertical: space[1.5] }}>No agent providers are on for this host. Turn one on in Paseo's Settings → Providers.</Text>
              )}
            </Options>
          )}
          {choosing === "priority" && (
            <Options>
              {PRIORITIES.map((value) => (
                <Option key={value} theme={theme} label={PRIORITY_LABELS[value]} selected={priority === value} onPress={() => { setPriority(value); setChoosing(null); }} />
              ))}
            </Options>
          )}
          {lastCreated && (
            <View accessibilityLabel={`Created ${lastCreated.identifier}`} style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
              <Text style={{ ...font.body, color: colors.textMuted }}>Created {lastCreated.identifier}.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${lastCreated.identifier}`}
                onPress={() => {
                  onClose();
                  if (shown && opensHere) onCreated(lastCreated.id, target);
                  else showCreatedNotice({ identifier: lastCreated.identifier, issueId: lastCreated.id, source: sourceKey(target), where: targetLabel });
                }}
                hitSlop={8}
              >
                <Text style={{ ...font.body, color: colors.link, fontWeight: weight.semibold }}>Open</Text>
              </Pressable>
            </View>
          )}
          <TextInput
            accessibilityLabel="Description"
            placeholder="Description (optional)"
            placeholderTextColor={colors.textMuted}
            value={description}
            onChangeText={setDescription}
            onSend={() => send.mutate()}
            canSend={canSubmit}
            multiline
            autoFocus={focusTarget === "description"}
            onFocus={focusing("description")}
            style={{ ...inputStyle, minHeight: 96, textAlignVertical: "top" }}
          />
        </>
      )}
    </>
  );

  const submit = (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: space[3] }}>
      {restored && (
        <View accessibilityLabel="Restored draft" style={{ flexDirection: "row", alignItems: "center", gap: space[2], flexGrow: 1 }}>
          <Text style={{ ...font.caption, color: colors.textMuted }}>Your unsent draft.</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Discard draft"
            hitSlop={8}
            onPress={() => {
              writeNewIssueFields(slot, null);
              onClose();
            }}
          >
            <Text style={{ ...font.caption, color: colors.link, fontWeight: weight.semibold }}>Discard</Text>
          </Pressable>
        </View>
      )}
      {mode === "manual" && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          <Switch accessibilityLabel="Create another" value={another} onValueChange={setAnother} />
          <Text style={{ ...font.body, color: colors.text }}>Create another</Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !canSubmit }}
        disabled={!canSubmit}
        onPress={() => send.mutate()}
        // Multica's primary button (a phone, web sheet included, keeps a 44 pt target).
        style={{ ...buttonBox(phone), backgroundColor: canSubmit ? colors.primary : colors.primaryDisabled }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          <Text style={{ ...font.label, fontWeight: weight.medium, color: canSubmit ? colors.primaryText : colors.textMuted }}>
            {send.isPending ? (local && assigneeId && statusCategory !== "backlog" ? "Starting..." : "Creating...") : local && assigneeId && statusCategory !== "backlog" ? "Start now" : "Create"}
          </Text>
          <KeyHint action="send" theme={theme} onPrimary />
        </View>
      </Pressable>
    </View>
  );

  return compact ? (
    <View style={{ flex: 1, minHeight: 0 }}>
      <KeyboardAwareScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: space[4], gap: space[3] }}>
        {fields}
      </KeyboardAwareScrollView>
      <View style={{ paddingHorizontal: space[4], paddingVertical: space[2.5], borderTopWidth: 1, borderTopColor: colors.divider }}>{submit}</View>
    </View>
  ) : (
    <View style={{ gap: space[3] }}>
      {fields}
      {submit}
    </View>
  );
}
