// "Finish your review": a summary, Comment / Approve / Request changes, and the exact command.
// With a pending review it submits that review (queued comments included); without one it is
// a plain `gh pr review`.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useState } from "react";
import { prDraftKey } from "./drafts";
import { sourceKey, useSource } from "./source";
import { useStoredState } from "./use-stored";
import { useCompactKeys } from "./shortcut-runtime";
import { Pressable, Text, View, type TextInput as NativeTextInput } from "react-native";
import type { PrPage } from "../shared/contracts";
import { availability } from "../shared/pr-rules";
import { KeyboardInHostSheet, TextInput } from "./keyboard";
import { ConfirmOp } from "./pr-confirm";
import { useFocusWhen } from "./pr-ui";
import { font, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

type Event = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

const CHOICES: { event: Event; title: string; hint: string; rule: "review_comment" | "approve" | "request_changes" }[] = [
  { event: "COMMENT", title: "Comment", hint: "General feedback without approving.", rule: "review_comment" },
  { event: "APPROVE", title: "Approve", hint: "Give your approval to merge.", rule: "approve" },
  { event: "REQUEST_CHANGES", title: "Request changes", hint: "Feedback that must be addressed before merging.", rule: "request_changes" },
];

interface SubmitSheetProps {
  theme: PluginTheme;
  page: PrPage;
  pendingCount: number;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSubmitted(event: Event): void;
}

export function SubmitReviewSheet({ theme, page, pendingCount, open, onOpenChange, onSubmitted }: SubmitSheetProps) {
  const colors = paletteOf(theme);
  // A phone's keyboard waits for a tap.
  const summary = useFocusWhen<NativeTextInput>(open && !useCompactKeys());
  const verdicts = availability(page);
  // Kept outside the component (a rotation redraws the sheet in the other layout, issue #187).
  const kept = prDraftKey(sourceKey(useSource()), page.pr.repo, page.pr.number);
  const [event, setEvent] = useStoredState<Event>(`${kept}:review-event`, verdicts.approve.ok ? "APPROVE" : "COMMENT");
  const [body, setBody] = useStoredState(`${kept}:review-summary`, "");
  const [trigger, setTrigger] = useState(0);
  const choice = CHOICES.find((c) => c.event === event)!;
  const blocked = verdicts[choice.rule].ok ? null : verdicts[choice.rule].reason;
  const needsBody = (event === "REQUEST_CHANGES" || event === "COMMENT") && !body.trim() && pendingCount === 0;
  return (
    <Modal title={page.pendingReview ? "Finish your review" : "Review changes"} icon={<Icon name="ClipboardCheck" size={iconSize.lg} color={colors.text} />} open={open} onOpenChange={onOpenChange}>
      <Modal.Content style={{ backgroundColor: colors.dialog }}>
        <KeyboardInHostSheet>
          <View style={{ gap: space[3] }}>
            {page.pendingReview ? (
              <Text style={{ ...font.body, color: colors.textMuted }}>
                {pendingCount} pending comment{pendingCount === 1 ? "" : "s"} will be published with this review.
              </Text>
            ) : null}
            <TextInput
              accessibilityLabel="Review summary"
              // A (approve) types straight into it; the host would focus Close.
              ref={summary}
              placeholder="Leave a summary (optional for approvals)"
              placeholderTextColor={colors.textMuted}
              value={body}
              onChangeText={setBody}
              // Mod+Enter presses the submit button: the first time it shows the command.
              onSend={() => setTrigger((n) => n + 1)}
              canSend={!blocked && !needsBody}
              multiline
              style={{ ...font.body, minHeight: 90, color: colors.text, textAlignVertical: "top", borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2] }}
            />
            <View accessibilityRole="radiogroup" style={{ gap: space[1.5] }}>
              {CHOICES.map((c) => {
                const verdict = verdicts[c.rule];
                const selected = c.event === event;
                return (
                  <Pressable
                    key={c.event}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected, disabled: !verdict.ok }}
                    accessibilityLabel={c.title}
                    disabled={!verdict.ok}
                    onPress={() => setEvent(c.event)}
                    style={{ flexDirection: "row", gap: space[2.5], padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderColor: selected ? colors.selectedBorder : colors.border, backgroundColor: selected ? colors.selected : colors.surface }}
                  >
                    <Icon name={selected ? "CircleDot" : "Circle"} size={iconSize.md} color={selected ? colors.primary : colors.textMuted} />
                    <View style={{ flex: 1, gap: space[0.5] }}>
                      <Text style={{ ...font.body, color: verdict.ok ? colors.text : colors.textMuted, fontWeight: weight.semibold }}>{c.title}</Text>
                      <Text style={{ color: colors.textMuted, ...font.caption }}>{verdict.ok ? c.hint : verdict.reason}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <ConfirmOp
              theme={theme}
              repo={page.pr.repo}
              number={page.pr.number}
              op={blocked || needsBody ? null : { kind: "review", event, body, pendingReviewId: page.pendingReview?.id ?? null, headSha: page.pr.headSha }}
              label={choice.title === "Comment" ? "Submit review" : choice.title}
              unavailable={blocked}
              trigger={trigger}
              onDone={() => {
                setBody("");
                onSubmitted(event);
                onOpenChange(false);
              }}
            />
            {needsBody && !blocked ? <Text style={{ color: colors.textMuted, ...font.caption }}>{event === "REQUEST_CHANGES" ? "Say what needs to change." : "Write a comment to submit."}</Text> : null}
            {page.pendingReview ? (
              <View style={{ gap: space[1.5], paddingTop: space[2], borderTopWidth: 1, borderTopColor: colors.divider }}>
                <Text style={{ color: colors.textMuted, ...font.caption }}>Or throw the pending comments away:</Text>
                <ConfirmOp theme={theme} repo={page.pr.repo} number={page.pr.number} op={{ kind: "discard_review" }} label="Discard pending review" tone="danger" onDone={() => onOpenChange(false)} />
              </View>
            ) : null}
          </View>
        </KeyboardInHostSheet>
      </Modal.Content>
    </Modal>
  );
}
