// The composer's image controls (SWE-1658): the attach button and the row of pending images.
//
// Paseo gives plugins no file picker or clipboard images, and plugin code may not touch the DOM, so
// the button is drawn in Paseo's sandboxed HtmlFrame: a page with one button and a hidden file input.
// Pressing it opens the system picker (browser, desktop app, and the phone's web view where it allows
// file inputs); while it has focus (after a click, or Tab), pasting a screenshot or dropping an image
// on it attaches that too. The page reads the files and posts their bytes to the plugin, which stages
// them on the message's host (pending-images-store.ts). An app without HtmlFrame shows no button.
import type { PluginTheme } from "@getpaseo/plugin";
import * as PaseoUi from "@getpaseo/plugin/client/ui";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, type ComponentType } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";
import { imageSupportRpc, STAGED_IMAGE_TYPES, type StagedFile } from "../shared/contracts";
import { Spinner } from "./motion-views";
import { paletteOf } from "./palette";
import { IMAGE_LIMIT, imagesLabel, sizeLabel, type PendingImage, type PickedImage } from "./pending-images";
import { addImages, previewOf, removeImage, retryImage, usePendingImages } from "./pending-images-store";
import { useOptionalShownHosts } from "./hosts";
import { callOn, keyFor, useSource } from "./source";
import { TAP_SIZE, TapTarget } from "./tap-target";
import { font, heights, iconSize, radii, space } from "./tokens";

interface FrameProps {
  html: string;
  autoHeight?: false;
  height?: number;
  scrollEnabled?: boolean;
  onMessage?(message: unknown): void;
  testID?: string;
}

// Undefined in apps older than HtmlFrame.
const HtmlFrame = (PaseoUi as unknown as Record<string, unknown>).HtmlFrame as ComponentType<FrameProps> | undefined;

export function canAttachImages(): boolean {
  return typeof HtmlFrame === "function" || (typeof HtmlFrame === "object" && HtmlFrame !== null);
}

const SIZE = heights.button;
// The frame is the whole 44 × 44 tap target, drawn at SIZE and pulled back by a negative margin, as
// TapTarget does (tap-target.tsx).
const PULL = -(TAP_SIZE - SIZE) / 2;

// The page in the frame. Colours come from the palette (passed in), never literals here.
function frameHtml(colors: { icon: string; hover: string; focus: string }): string {
  const accept = STAGED_IMAGE_TYPES.join(",");
  return `<style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden}
button{all:unset;box-sizing:border-box;width:${TAP_SIZE}px;height:${TAP_SIZE}px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:${colors.icon}}
span{width:${SIZE}px;height:${SIZE}px;display:flex;align-items:center;justify-content:center;border-radius:6px}
button:hover span,button.drag span{background:${colors.hover}}
button:focus-visible span{outline:2px solid ${colors.focus};outline-offset:-2px}
</style>
<button id="b" type="button" aria-label="Attach images" title="Attach images. Click here, then paste to attach a screenshot.">
<span><svg width="${iconSize.md}" height="${iconSize.md}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg></span>
</button>
<input id="f" type="file" accept="${accept}" multiple hidden>
<script>
const b=document.getElementById("b"),f=document.getElementById("f"),LIMIT=${IMAGE_LIMIT};
const post=(m)=>window.parent.postMessage(m,"*");
function send(files){
  for(const file of files){
    if(!file)continue;
    if(file.size>LIMIT||!${JSON.stringify(STAGED_IMAGE_TYPES)}.includes(file.type)){post({type:"refused",name:file.name||"",fileType:file.type||"",size:file.size});continue}
    const r=new FileReader();
    r.onload=()=>{const s=String(r.result);post({type:"file",name:file.name||"",fileType:file.type,size:file.size,data:s.slice(s.indexOf(",")+1)})};
    r.onerror=()=>post({type:"error",name:file.name||"",message:"Couldn't read the file"});
    r.readAsDataURL(file);
  }
}
b.addEventListener("click",()=>{f.value="";f.click()});
f.addEventListener("change",()=>send(Array.from(f.files||[])));
document.addEventListener("paste",(e)=>{const items=Array.from((e.clipboardData&&e.clipboardData.items)||[]).filter((i)=>i.kind==="file").map((i)=>{const file=i.getAsFile();return file&&!file.name?new File([file],"pasted-image."+(file.type.split("/")[1]||"png"),{type:file.type}):file});if(items.length){e.preventDefault();send(items)}});
b.addEventListener("dragover",(e)=>{e.preventDefault();b.classList.add("drag")});
b.addEventListener("dragleave",()=>b.classList.remove("drag"));
b.addEventListener("drop",(e)=>{e.preventDefault();b.classList.remove("drag");send(Array.from((e.dataTransfer&&e.dataTransfer.files)||[]))});
document.body.dataset.ready="1";post({type:"ready"});
</script>`;
}

function parseMessage(message: unknown): { kind: "file"; image: PickedImage } | { kind: "refused"; image: Omit<PickedImage, "data"> } | { kind: "error"; text: string } | null {
  if (!message || typeof message !== "object") return null;
  const value = message as Record<string, unknown>;
  const name = typeof value.name === "string" ? value.name.slice(0, 200) : "";
  const type = typeof value.fileType === "string" ? value.fileType : "";
  const size = typeof value.size === "number" ? value.size : 0;
  if (value.type === "file" && typeof value.data === "string") return { kind: "file", image: { name, type, size, data: value.data } };
  if (value.type === "refused") return { kind: "refused", image: { name, type, size } };
  if (value.type === "error") return { kind: "error", text: `${name || "The file"}: ${typeof value.message === "string" ? value.message : "couldn't be read"}` };
  return null;
}

// The paperclip. `draftKey` is the composer's draft; images are staged on the surrounding source's host.
// Why this composer's message can't carry images, or null: the app has no picker, or the host
// knows the destination refuses them (a local ticket with no agent, an agent whose provider refused
// images). Asked of the host per ticket or chat; an older host that doesn't know says nothing.
export function useImageLimit(issueId: string, parentId: string | null): string | null {
  const source = useSource();
  const chatId = issueId.startsWith("chat:") ? issueId.slice("chat:".length) : null;
  const input = chatId ? (chatId.startsWith("new:") ? null : { chatId }) : { issueId, parentId };
  const support = useQuery({
    queryKey: keyFor(source, "image-support", issueId, parentId),
    queryFn: () => callOn(source, imageSupportRpc, input ?? {}).catch(() => ({ reason: null })),
    enabled: Boolean(HtmlFrame && input),
    staleTime: 30_000,
  });
  if (!HtmlFrame) return NO_PICKER;
  return support.data?.reason ?? null;
}

export function AttachButton({ theme, draftKey, blocked = null }: { theme: PluginTheme; draftKey: string; blocked?: string | null }) {
  const colors = paletteOf(theme);
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const toast = useToast();
  const hostName = hosts?.label(source.hostId) ?? "This host";
  const html = useMemo(() => frameHtml({ icon: colors.textMuted, hover: colors.pressed, focus: colors.focusRing }), [colors.textMuted, colors.pressed, colors.focusRing]);
  // Can't attach here: the paperclip stays, dimmed, and says why when tapped.
  if (!HtmlFrame || blocked) {
    const reason = blocked ?? NO_PICKER;
    return (
      <TapTarget size={heights.button} label={`Attach images: ${reason}`} onPress={() => toast.show(reason)} face={(pressed) => ({ borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent", opacity: 0.45 })}>
        <Icon name="Paperclip" size={iconSize.sm} color={colors.textMuted} />
      </TapTarget>
    );
  }
  const onMessage = (message: unknown) => {
    const parsed = parseMessage(message);
    if (!parsed) return;
    if (parsed.kind === "error") return toast.error(parsed.text);
    const refused = addImages(draftKey, source, hostName, parsed.kind === "file" ? [parsed.image] : [{ ...parsed.image, data: "" }]);
    for (const reason of refused) toast.error(reason);
  };
  return (
    <View accessibilityLabel="Attach images" style={{ width: TAP_SIZE, height: TAP_SIZE, margin: PULL }}>
      <HtmlFrame html={html} autoHeight={false} height={TAP_SIZE} scrollEnabled={false} onMessage={onMessage} testID="attach-images" />
    </View>
  );
}

// The images waiting to go with the message: thumbnail, progress, the error with Retry, and Remove.
export function PendingImagesRow({ theme, draftKey }: { theme: PluginTheme; draftKey: string }) {
  const images = usePendingImages(draftKey);
  if (images.length === 0) return null;
  return (
    <View accessibilityLabel="Images to send" style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
      {images.map((image) => (
        <PendingTile key={image.key} theme={theme} draftKey={draftKey} image={image} />
      ))}
    </View>
  );
}

const TILE = 64;

function PendingTile({ theme, draftKey, image }: { theme: PluginTheme; draftKey: string; image: PendingImage }) {
  const colors = paletteOf(theme);
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const hostName = hosts?.label(source.hostId) ?? "This host";
  const failed = image.state === "failed";
  const status = image.state === "staging" ? "uploading" : failed ? `not attached: ${image.error}` : "ready";
  return (
    <View accessibilityLabel={`${image.name}, ${sizeLabel(image.size)}, ${status}`} style={{ width: failed ? undefined : TILE, maxWidth: failed ? 260 : TILE, gap: space[1] }}>
      <View style={{ width: TILE, height: TILE, borderRadius: radii.md, borderWidth: 1, borderColor: failed ? colors.danger : colors.inputBorder, backgroundColor: colors.control, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
        {image.preview ? <Image source={{ uri: image.preview }} resizeMode="cover" style={{ width: TILE, height: TILE, opacity: image.state === "ready" ? 1 : 0.5 }} /> : <Icon name="Image" size={iconSize.md} color={colors.textMuted} />}
        {image.state === "staging" && (
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
            <Spinner color={colors.text} size={16} testID="image-uploading" />
          </View>
        )}
        <View style={{ position: "absolute", top: 2, right: 2 }}>
          <TapTarget size={20} label={`Remove ${image.name}`} onPress={() => removeImage(draftKey, image.key)} face={(pressed) => ({ borderRadius: radii.full, backgroundColor: pressed ? colors.pressed : colors.surface, borderWidth: 1, borderColor: colors.inputBorder })}>
            <Icon name="X" size={12} color={colors.text} />
          </TapTarget>
        </View>
      </View>
      {failed ? (
        <View style={{ gap: space[1] }}>
          <Text numberOfLines={3} style={{ ...font.caption, color: colors.danger }}>{image.error}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Retry ${image.name}`} hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }} onPress={() => retryImage(draftKey, source, hostName, image.key)} style={({ pressed }) => ({ alignSelf: "flex-start", height: heights.chip, justifyContent: "center", paddingHorizontal: space[2], borderRadius: radii.full, backgroundColor: pressed ? colors.pressed : colors.control })}>
            <Text style={{ ...font.label, color: colors.text }}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <Text numberOfLines={1} style={{ ...font.caption, color: colors.textMuted }}>{image.state === "staging" ? "Uploading…" : sizeLabel(image.size)}</Text>
      )}
    </View>
  );
}

// Said in the composer when the host's app can't pick files.
export const NO_PICKER = Platform.OS === "web" ? "This Paseo app can't attach images; update Paseo" : "This Paseo app can't attach images on this device";

// A message's images while it is in the outbox: the thumbnails picked (this session), else a chip.
export function OutboxImages({ theme, files }: { theme: PluginTheme; files: readonly StagedFile[] | null | undefined }) {
  const colors = paletteOf(theme);
  if (!files?.length) return null;
  return (
    <View accessibilityLabel={imagesLabel(files.length)} style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
      {files.map((file) => {
        const uri = previewOf(file.id);
        return uri ? (
          <Image key={file.id} accessibilityLabel={file.name} source={{ uri }} resizeMode="cover" style={{ width: 96, height: 72, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border }} />
        ) : (
          <View key={file.id} style={{ flexDirection: "row", alignItems: "center", gap: space[1], height: heights.chip, paddingHorizontal: space[2], borderRadius: radii.full, backgroundColor: colors.control }}>
            <Icon name="Image" size={iconSize.sm} color={colors.textMuted} />
            <Text numberOfLines={1} style={{ ...font.caption, color: colors.text, maxWidth: 160 }}>{file.name}</Text>
          </View>
        );
      })}
    </View>
  );
}
