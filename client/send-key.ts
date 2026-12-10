import { useSettings } from "@getpaseo/plugin/client";
import { keyboardSettings } from "../shared/contracts";
import { resolveSendKey, type SendKeySetting } from "./composer-keys";

// The device's "Send messages with" setting. Loading or unreadable: Paseo's default.
export function useSendKey(): SendKeySetting {
  const keyboard = useSettings(keyboardSettings);
  return keyboard.status === "ready" ? resolveSendKey(keyboard.values) : "paseo";
}
