// Opening Paseo's own workspaces, agents, terminals and projects from the Multica navigation and the
// ticket page (issue #63), on whichever host a row belongs to. A sidebar view gets Paseo's
// navigation with refs; a screen gets `navigation.openWorkspace` / `openAgent` with ids, and opens
// terminals and projects through the refs `usePaseo()` hands out. What the app doesn't offer is
// left out, so the caller hides that action instead of failing.
import type { PluginHostNavigationActions, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import type { AgentRef, ProjectRef, TerminalRef, WorkspaceRef } from "@getpaseo/plugin/client";
import * as sdkClient from "@getpaseo/plugin/client";
import { usePaseo, useTerminals } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { Component, createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

// What the surface hands over: a screen's optional navigation, or a sidebar view's.
export type PaseoNavInput =
  | { kind: "screen"; hostId: string; navigation?: PluginHostNavigationActions & { supportsFocusHost?: boolean } }
  | { kind: "sidebar"; hostId: string; navigation: PluginSidebarViewProps["navigation"]; active: PluginSidebarViewProps["active"] };

export interface NewTerminal {
  workspace: WorkspaceRef;
  // Absolute, from a server check (client/ticket-workspaces.tsx); omitted: the workspace directory.
  cwd?: string;
  name?: string;
}

export interface PaseoNav {
  openWorkspace: ((ref: WorkspaceRef) => void) | null;
  openAgent: ((ref: AgentRef) => void) | null;
  openTerminal: (ref: TerminalRef) => void;
  openProject: ((ref: ProjectRef) => void) | null;
  // Creates a terminal in an existing workspace and opens it once Paseo lists it.
  newTerminal: (input: NewTerminal) => Promise<void>;
  // The workspace and agent Paseo shows (sidebar views only), by ref key.
  active: { workspace: string | null; agent: string | null };
}

const PaseoNavContext = createContext<PaseoNav | null>(null);

export function usePaseoNav(): PaseoNav | null {
  return useContext(PaseoNavContext);
}

// The plugin state hooks exist from Paseo 0.16; an app without them gets no Paseo section.
export const hasPaseoHooks = typeof useTerminals === "function";

const FOCUS_TIMEOUT_MS = 5_000;

interface Pending {
  workspace: WorkspaceRef;
  terminalId: string;
  at: number;
}

export function PaseoNavProvider({ input, children }: { input?: PaseoNavInput; children: ReactNode }) {
  const paseo = usePaseo();
  const toast = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  // Callers build `input` inline; what it carries is what the memo depends on.
  const navigation = input?.navigation;
  const active = input?.kind === "sidebar" ? input.active : null;
  const screenHost = input?.hostId ?? null;
  const nav = useMemo<PaseoNav | null>(() => {
    if (!input || !hasPaseoHooks) return null;
    const focusTerminal = (ref: TerminalRef) => {
      if (input.kind === "sidebar") return input.navigation.openTerminal(ref);
      const handle = paseo.terminals.ref(ref) as { focus?: () => void };
      if (typeof handle.focus === "function") handle.focus();
    };
    const openProject = (ref: ProjectRef) => {
      if (input.kind === "sidebar") return input.navigation.openProject(ref);
      const handle = paseo.projects?.ref?.(ref) as { open?: () => void } | undefined;
      handle?.open?.();
    };
    let openWorkspace: PaseoNav["openWorkspace"] = null;
    let openAgent: PaseoNav["openAgent"] = null;
    if (input.kind === "sidebar") {
      openWorkspace = (ref) => input.navigation.openWorkspace(ref);
      openAgent = (ref) => input.navigation.openAgent(ref);
    } else if (input.navigation) {
      const navigation = input.navigation;
      // Another host's row also selects that host in Paseo's sidebar, where the client can.
      const focus = (hostId: string) => (navigation.supportsFocusHost && hostId !== input.hostId ? { focusHost: true } : {});
      openWorkspace = (ref) => navigation.openWorkspace({ workspaceId: ref.id, serverId: ref.hostId, ...focus(ref.hostId) });
      openAgent = (ref) => navigation.openAgent({ agentId: ref.id, serverId: ref.hostId, ...focus(ref.hostId) });
    }
    return {
      openWorkspace,
      openAgent,
      openTerminal: focusTerminal,
      openProject: input.kind === "sidebar" || typeof paseo.projects?.ref === "function" ? openProject : null,
      async newTerminal({ workspace, cwd, name }) {
        try {
          const terminal = await paseo.workspaces.ref(workspace).terminals.create({ ...(cwd ? { cwd } : {}), ...(name ? { name } : {}) });
          setPending({ workspace, terminalId: terminal.id, at: Date.now() });
        } catch (error) {
          toast.error(`Couldn't open a terminal: ${(error as Error).message}`);
        }
      },
      active: input.kind === "sidebar" ? { workspace: input.active.workspace?.key ?? null, agent: input.active.agent?.key ?? null } : { workspace: null, agent: null },
    };
  }, [input?.kind, navigation, active, screenHost, paseo]);
  return (
    <PaseoNavContext.Provider value={nav}>
      {children}
      {nav && pending ? (
        <TerminalsBoundary key={`${pending.terminalId}`} fallback={<FallbackOpen pending={pending} nav={nav} done={() => setPending(null)} />}>
          {pending.workspace.hostId === screenHost && hasLayout ? (
            <FocusWithLayout pending={pending} nav={nav} done={() => setPending(null)} />
          ) : (
            <FocusWhenListed pending={pending} nav={nav} done={() => setPending(null)} />
          )}
        </TerminalsBoundary>
      ) : null}
    </PaseoNavContext.Provider>
  );
}

// Workspace layouts (Paseo 0.19+) for this installation's own host, read through a local shape so
// this compiles against the oldest SDK too (npm run compat).
interface WorkspaceLayoutHook {
  (workspaceId: string): { open(input: { panelId: string; params: Record<string, unknown> }): unknown };
}
const useWorkspaceLayout = (sdkClient as unknown as { useWorkspaceLayout?: WorkspaceLayoutHook }).useWorkspaceLayout;
const hasLayout = typeof useWorkspaceLayout === "function";
const REVEAL_DELAY_MS = 400;

// Paseo opens a terminal by its ref, which exists once the host's terminal list has it: wait for it,
// then open it. A host that doesn't list terminals, or a slow one, gets its workspace opened instead,
// where Paseo adds a tab for the new terminal. In a workspace that was already open, Paseo can keep
// showing the tab it showed last, so on this installation's host the new tab is also revealed
// through the workspace's layout once the workspace is on screen.
function FocusWithLayout(props: { pending: Pending; nav: PaseoNav; done(): void }) {
  const layout = useWorkspaceLayout!(props.pending.workspace.id);
  const reveal = () =>
    setTimeout(() => {
      try {
        layout.open({ panelId: "paseo/terminal", params: { terminalId: props.pending.terminalId } });
      } catch {
        // The client doesn't know the workspace yet, or the app has no such panel: Paseo's own choice stands.
      }
    }, REVEAL_DELAY_MS);
  return <FocusWhenListed {...props} afterOpen={reveal} />;
}

function FocusWhenListed({ pending, nav, done, afterOpen }: { pending: Pending; nav: PaseoNav; done(): void; afterOpen?: () => void }) {
  const refs = useTerminals({ hosts: [pending.workspace.hostId], where: (terminal) => terminal.ref.id === pending.terminalId });
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || !refs[0]) return;
    handled.current = true;
    nav.openTerminal(refs[0]);
    afterOpen?.();
    done();
  }, [refs[0]]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (handled.current) return;
      handled.current = true;
      nav.openWorkspace?.(pending.workspace);
      afterOpen?.();
      done();
    }, Math.max(0, pending.at + FOCUS_TIMEOUT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [pending.terminalId]);
  return null;
}

function FallbackOpen({ pending, nav, done }: { pending: Pending; nav: PaseoNav; done(): void }) {
  useEffect(() => {
    nav.openWorkspace?.(pending.workspace);
    done();
  }, [pending.terminalId]);
  return null;
}

// `useTerminals` throws for a host without the `terminalCollection` capability; this shows the
// fallback instead of taking the surface down.
export class TerminalsBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {}
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
