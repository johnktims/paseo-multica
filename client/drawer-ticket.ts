import type { PluginOpenScreenInput, PluginScreenLocation, PluginScreenParams } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";

export const DRAWER_TICKET = "drawerTicket";

type DrawerState = {
  sequence: number;
  visible: Map<string, string>;
  tickets: Map<string, (params: PluginScreenParams) => void>;
};

const KEY = Symbol.for("paseo-plugin-multica.drawer-ticket.v1");

function drawerState(): DrawerState {
  const scope = globalThis as unknown as Record<symbol, DrawerState | undefined>;
  return (scope[KEY] ??= { sequence: 0, visible: new Map(), tickets: new Map() });
}

// Paseo reports the current screen to its sidebar header item. Mounted ticket pages alone
// cannot tell us which page is on top of the host's navigation stack.
export function useVisibleDrawerTicket(host: string, current: PluginScreenLocation | null) {
  const token = current?.screenId === "issue" ? current.params[DRAWER_TICKET] : undefined;
  useEffect(() => {
    if (!token) return;
    const { visible } = drawerState();
    visible.set(host, token);
    return () => {
      if (visible.get(host) === token) visible.delete(host);
    };
  }, [host, token]);
}

export function openDrawerSelection(host: string, input: PluginOpenScreenInput, open: (host: string, input: PluginOpenScreenInput) => void) {
  if (input.screenId !== "issue" || !input.params?.issueId) {
    open(host, input);
    return;
  }
  const state = drawerState();
  const visible = state.visible.get(host);
  const switchTicket = visible ? state.tickets.get(visible) : undefined;
  if (switchTicket) {
    switchTicket(input.params);
    return;
  }
  state.sequence += 1;
  const token = `${Date.now()}-${state.sequence}`;
  open(host, { ...input, params: { ...input.params, [DRAWER_TICKET]: token } });
}

export function useDrawerSelection(params: PluginScreenParams, canReuse: boolean): PluginScreenParams {
  const token = canReuse ? params[DRAWER_TICKET] : undefined;
  const [selection, setSelection] = useState<{ token: string; params: PluginScreenParams } | null>(null);
  useEffect(() => {
    if (!token) return;
    const { tickets } = drawerState();
    const select = (next: PluginScreenParams) => setSelection({ token, params: next });
    tickets.set(token, select);
    return () => {
      if (tickets.get(token) === select) tickets.delete(token);
    };
  }, [token]);
  return token && selection?.token === token ? selection.params : params;
}
