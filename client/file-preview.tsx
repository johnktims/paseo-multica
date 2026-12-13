import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Image, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { ATTACHMENT_LIMIT, attachmentRpc } from "../shared/contracts";
import { fileError, imageBox, imageType, type FileRef } from "./attachments";
import { useOptionalShownHosts } from "./hosts";
import { Modal } from "./modal";
import { SkeletonPulse } from "./motion-views";
import { paletteOf } from "./palette";
import { callOn, keyFor, useSource } from "./source";
import { font, heights, radii, space } from "./tokens";

// Encode complete triples in bounded chunks, once per cached download.
function preview(bytes: Uint8Array) {
  const type = imageType(bytes);
  if (!type) return { size: bytes.length, uri: null };
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 12288) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 12288))));
  }
  return { size: bytes.length, uri: `data:${type};base64,${parts.join("")}` };
}

function sizeText(size: number | undefined) {
  if (size === undefined) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}

export function FilePreview({ theme, file, appUrl }: { theme: PluginTheme; file: FileRef; appUrl: string | null }) {
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const colors = paletteOf(theme);
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const [natural, setNatural] = useState({ width: file.width, height: file.height });
  const large = (file.size ?? 0) > ATTACHMENT_LIMIT;
  const query = useQuery({
    queryKey: keyFor(source, "attachment", file.id),
    queryFn: async () => preview(await callOn(source, attachmentRpc, { attachmentId: file.id })),
    enabled: !large,
    staleTime: Infinity,
    retry: false,
    retryOnMount: false,
  });
  const uri = query.data?.uri;
  const reason = large ? "Too large to preview"
    : query.error ? fileError(query.error.message, hosts?.hostName(source.hostId) ?? "This host")
    : broken ? "Couldn't load" : "Can't preview this type";
  const action = (label: string, press: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press}
      style={{ minHeight: heights.tap, minWidth: heights.tap, justifyContent: "center" }}>
      <Text style={{ ...font.body, color: colors.link }}>{label}</Text>
    </Pressable>
  );
  const browser = appUrl ? action("Open in browser", () => void openExternalUrl(`${appUrl}/api/attachments/${file.id}/download`)) : null;
  const box = imageBox(file);
  const frame = { width: box.width, minHeight: heights.tap, minWidth: heights.tap, maxWidth: "100%" as const };
  if (!large && (query.isPending || (broken && query.isFetching))) return (
    <View style={frame}>
      <SkeletonPulse accessibilityLabel={`Loading ${file.name}`} style={{ ...box, backgroundColor: colors.selected, borderRadius: radii.md }}>
        <View />
      </SkeletonPulse>
    </View>
  );
  if (!uri || broken) return (
    // Keep the reserved height on failure, including while retrying.
    <View style={{ ...frame, width: "100%", minHeight: 110, justifyContent: "center" }}>
      <View style={box} />
      <View accessibilityLabel={`File: ${file.name}`} style={{ position: "absolute", width: "100%", paddingHorizontal: space[3], paddingVertical: space[1], backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
          <Icon name="File" color={colors.textMuted} size={18} />
          <Text numberOfLines={1} style={{ flex: 1, ...font.body, color: colors.text }}>{file.name}</Text>
          <Text style={{ ...font.caption, color: colors.textMuted }}>{sizeText(file.size ?? query.data?.size)}</Text>
        </View>
        <Text style={{ ...font.caption, color: colors.textMuted }}>{reason}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[3] }}>
          {reason === "Couldn't load" ? action("Retry", () => { void query.refetch().then(() => setBroken(false)); }) : null}
          {browser}
        </View>
      </View>
    </View>
  );
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Image: ${file.name}`} onPress={() => {
        Image.getSize(uri, (width, height) => setNatural({ width, height }), () => setBroken(true));
        setOpen(true);
      }} style={frame}>
        <Image source={{ uri }} resizeMode="contain" style={box} onError={() => setBroken(true)} />
      </Pressable>
      <Modal title={file.name} open={open} onOpenChange={setOpen}>
        <Modal.Content>
          <Viewer uri={uri} natural={natural} />
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            {browser}
            {action("Close image", () => setOpen(false))}
          </View>
        </Modal.Content>
      </Modal>
    </>
  );
}

function Viewer({ uri, natural }: { uri: string; natural: { width?: number; height?: number } }) {
  const [actual, setActual] = useState(false);
  const { height } = useWindowDimensions();
  const picture = (
    <Pressable accessibilityRole="button" accessibilityLabel={actual ? "Fit image" : "Actual size"} onPress={() => setActual(!actual)}
      style={{ minWidth: heights.tap, minHeight: heights.tap }}>
      <Image source={{ uri }} resizeMode="contain" style={actual ? natural : { width: "100%", height: height * 0.55 }} />
    </Pressable>
  );
  return actual ? <ScrollView style={{ maxHeight: height * 0.55 }} nestedScrollEnabled><ScrollView horizontal>{picture}</ScrollView></ScrollView> : picture;
}
