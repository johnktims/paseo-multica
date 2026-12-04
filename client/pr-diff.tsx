import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { DiffFileView } from "../shared/contracts";

const FOLD_OVER_LINES = 60;
const LOCKFILE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock|\.terraform\.lock\.hcl)$/;
const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

interface DiffFilesProps {
  theme: PluginTheme;
  files: DiffFileView[];
  selected: { path: string; line: number } | null;
  onSelectLine(path: string, line: number): void;
}

export function DiffFiles({ theme, files, selected, onSelectLine }: DiffFilesProps) {
  const { colors } = theme;
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(files.filter((f) => f.lines.length <= FOLD_OVER_LINES && !LOCKFILE.test(f.path)).map((f) => f.path)),
  );

  function toggle(path: string) {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setExpanded(next);
  }

  return (
    <View style={{ gap: 10 }}>
      {files.map((file) => {
        const open = expanded.has(file.path);
        return (
          <View key={file.path} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, overflow: "hidden" }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${open ? "Collapse" : "Expand"} ${file.path}`}
              onPress={() => toggle(file.path)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 8, backgroundColor: colors.surface1 }}
            >
              <Text style={{ color: colors.foregroundMuted }}>{open ? "▾" : "▸"}</Text>
              <Text numberOfLines={2} style={{ flex: 1, color: colors.foreground, fontFamily: MONO, fontSize: 12 }}>
                {file.path}
              </Text>
              <Text style={{ color: colors.statusSuccess, fontSize: 12 }}>+{file.additions}</Text>
              <Text style={{ color: colors.statusDanger, fontSize: 12 }}>−{file.deletions}</Text>
            </Pressable>
            {open &&
              file.lines.map((line, index) => {
                const isSelected = selected?.path === file.path && selected.line === line.no;
                const background =
                  line.kind === "add" ? "rgba(46, 160, 67, 0.18)" : line.kind === "del" ? "rgba(248, 81, 73, 0.18)" : "transparent";
                const hunk = line.kind === "ctx" && line.no === null;
                return (
                  <Pressable
                    key={index}
                    disabled={line.no === null}
                    onPress={() => line.no !== null && onSelectLine(file.path, line.no)}
                    style={{
                      flexDirection: "row",
                      backgroundColor: isSelected ? colors.surface2 : hunk ? colors.surface1 : background,
                      borderLeftWidth: isSelected ? 3 : 0,
                      borderLeftColor: colors.accent,
                    }}
                  >
                    <Text style={{ width: 38, textAlign: "right", paddingRight: 6, color: colors.foregroundMuted, fontFamily: MONO, fontSize: 11 }}>
                      {line.no ?? ""}
                    </Text>
                    <Text style={{ flex: 1, color: hunk ? colors.foregroundMuted : colors.foreground, fontFamily: MONO, fontSize: 11 }}>
                      {line.text}
                    </Text>
                  </Pressable>
                );
              })}
            {open && file.truncated && (
              <Text style={{ padding: 8, color: colors.foregroundMuted, fontSize: 12 }}>More lines on GitHub.</Text>
            )}
          </View>
        );
      })}
    </View>
  );
}
