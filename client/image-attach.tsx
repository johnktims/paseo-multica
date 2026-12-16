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
import { createPartCollector, FRAME_PART, holdDraft, releaseDraft, IMAGE_LIMIT, imagesLabel, sizeLabel, type PendingImage, type PickedImage } from "./pending-images";
import { addImages, previewOf, removeImage, retryImage, usePendingImages } from "./pending-images-store";
import { useOptionalShownHosts } from "./hosts";
import { useCompactKeys } from "./shortcut-runtime";
import { callOn, keyFor, useSource } from "./source";
import { TAP_SIZE, TapTarget } from "./tap-target";
import { font, heights, iconSize, radii, space } from "./tokens";

interface FrameProps {
  html: string;
  autoHeight?: false;
  height?: number;
  scrollEnabled?: boolean;
  onMessage?(message: unknown): void;
  onError?(event: { type: string; message: string; direction?: string }): void;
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

// The script both frames share: check, reshape and post files to the plugin. A pasted image the host
// can't take as it is (a photo too big, a HEIC or TIFF from the clipboard) is drawn into a canvas and
// sent as a JPEG, scaled down until it fits; anything that can't be decoded goes as it is and is
// refused with a reason. Picked and dropped files are never changed. One paste posts each image
// once: the files list, not every representation. "hold" and "release" keep the composer open while
// a tap is in flight (holdDraft).
function sharedScript(): string {
  return `const LIMIT=${IMAGE_LIMIT},PART=${FRAME_PART},TYPES=${JSON.stringify(STAGED_IMAGE_TYPES)};
const post=(m)=>window.parent.postMessage(m,"*");
const named=(file)=>file&&!file.name?new File([file],"pasted-image."+((file.type.split("/")[1]||"png").replace("jpeg","jpg")),{type:file.type}):file;
async function reshape(file){
  if(TYPES.includes(file.type)&&file.size<=LIMIT)return file;
  if(!String(file.type).startsWith("image/")||typeof createImageBitmap!=="function")return file;
  try{
    const bitmap=await createImageBitmap(file);
    let scale=Math.min(1,4096/Math.max(bitmap.width,bitmap.height));
    for(let i=0;i<4;i++){
      const c=document.createElement("canvas");c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));
      c.getContext("2d").drawImage(bitmap,0,0,c.width,c.height);
      const blob=await new Promise((done)=>c.toBlob(done,"image/jpeg",0.85));
      if(blob&&blob.size<=LIMIT)return new File([blob],(file.name||"pasted-image").replace(/\\.[^.]*$/,"")+".jpg",{type:"image/jpeg"});
      scale*=0.7;
    }
  }catch(e){}
  return file;
}
// The composer is held while a tap is in flight (tapHeld) or any file is still being reshaped, read or
// posted (inFlight); it is let go only when both are done, after the last piece or refusal is posted.
let tapHeld=false,inFlight=0,holding=false;
function settle(){
  const busy=tapHeld||inFlight>0;
  if(busy&&!holding){holding=true;post({type:"hold"})}
  else if(!busy&&holding){holding=false;post({type:"release"})}
}
function hold(){tapHeld=true;settle()}
function release(){tapHeld=false;settle()}
// Only clipboard images are reshaped; a picked or dropped file goes as it is or is refused.
function send(files,fromClipboard){
  for(const picked of files){
    if(!picked)continue;
    inFlight++;settle();
    let finished=false;
    const done=()=>{if(finished)return;finished=true;inFlight--;settle()};
    (fromClipboard?reshape(picked):Promise.resolve(picked)).then((file)=>{
      if(file.size>LIMIT||!TYPES.includes(file.type)){post({type:"refused",name:file.name||"",fileType:file.type||"",size:file.size});done();return}
      const r=new FileReader();
      r.onload=()=>{
        try{
          const s=String(r.result),data=s.slice(s.indexOf(",")+1),meta={name:file.name||"",fileType:file.type,size:file.size};
          // Paseo drops a page message over 4 MB, so a bigger image goes in pieces the plugin joins.
          if(data.length<=PART){post({type:"file",...meta,data});return}
          const id=Math.random().toString(36).slice(2),count=Math.ceil(data.length/PART);
          for(let i=0;i<count;i++)post({type:"part",id,index:i,count,...meta,data:data.slice(i*PART,(i+1)*PART)});
        }finally{done()}
      };
      r.onerror=()=>{post({type:"error",name:file.name||"",message:"Couldn't read the file"});done()};
      r.onabort=r.onerror;
      r.readAsDataURL(file);
    }).catch(()=>{post({type:"error",name:picked.name||"",message:"Couldn't read the file"});done()});
  }
}
function pasted(e){
  const data=e.clipboardData;if(!data)return false;
  let files=Array.from(data.files||[]);
  if(!files.length)files=Array.from(data.items||[]).filter((i)=>i.kind==="file").map((i)=>i.getAsFile());
  files=files.filter(Boolean).map(named);
  if(!files.length)return false;
  e.preventDefault();send(files,true);return true;
}`;
}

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
${sharedScript()}
const b=document.getElementById("b"),f=document.getElementById("f");
b.addEventListener("pointerdown",hold);
b.addEventListener("click",()=>{hold();f.value="";f.click()});
f.addEventListener("change",()=>{send(Array.from(f.files||[]),false);release()});
f.addEventListener("cancel",release);
document.addEventListener("paste",pasted);
b.addEventListener("dragover",(e)=>{e.preventDefault();b.classList.add("drag")});
b.addEventListener("dragleave",()=>b.classList.remove("drag"));
b.addEventListener("drop",(e)=>{e.preventDefault();b.classList.remove("drag");send(Array.from((e.dataTransfer&&e.dataTransfer.files)||[]),false)});
document.body.dataset.ready="1";post({type:"ready"});
</script>`;
}

// The Paste image button (SWE-1679). A phone's text box can't take an image from the clipboard (React
// Native's TextInput drops it and Paseo has no clipboard-image API), so this frame reads it on a tap:
// navigator.clipboard.read(), which on iOS shows the system's Paste confirmation over the button. Each
// clipboard item gives one image (PNG preferred over its other representations). Where the page may
// not read the clipboard (refused, or an older web view), the button turns into a paste target: touch
// and hold it, then tap Paste in the system menu, and the paste event brings the files. It never reads
// the clipboard unless tapped.
function pasteFrameHtml(colors: { icon: string; hover: string; focus: string }): string {
  return `<style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden}
#p{box-sizing:border-box;width:${TAP_SIZE}px;height:${TAP_SIZE}px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:${colors.icon};caret-color:transparent;outline:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;font-size:0}
#p[contenteditable]{-webkit-user-select:text;user-select:text}
span{width:${SIZE}px;height:${SIZE}px;display:flex;align-items:center;justify-content:center;border-radius:6px;pointer-events:none}
#p:hover span,#p.target span{background:${colors.hover}}
#p:focus-visible span,#p.target span{outline:2px solid ${colors.focus};outline-offset:-2px}
</style>
<div id="p" role="button" tabindex="0" aria-label="Paste image" title="Paste an image from the clipboard">
<span contenteditable="false"><svg width="${iconSize.md}" height="${iconSize.md}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="11" width="8" height="7" rx="1"/></svg></span>
</div>
<script>
${sharedScript()}
const p=document.getElementById("p");
const PREFER=["image/png","image/jpeg","image/webp","image/gif"];
let busy=false;
function target(){
  // The fallback: an editable spot that takes the system's Paste. No keyboard comes up for it.
  p.setAttribute("contenteditable","true");p.setAttribute("inputmode","none");p.classList.add("target");p.focus();
}
async function read(){
  if(busy)return;
  hold();
  if(!navigator.clipboard||typeof navigator.clipboard.read!=="function"){target();post({type:"paste-denied",reason:"unavailable"});return}
  busy=true;
  try{
    const items=await navigator.clipboard.read();
    const files=[];
    for(const item of items){
      const types=Array.from(item.types||[]);
      const type=PREFER.find((t)=>types.includes(t))||types.find((t)=>t.startsWith("image/"));
      if(!type)continue;
      const blob=await item.getType(type);
      files.push(named(new File([blob],"",{type:blob.type||type})));
    }
    if(files.length)send(files,true);else post({type:"paste-empty"});
    release();
  }catch(e){
    // Still held: the target waits for the system's Paste, and lets go when it is left.
    target();post({type:"paste-denied",reason:(e&&e.name)||"error"});
  }finally{busy=false}
}
p.addEventListener("pointerdown",hold);
p.addEventListener("click",()=>{if(!p.classList.contains("target"))read()});
p.addEventListener("keydown",(e)=>{if((e.key==="Enter"||e.key===" ")&&!p.classList.contains("target")){e.preventDefault();read()}});
// Back to a button once the system's Paste has landed or the target is left, so the next tap reads again.
function reset(){release();p.removeAttribute("contenteditable");p.removeAttribute("inputmode");p.classList.remove("target");p.textContent="";p.appendChild(icon)}
const icon=p.firstElementChild;
p.addEventListener("blur",()=>{if(p.classList.contains("target"))reset()});
document.addEventListener("paste",(e)=>{if(!pasted(e)){e.preventDefault();post({type:"paste-empty"})}else if(p.classList.contains("target"))p.blur()});
// Nothing typed or dropped lands in the target.
p.addEventListener("beforeinput",(e)=>{if(e.inputType!=="insertFromPaste")e.preventDefault()});
p.addEventListener("drop",(e)=>e.preventDefault());
document.body.dataset.ready="1";post({type:"ready"});
</script>`;
}

type FrameMessage =
  | { kind: "file"; image: PickedImage }
  | { kind: "refused"; image: Omit<PickedImage, "data"> }
  | { kind: "error"; text: string }
  // The Paste image button found no image on the clipboard, or couldn't read it.
  | { kind: "paste-empty" }
  | { kind: "paste-denied" }
  // A tap on a frame is in flight; keep the composer open until it lets go.
  | { kind: "hold" }
  | { kind: "release" };

export function parseMessage(message: unknown, parts?: ReturnType<typeof createPartCollector>): FrameMessage | null {
  if (!message || typeof message !== "object") return null;
  const value = message as Record<string, unknown>;
  if (value.type === "part") {
    const image = parts?.add(value);
    return image ? { kind: "file", image } : null;
  }
  const name = typeof value.name === "string" ? value.name.slice(0, 200) : "";
  const type = typeof value.fileType === "string" ? value.fileType : "";
  const size = typeof value.size === "number" ? value.size : 0;
  if (value.type === "file" && typeof value.data === "string") return { kind: "file", image: { name, type, size, data: value.data } };
  if (value.type === "refused") return { kind: "refused", image: { name, type, size } };
  if (value.type === "error") return { kind: "error", text: `${name || "The file"}: ${typeof value.message === "string" ? value.message : "couldn't be read"}` };
  if (value.type === "paste-empty") return { kind: "paste-empty" };
  if (value.type === "paste-denied") return { kind: "paste-denied" };
  if (value.type === "hold") return { kind: "hold" };
  if (value.type === "release") return { kind: "release" };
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

// What a frame's messages do: stage the images on the draft (only the draft's images change; its text
// is never touched), or say why nothing was added.
function useFrameMessages(draftKey: string): { onMessage(message: unknown): void; onError(event: { type: string; message: string; direction?: string }): void } {
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const toast = useToast();
  const hostName = hosts?.label(source.hostId) ?? "This host";
  const parts = useMemo(() => createPartCollector(), []);
  // A message Paseo dropped (too big, say) would otherwise vanish without a word.
  const onError = (event: { type: string; direction?: string }) => {
    if (event.type === "message" && event.direction === "inbound") toast.error("That image was too big to pass on; try a smaller one.");
  };
  const onMessage = (message: unknown) => {
    const parsed = parseMessage(message, parts);
    if (!parsed) return;
    if (parsed.kind === "error") return toast.error(parsed.text);
    if (parsed.kind === "hold") return holdDraft(draftKey);
    if (parsed.kind === "release") return releaseDraft(draftKey);
    if (parsed.kind === "paste-empty") return toast.show(PASTE_EMPTY);
    if (parsed.kind === "paste-denied") return toast.show(PASTE_DENIED);
    const refused = addImages(draftKey, source, hostName, parsed.kind === "file" ? [parsed.image] : [{ ...parsed.image, data: "" }]);
    for (const reason of refused) toast.error(reason);
  };
  return { onMessage, onError };
}

export const PASTE_EMPTY = "No image on the clipboard. Copy a photo or screenshot, then tap Paste image.";
export const PASTE_DENIED = "Paseo can't read the clipboard here. Touch and hold Paste image, then tap Paste.";

export function AttachButton({ theme, draftKey, blocked = null }: { theme: PluginTheme; draftKey: string; blocked?: string | null }) {
  const colors = paletteOf(theme);
  const toast = useToast();
  const { onMessage, onError } = useFrameMessages(draftKey);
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
  return (
    <View accessibilityLabel="Attach images" style={{ width: TAP_SIZE, height: TAP_SIZE, margin: PULL }}>
      <HtmlFrame html={html} autoHeight={false} height={TAP_SIZE} scrollEnabled={false} onMessage={onMessage} onError={onError} testID="attach-images" />
    </View>
  );
}

// Paste image (SWE-1679), beside the paperclip where there is no hardware keyboard to paste with:
// on a phone layout, and always in the native apps. Hidden wherever the paperclip is dimmed.
export function PasteImageButton({ theme, draftKey, blocked = null }: { theme: PluginTheme; draftKey: string; blocked?: string | null }) {
  const colors = paletteOf(theme);
  const compact = useCompactKeys();
  const html = useMemo(() => pasteFrameHtml({ icon: colors.textMuted, hover: colors.pressed, focus: colors.focusRing }), [colors.textMuted, colors.pressed, colors.focusRing]);
  const { onMessage, onError } = useFrameMessages(draftKey);
  if (!HtmlFrame || blocked || !(compact || Platform.OS !== "web")) return null;
  return (
    <View accessibilityLabel="Paste image" style={{ width: TAP_SIZE, height: TAP_SIZE, margin: PULL }}>
      <HtmlFrame html={html} autoHeight={false} height={TAP_SIZE} scrollEnabled={false} onMessage={onMessage} onError={onError} testID="paste-image" />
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
