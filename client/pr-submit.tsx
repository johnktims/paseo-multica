// "Finish your review": a summary, Comment / Approve / Request changes, and the exact command.
// With a pending review it submits that review (queued comments included); without one it is
// a plain `gh pr review`.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PrPage } from "../shared/contracts";
import { availability } from "../shared/pr-rules";
import { KeyboardInHostSheet, TextInput } from "./keyboard";
import { ConfirmOp } from "./pr-confirm";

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
  const { colors } = theme;
  const verdicts = availability(page);
  const [event, setEvent] = useState<Event>(verdicts.approve.ok ? "APPROVE" : "COMMENT");
  const [body, setBody] = useState("");
  const [trigger, setTrigger] = useState(0);
  const choice = CHOICES.find((c) => c.event === event)!;
  const blocked = verdicts[choice.rule].ok ? null : verdicts[choice.rule].reason;
  const needsBody = (event === "REQUEST_CHANGES" || event === "COMMENT") && !body.trim() && pendingCount === 0;
  return (
    <Modal title={page.pendingReview ? "Finish your review" : "Review changes"} icon={<Icon name="ClipboardCheck" size={18} color={colors.foreground} />} open={open} onOpenChange={onOpenChange}>
      <Modal.Content style={{ backgroundColor: colors.surface0 }}>
        <KeyboardInHostSheet>
          <View style={{ gap: 12 }}>
            {page.pendingReview ? (
              <Text style={{ color: colors.foregroundMuted }}>
                {pendingCount} pending comment{pendingCount === 1 ? "" : "s"} will be published with this review.
              </Text>
            ) : null}
            <TextInput
              accessibilityLabel="Review summary"
              placeholder="Leave a summary (optional for approvals)"
              placeholderTextColor={colors.foregroundMuted}
              value={body}
              onChangeText={setBody}
              // Mod+Enter presses the submit button: the first time it shows the command.
              onSend={() => setTrigger((n) => n + 1)}
              canSend={!blocked && !needsBody}
              multiline
              style={{ minHeight: 90, color: colors.foreground, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: 6, padding: 8 }}
            />
            <View accessibilityRole="radiogroup" style={{ gap: 6 }}>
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
                    style={{ flexDirection: "row", gap: 10, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: selected ? colors.accent : colors.border, backgroundColor: selected ? colors.surface2 : colors.surface1 }}
                  >
                    <Icon name={selected ? "CircleDot" : "Circle"} size={16} color={selected ? colors.accent : colors.foregroundMuted} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: verdict.ok ? colors.foreground : colors.foregroundMuted, fontWeight: "600" }}>{c.title}</Text>
                      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{verdict.ok ? c.hint : verdict.reason}</Text>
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
            {needsBody && !blocked ? <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{event === "REQUEST_CHANGES" ? "Say what needs to change." : "Write a comment to submit."}</Text> : null}
            {page.pendingReview ? (
              <View style={{ gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Or throw the pending comments away:</Text>
                <ConfirmOp theme={theme} repo={page.pr.repo} number={page.pr.number} op={{ kind: "discard_review" }} label="Discard pending review" tone="danger" onDone={() => onOpenChange(false)} />
              </View>
            ) : null}
          </View>
        </KeyboardInHostSheet>
      </Modal.Content>
    </Modal>
  );
}
