// A render that throws must not take the screen down. Text from outside (a PR body, a comment, a
// chat message, a ticket description) and the cards built from a pull request page go through
// these: a failure shows the raw text (or a one-line note) where the piece was, and everything
// around it keeps working. Resets when what it draws changes, so a refresh can recover it.
import type { PluginTheme } from "@getpaseo/plugin";
import { Component, type ReactNode } from "react";
import { Text, View } from "react-native";
import { paletteOf } from "./palette";
import { font, space } from "./tokens";

interface BoundaryProps {
  // What to show instead of the children when they throw.
  fallback: ReactNode;
  // The boundary tries its children again when this changes.
  resetKey?: string;
  children: ReactNode;
}

export class RenderBoundary extends Component<BoundaryProps, { failed: boolean; key: string | undefined }> {
  state = { failed: false, key: this.props.resetKey };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(props: BoundaryProps, state: { failed: boolean; key: string | undefined }) {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }
  componentDidCatch(error: unknown) {
    // A warning, not an error: the piece is contained and the screen carries on.
    console.warn("multica: a piece of the screen failed to render", error instanceof Error ? error.message : error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export const RENDER_FAILED_NOTE = "Couldn't render this";

// Text from outside: on a failure, the text as it was written, with a small note.
export function SafeText({ theme, text, children }: { theme: PluginTheme; text: string; children: ReactNode }) {
  const colors = paletteOf(theme);
  return (
    <RenderBoundary
      resetKey={text}
      fallback={
        <View accessibilityLabel={RENDER_FAILED_NOTE} style={{ gap: space[1] }}>
          <Text style={{ color: colors.textMuted, ...font.caption }}>{RENDER_FAILED_NOTE}</Text>
          <Text selectable style={{ color: colors.text, ...font.body }}>
            {text}
          </Text>
        </View>
      }
    >
      {children}
    </RenderBoundary>
  );
}

// A card or a tab's content: on a failure, a one-line note in its place.
export function SafeSection({ theme, what, resetKey, children }: { theme: PluginTheme; what: string; resetKey?: string; children: ReactNode }) {
  const colors = paletteOf(theme);
  return (
    <RenderBoundary resetKey={resetKey} fallback={<Text accessibilityLabel={`${RENDER_FAILED_NOTE}: ${what}`} style={{ color: colors.textMuted, ...font.caption }}>{`${RENDER_FAILED_NOTE} (${what}).`}</Text>}>
      {children}
    </RenderBoundary>
  );
}
