// Copying and sharing links (issue #127). The clipboard is the SDK's `copyText` (Paseo 0.20; older
// SDKs lack it, so it is looked up, not imported, and the copy items hide). Sharing is React
// Native's `Share`, which Paseo hands plugins with the rest of react-native: the system share sheet
// on a phone (iOS, Android). The web gets Copy link only.
import * as sdkUi from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Platform, Share } from "react-native";

const copyText = (sdkUi as unknown as { copyText?: (text: string) => Promise<void> }).copyText;

export const canCopy = typeof copyText === "function";
// Not on the web: there React Native's Share needs the browser's, which desktop browsers mostly lack.
export const canShare = Platform.OS !== "web" && typeof (Share as { share?: unknown } | undefined)?.share === "function";

// True when copied; false when the clipboard refused or isn't there.
export async function copy(text: string): Promise<boolean> {
  if (!copyText) return false;
  try {
    await copyText(text);
    return true;
  } catch {
    return false;
  }
}

// True when the sheet opened (whatever was picked in it); false when sharing failed.
export async function share(title: string, url: string): Promise<boolean> {
  if (!canShare) return false;
  try {
    // iOS shares `url` as a link and the message as text; Android has only the message.
    await Share.share({ title, message: `${title}\n${url}`, url }, { subject: title, dialogTitle: title });
    return true;
  } catch {
    return false;
  }
}

// How long "Link copied" stays where the button was.
export const COPIED_MS = 1_500;

// A confirmation that replaces the pressed control's label for a moment: `flash("link")`, then
// `shown === "link"` until it ends.
export function useFlash(): { shown: string | null; flash(key: string): void } {
  const [shown, setShown] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return {
    shown,
    flash(key) {
      if (timer.current) clearTimeout(timer.current);
      setShown(key);
      timer.current = setTimeout(() => setShown(null), COPIED_MS);
    },
  };
}
