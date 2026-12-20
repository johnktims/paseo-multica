// Everything on the PR screen that changes the pull request itself: merge (method, now / admin /
// auto), auto-merge off, update branch, draft and ready, close and reopen, title and description,
// assignees / reviewers / labels, dismissing a review and re-running failed jobs. Each goes through
// ConfirmOp, which shows the exact gh command before it runs.
import type { PluginTheme } from "@getpaseo/plugin";
import { useKey, useRpc } from "./source";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { prDraftKey } from "./drafts";
import { sourceKey, useSource } from "./source";
import { useStoredState } from "./use-stored";
import { Pressable, Text, View } from "react-native";
import { issueRpc, prOptionsRpc, setStatusRpc, statusesRpc, type MergeMethod, type PrPage } from "../shared/contracts";
import { availability, defaultMergeMethod, mergeBlocker } from "../shared/pr-rules";
import { statusForColumn } from "./statuses";
import { KeyboardInHostSheet, TextInput } from "./keyboard";
import { editOp, filterOptions, initialChoice, mergeButtonLabel, mergeModes, METHOD_LABEL, MODE_LABEL, pastReviewers, toggle, type EditChoice, type MergeMode } from "./pr-action-logic";
import { ConfirmOp } from "./pr-confirm";
import { Button, MONO, Pill, useFocusWhen, type FocusRef } from "./pr-ui";
import { font, iconSize, mono, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

function Radio({ theme, label, hint, selected, disabled, onPress, focusRef }: { theme: PluginTheme; label: string; hint?: string | null; selected: boolean; disabled?: boolean; onPress(): void; focusRef?: FocusRef }) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      ref={focusRef}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={{ flexDirection: "row", gap: space[2], paddingVertical: space[1.5], alignItems: "flex-start" }}
    >
      <Icon name={selected ? "CircleDot" : "Circle"} size={iconSize.md} color={disabled ? colors.border : selected ? colors.primary : colors.textMuted} />
      <View style={{ flex: 1, gap: space[0.5] }}>
        <Text style={{ ...font.body, color: disabled ? colors.textMuted : colors.text }}>{label}</Text>
        {hint ? <Text style={{ color: colors.textMuted, ...font.caption }}>{hint}</Text> : null}
      </View>
    </Pressable>
  );
}

function CheckBox({ theme, label, checked, onChange }: { theme: PluginTheme; label: string; checked: boolean; onChange(checked: boolean): void }) {
  const colors = paletteOf(theme);
  return (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked }} onPress={() => onChange(!checked)} style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingVertical: space[1] }}>
      <View style={{ width: 16, height: 16, borderRadius: radii.sm, borderWidth: 1, borderColor: checked ? colors.primary : colors.border, backgroundColor: checked ? colors.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
        {checked && <Icon name="Check" size={iconSize.xs} color={colors.primaryText} />}
      </View>
      <Text style={{ ...font.body, color: colors.text }}>{label}</Text>
    </Pressable>
  );
}

function Section({ theme, title, children }: { theme: PluginTheme; title: string; children: ReactNode }) {
  return (
    <View style={{ gap: space[1.5], paddingTop: space[2.5], borderTopWidth: 1, borderTopColor: paletteOf(theme).border }}>
      <Text style={{ ...font.body, color: paletteOf(theme).text, fontWeight: weight.semibold }}>{title}</Text>
      {children}
    </View>
  );
}

// After a merge: offer to move the linked ticket to its Done status.
export function MoveTicketToDone({ theme, issueId }: { theme: PluginTheme; issueId: string }) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const getIssue = useRpc(issueRpc);
  const listStatuses = useRpc(statusesRpc);
  const setStatus = useRpc(setStatusRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const issue = useQuery({ queryKey: qk("issue", issueId), queryFn: () => getIssue({ id: issueId }) });
  const move = useMutation({
    mutationFn: async () => {
      const statuses = await listStatuses({ projectId: issue.data?.projectId ?? null });
      const done = statusForColumn(statuses, "done");
      if (!done) throw new Error("This project has no Done status");
      await setStatus({ issueId, status: done });
    },
    onSuccess: () => {
      toast.show(`Moved ${issue.data?.identifier ?? "the ticket"} to Done.`);
      void queryClient.invalidateQueries({ queryKey: qk() });
    },
    onError: (failure: Error) => toast.error(`Couldn't change the status: ${failure.message}`),
  });
  if (!issue.data) return null;
  if (issue.data.statusCategory === "done") return <Text style={{ color: colors.textMuted, ...font.caption }}>{issue.data.identifier} is {issue.data.statusName}.</Text>;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], flexWrap: "wrap" }}>
      <Text style={{ ...font.body, color: colors.textMuted, flexShrink: 1 }}>
        {issue.data.identifier} is still {issue.data.statusName}.
      </Text>
      <Button theme={theme} tone="primary" small label={move.isPending ? "Moving…" : `Move ${issue.data.identifier} to Done`} accessibilityLabel="Move the ticket to Done" disabled={move.isPending} onPress={() => move.mutate()} />
    </View>
  );
}

// The merge area at the end of the conversation (and in the Manage sheet): state, blockers, update
// branch, auto-merge, and the merge itself.
// `focusWhen`: in the merge dialog, focus the merge method (or the way to merge) while it is true.
export function MergeBox({ theme, page, issueId, onMerged, focusWhen = false }: { theme: PluginTheme; page: PrPage; issueId: string | null; onMerged?(): void; focusWhen?: boolean }) {
  const colors = paletteOf(theme);
  const focusRef = useFocusWhen(focusWhen);
  const { pr, repo } = page;
  const verdicts = availability(page);
  const modes = mergeModes(verdicts);
  // The merge choices, per pull request in the session store, so a rotation (issue #187) or the
  // Manage sheet's copy of this box doesn't put them back to the defaults.
  const kept = `${prDraftKey(sourceKey(useSource()), pr.repo, pr.number)}:merge`;
  const [method, setMethod] = useStoredState<MergeMethod>(`${kept}:method`, defaultMergeMethod(repo));
  const [mode, setMode] = useStoredState<MergeMode | null>(`${kept}:mode`, modes.preferred);
  const [deleteBranch, setDeleteBranch] = useStoredState(`${kept}:delete-branch`, repo.deleteBranchOnMerge);
  const [rebase, setRebase] = useStoredState(`${kept}:rebase`, false);
  const activeMode = mode && modes.choices.find((c) => c.mode === mode)?.verdict.ok ? mode : modes.preferred;
  const box = { padding: space[3], gap: space[2], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface } as const;

  if (pr.state === "MERGED") {
    return (
      <View accessibilityLabel="Merge status" style={box}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
          <Icon name="GitMerge" size={iconSize.md} color={colors.merged} />
          <Text style={{ ...font.body, color: colors.text, fontWeight: weight.semibold }}>Merged into {pr.baseRef}</Text>
        </View>
        {issueId ? <MoveTicketToDone theme={theme} issueId={issueId} /> : null}
      </View>
    );
  }
  if (pr.state === "CLOSED") {
    return (
      <View accessibilityLabel="Merge status" style={box}>
        <Text style={{ ...font.body, color: colors.text, fontWeight: weight.semibold }}>Closed without merging</Text>
        <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "reopen" }} label="Reopen" unavailable={verdicts.reopen.reason} />
      </View>
    );
  }

  const blocker = mergeBlocker(pr);
  const headline = pr.isDraft ? "This pull request is still a draft" : blocker ? blocker : "Ready to merge";
  const headColor = pr.isDraft ? colors.textMuted : blocker ? colors.warning : colors.success;
  return (
    <View accessibilityLabel="Merge status" style={box}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Icon name={blocker || pr.isDraft ? "CircleAlert" : "CircleCheck"} size={iconSize.md} color={headColor} />
        <Text style={{ ...font.body, flex: 1, color: colors.text, fontWeight: weight.semibold }}>{headline}</Text>
      </View>
      {pr.isDraft ? <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "ready" }} label="Ready for review" unavailable={verdicts.ready.reason} /> : null}

      {pr.mergeStateStatus === "BEHIND" || verdicts.update_branch.ok ? (
        <Section theme={theme} title="Update the branch">
          {verdicts.update_branch.ok ? (
            <>
              <View accessibilityRole="radiogroup">
                <Radio theme={theme} label="Update with a merge commit" hint={`Merges ${pr.baseRef} into ${pr.headRef}.`} selected={!rebase} onPress={() => setRebase(false)} />
                <Radio theme={theme} label="Update with a rebase" hint="Rewrites the branch on top of the base; the agent's local copy will need a pull --rebase." selected={rebase} onPress={() => setRebase(true)} />
              </View>
              <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "update_branch", rebase }} label={rebase ? "Rebase branch" : "Update branch"} />
            </>
          ) : (
            <Text style={{ color: colors.textMuted, ...font.caption }}>{verdicts.update_branch.reason}</Text>
          )}
        </Section>
      ) : null}

      {pr.autoMergeMethod ? (
        <Section theme={theme} title={`Auto-merge is on (${pr.autoMergeMethod.toLowerCase()})`}>
          <Text style={{ color: colors.textMuted, ...font.caption }}>It merges by itself once the required reviews and checks pass.</Text>
          <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "auto_off" }} label="Turn off auto-merge" tone="danger" unavailable={verdicts.auto_off.reason} />
        </Section>
      ) : (
        <Section theme={theme} title="Merge">
          {repo.mergeMethods.length > 1 ? (
            <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
              {repo.mergeMethods.map((m) => (
                <Pressable
                  key={m}
                  ref={m === method ? focusRef : undefined}
                  accessibilityRole="radio"
                  accessibilityLabel={METHOD_LABEL[m]}
                  accessibilityState={{ checked: m === method }}
                  onPress={() => setMethod(m)}
                  style={{ paddingHorizontal: space[2.5], paddingVertical: space[1], borderRadius: radii.full, borderWidth: 1, borderColor: m === method ? colors.selectedBorder : colors.border, backgroundColor: m === method ? colors.selected : colors.page }}
                >
                  <Text style={{ color: colors.text, ...font.caption }}>{METHOD_LABEL[m]}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View accessibilityRole="radiogroup">
            {modes.choices.map((choice) => (
              <Radio key={choice.mode} focusRef={repo.mergeMethods.length <= 1 && choice.mode === activeMode ? focusRef : undefined} theme={theme} label={MODE_LABEL[choice.mode]} hint={choice.verdict.reason} selected={choice.mode === activeMode} disabled={!choice.verdict.ok} onPress={() => setMode(choice.mode)} />
            ))}
          </View>
          {activeMode ? (
            <>
              <CheckBox theme={theme} label={`Delete ${pr.headRef} after merging`} checked={deleteBranch} onChange={setDeleteBranch} />
              <ConfirmOp
                theme={theme}
                repo={pr.repo}
                number={pr.number}
                op={{ kind: "merge", method, mode: activeMode, deleteBranch, headSha: pr.headSha }}
                label={mergeButtonLabel(method, activeMode)}
                tone={activeMode === "admin" ? "danger" : "primary"}
                onDone={() => activeMode !== "auto" && onMerged?.()}
              />
            </>
          ) : null}
        </Section>
      )}
    </View>
  );
}

function PersonChips({ theme, options, chosen, onToggle, label, extra }: { theme: PluginTheme; options: string[]; chosen: string[]; onToggle(value: string): void; label: string; extra?: (value: string) => string | null }) {
  const colors = paletteOf(theme);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
      {options.map((value) => {
        const on = chosen.includes(value);
        const note = extra?.(value);
        return (
          <Pressable
            key={value}
            accessibilityRole="checkbox"
            accessibilityLabel={`${label} ${value}`}
            accessibilityState={{ checked: on }}
            onPress={() => onToggle(value)}
            style={{ flexDirection: "row", alignItems: "center", gap: space[1], paddingHorizontal: space[2.5], paddingVertical: space[1], borderRadius: radii.full, borderWidth: 1, borderColor: on ? colors.selectedBorder : colors.border, backgroundColor: on ? colors.selected : colors.page }}
          >
            {on && <Icon name="Check" size={iconSize.xs} color={colors.checkMark} />}
            <Text style={{ color: colors.text, ...font.caption }}>{value}</Text>
            {note ? <Text style={{ color: colors.textMuted, ...font.micro }}>{note}</Text> : null}
          </Pressable>
        );
      })}
      {options.length === 0 ? <Text style={{ color: colors.textMuted, ...font.caption }}>No matches.</Text> : null}
    </View>
  );
}

// Assignees, reviewers (request and re-request) and labels, sent as one `gh pr edit`.
export function PeopleEditor({ theme, page, onDone }: { theme: PluginTheme; page: PrPage; onDone(): void }) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const { pr } = page;
  const verdicts = availability(page);
  const getOptions = useRpc(prOptionsRpc);
  const options = useQuery({ queryKey: qk("pr-options", pr.repo), queryFn: () => getOptions({ repo: pr.repo }), staleTime: 5 * 60_000 });
  const [choice, setChoice] = useState<EditChoice>(() => initialChoice(pr));
  const [query, setQuery] = useState("");
  const logins = (options.data?.users ?? []).map((u) => u.login);
  const past = pastReviewers(page);
  const reviewerOptions = logins.filter((login) => login !== pr.author && login !== page.viewer.login && !past.includes(login));
  const op = editOp(pr, { ...choice, title: pr.title, body: pr.body });
  return (
    <View style={{ gap: space[2.5] }}>
      <TextInput
        accessibilityLabel="Filter people and labels"
        placeholder="Filter people and labels"
        placeholderTextColor={colors.textMuted}
        value={query}
        onChangeText={setQuery}
        style={{ ...font.body, color: colors.text, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2] }}
      />
      {options.error ? <Text style={{ ...font.body, color: colors.danger }}>{options.error.message}</Text> : null}
      <Section theme={theme} title="Assignees">
        {verdicts.assignees.ok ? (
          <PersonChips theme={theme} label="Assign" options={filterOptions(logins, choice.assignees, query)} chosen={choice.assignees} onToggle={(v) => setChoice({ ...choice, assignees: toggle(choice.assignees, v) })} />
        ) : (
          <Text style={{ color: colors.textMuted, ...font.caption }}>{verdicts.assignees.reason}</Text>
        )}
      </Section>
      <Section theme={theme} title="Reviewers">
        {verdicts.reviewers.ok ? (
          <>
            <PersonChips
              theme={theme}
              label="Request review from"
              options={filterOptions(reviewerOptions, choice.reviewers, query)}
              chosen={choice.reviewers}
              onToggle={(v) => setChoice({ ...choice, reviewers: toggle(choice.reviewers, v), rerequest: choice.rerequest.filter((x) => x !== v) })}
              extra={(v) => (pr.reviewRequests.includes(v) ? "requested" : null)}
            />
            {past.length ? (
              <>
                <Text style={{ color: colors.textMuted, ...font.caption }}>Already reviewed; ask again:</Text>
                <PersonChips
                  theme={theme}
                  label="Re-request review from"
                  options={past}
                  chosen={choice.rerequest}
                  onToggle={(v) => setChoice({ ...choice, rerequest: toggle(choice.rerequest, v), reviewers: choice.reviewers.filter((x) => x !== v) })}
                  extra={(v) => page.reviews.filter((r) => r.author === v).at(-1)?.state.toLowerCase().replace("_", " ") ?? null}
                />
              </>
            ) : null}
          </>
        ) : (
          <Text style={{ color: colors.textMuted, ...font.caption }}>{verdicts.reviewers.reason}</Text>
        )}
      </Section>
      <Section theme={theme} title="Labels">
        {verdicts.labels.ok ? (
          <PersonChips theme={theme} label="Label" options={filterOptions((options.data?.labels ?? []).map((l) => l.name), choice.labels, query)} chosen={choice.labels} onToggle={(v) => setChoice({ ...choice, labels: toggle(choice.labels, v) })} />
        ) : (
          <Text style={{ color: colors.textMuted, ...font.caption }}>{verdicts.labels.reason}</Text>
        )}
      </Section>
      <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={op} label="Save people and labels" unavailable={null} onDone={onDone} />
    </View>
  );
}

function EditDetails({ theme, page, onDone }: { theme: PluginTheme; page: PrPage; onDone(): void }) {
  const colors = paletteOf(theme);
  const { pr } = page;
  // Kept outside the component, so a rotation doesn't lose an edit under way (issue #187).
  const kept = prDraftKey(sourceKey(useSource()), pr.repo, pr.number);
  const [title, setTitle] = useStoredState(`${kept}:edit-title`, pr.title);
  const [body, setBody] = useStoredState(`${kept}:edit-body`, pr.body);
  const op = editOp(pr, { ...initialChoice(pr), title, body });
  return (
    <View style={{ gap: space[2] }}>
      <TextInput accessibilityLabel="Pull request title" value={title} onChangeText={setTitle} style={{ ...font.body, color: colors.text, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2], fontWeight: weight.semibold }} />
      <TextInput
        accessibilityLabel="Pull request description"
        value={body}
        onChangeText={setBody}
        multiline
        style={{ minHeight: 160, color: colors.text, textAlignVertical: "top", borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2], fontFamily: MONO, ...mono.base }}
      />
      <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={op} label="Save title and description" onDone={() => { setTitle(pr.title); setBody(pr.body); onDone(); }} />
    </View>
  );
}

function CloseForm({ theme, page, onDone }: { theme: PluginTheme; page: PrPage; onDone(): void }) {
  const colors = paletteOf(theme);
  const { pr } = page;
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [comment, setComment] = useStoredState(`${prDraftKey(sourceKey(useSource()), pr.repo, pr.number)}:close-comment`, "");
  return (
    <View style={{ gap: space[2] }}>
      <TextInput
        accessibilityLabel="Closing comment"
        placeholder="Why it is being closed (optional)"
        placeholderTextColor={colors.textMuted}
        value={comment}
        onChangeText={setComment}
        multiline
        style={{ ...font.body, minHeight: 60, color: colors.text, textAlignVertical: "top", borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2] }}
      />
      <CheckBox theme={theme} label={`Delete ${pr.headRef}`} checked={deleteBranch} onChange={setDeleteBranch} />
      <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "close", deleteBranch, comment }} label="Close pull request" tone="danger" onDone={() => { setComment(""); onDone(); }} />
    </View>
  );
}

export type ManageView = "menu" | "merge" | "edit" | "people" | "close";

const VIEW_TITLE: Record<ManageView, string> = { menu: "Manage pull request", merge: "Merge", edit: "Title and description", people: "Assignees, reviewers and labels", close: "Close pull request" };

// A phone's own entries at the top of the menu: Quick comment, Jump to next (checkable) and the like.
export interface ManageMenuItem {
  label: string;
  accessibilityLabel?: string;
  icon: string;
  // Present: a checkbox that leaves the sheet open; absent, a button that closes it.
  checked?: boolean;
  onPress(): void;
}

export function ManageSheet({ theme, page, issueId, onMerged, view, onView, open, onOpenChange, items }: { theme: PluginTheme; page: PrPage; issueId: string | null; onMerged?(): void; view: ManageView; onView(view: ManageView): void; open: boolean; onOpenChange(open: boolean): void; items?: ManageMenuItem[] }) {
  const colors = paletteOf(theme);
  const { pr } = page;
  const verdicts = availability(page);
  const back = () => onView("menu");
  const Item = ({ to, icon, label, reason }: { to: ManageView; icon: string; label: string; reason: string | null }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(reason) }}
      disabled={Boolean(reason)}
      onPress={() => onView(to)}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[2.5], paddingVertical: space[2.5], paddingHorizontal: space[1], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}
    >
      <Icon name={icon} size={iconSize.md} color={reason ? colors.textMuted : colors.text} />
      <View style={{ flex: 1 }}>
        <Text style={{ ...font.body, color: reason ? colors.textMuted : colors.text }}>{label}</Text>
        {reason ? <Text style={{ color: colors.textMuted, ...font.caption }}>{reason}</Text> : null}
      </View>
      {!reason && <Icon name="ChevronRight" size={iconSize.sm} color={colors.textMuted} />}
    </Pressable>
  );
  return (
    <Modal title={VIEW_TITLE[view]} icon={<Icon name="GitPullRequest" size={iconSize.lg} color={colors.text} />} open={open} onOpenChange={onOpenChange}>
      <Modal.Content style={{ backgroundColor: colors.dialog }}>
        <KeyboardInHostSheet>
          <View style={{ gap: space[2.5] }}>
            {view !== "menu" ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Back to the action list" onPress={back} style={{ flexDirection: "row", alignItems: "center", gap: space[1], alignSelf: "flex-start" }}>
                <Icon name="ChevronLeft" size={iconSize.sm} color={colors.link} />
                <Text style={{ ...font.body, color: colors.link }}>All actions</Text>
              </Pressable>
            ) : null}
            {view === "menu" ? (
              <View>
                {items?.length ? (
                  <View style={{ paddingBottom: space[1.5], marginBottom: space[1.5], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
                    {items.map((item) => (
                      <Pressable
                        key={item.label}
                        accessibilityRole={item.checked === undefined ? "button" : "checkbox"}
                        accessibilityLabel={item.accessibilityLabel ?? item.label}
                        accessibilityState={item.checked === undefined ? undefined : { checked: item.checked }}
                        onPress={() => {
                          item.onPress();
                          if (item.checked === undefined) onOpenChange(false);
                        }}
                        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[2.5], paddingVertical: space[2.5], paddingHorizontal: space[1], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}
                      >
                        <Icon name={item.icon} size={iconSize.md} color={colors.text} />
                        <Text style={{ ...font.body, flex: 1, color: colors.text }}>{item.label}</Text>
                        {item.checked === undefined ? null : <Icon name={item.checked ? "SquareCheck" : "Square"} size={iconSize.md} color={item.checked ? colors.checkMark : colors.textMuted} />}
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <Item to="merge" icon="GitMerge" label="Merge…" reason={pr.state === "OPEN" ? null : pr.state === "MERGED" ? "It is already merged" : "It is closed"} />
                <Item to="people" icon="Users" label="Assignees, reviewers and labels…" reason={verdicts.assignees.ok || verdicts.reviewers.ok || verdicts.labels.ok ? null : verdicts.labels.reason} />
                <Item to="edit" icon="Pencil" label="Edit title and description…" reason={verdicts.edit.reason} />
                {pr.state === "CLOSED" ? (
                  <View style={{ paddingVertical: space[1.5] }}>
                    <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "reopen" }} label="Reopen" unavailable={verdicts.reopen.reason} />
                  </View>
                ) : (
                  <Item to="close" icon="CircleX" label="Close…" reason={verdicts.close.reason} />
                )}
                <View style={{ gap: space[1.5], paddingTop: space[2], borderTopWidth: 1, borderTopColor: colors.divider }}>
                  {pr.isDraft ? (
                    <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "ready" }} label="Ready for review" unavailable={verdicts.ready.reason} />
                  ) : (
                    <ConfirmOp theme={theme} repo={pr.repo} number={pr.number} op={{ kind: "to_draft" }} label="Convert to draft" tone="warning" unavailable={pr.state === "OPEN" ? verdicts.to_draft.reason : null} />
                  )}
                </View>
              </View>
            ) : view === "merge" ? (
              <MergeBox theme={theme} page={page} issueId={issueId} onMerged={onMerged} focusWhen={open} />
            ) : view === "people" ? (
              <PeopleEditor theme={theme} page={page} onDone={back} />
            ) : view === "edit" ? (
              <EditDetails theme={theme} page={page} onDone={back} />
            ) : (
              <CloseForm theme={theme} page={page} onDone={() => onOpenChange(false)} />
            )}
          </View>
        </KeyboardInHostSheet>
      </Modal.Content>
    </Modal>
  );
}

// "Dismiss" on a review card, with the required message.
export function DismissReview({ theme, page, reviewId, author }: { theme: PluginTheme; page: PrPage; reviewId: string; author: string }) {
  const colors = paletteOf(theme);
  const kept = `${prDraftKey(sourceKey(useSource()), page.pr.repo, page.pr.number)}:dismiss:${reviewId}`;
  const [open, setOpen] = useStoredState(`${kept}:open`, false);
  const [message, setMessage] = useStoredState(`${kept}:message`, "");
  const verdict = availability(page).dismiss;
  if (!verdict.ok) return null;
  if (!open) return <Button theme={theme} small label="Dismiss" accessibilityLabel={`Dismiss review by ${author}`} onPress={() => setOpen(true)} style={{ alignSelf: "flex-end" }} />;
  return (
    <View style={{ gap: space[1.5] }}>
      <TextInput
        accessibilityLabel="Reason for dismissing"
        placeholder="Why this review no longer applies (required)"
        placeholderTextColor={colors.textMuted}
        value={message}
        onChangeText={setMessage}
        style={{ ...font.body, color: colors.text, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2] }}
      />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space[2], alignItems: "flex-start" }}>
        <Button theme={theme} small label="Cancel" accessibilityLabel="Cancel dismissing" onPress={() => { setOpen(false); setMessage(""); }} />
        <View style={{ flex: 1 }}>
          <ConfirmOp theme={theme} repo={page.pr.repo} number={page.pr.number} op={message.trim() ? { kind: "dismiss", reviewId, message: message.trim() } : null} label="Dismiss review" tone="danger" onDone={() => { setOpen(false); setMessage(""); }} />
        </View>
      </View>
    </View>
  );
}

export function RerunFailed({ theme, page }: { theme: PluginTheme; page: PrPage }) {
  const verdict = availability(page).rerun_failed;
  const failed = page.checks.filter((c) => c.result === "failed").length;
  if (!failed) return null;
  return (
    <View style={{ gap: space[1.5], padding: space[3], borderRadius: radii.lg, borderWidth: 1, borderColor: paletteOf(theme).border, backgroundColor: paletteOf(theme).surface }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Pill theme={theme} label={`${failed} failing`} color={paletteOf(theme).danger} />
        <Text style={{ flex: 1, color: paletteOf(theme).textMuted, ...font.caption }}>Re-runs only the failed jobs of each failed GitHub Actions run.</Text>
      </View>
      <ConfirmOp theme={theme} repo={page.pr.repo} number={page.pr.number} op={{ kind: "rerun_failed" }} label="Re-run failed jobs" unavailable={verdict.reason} />
    </View>
  );
}
