// The SDK's Modal, keeping this plugin's contexts. On a phone the host renders Modal.Content as a
// sheet outside the plugin's React tree, so the source and shown hosts are captured where the
// content is declared and provided again inside the sheet, with the layout the key handling reads.
import { useState } from "react";
import { Modal as SdkModal, type ModalContentProps } from "@getpaseo/plugin/client/ui";
import { ShownHostsProvider, useOptionalShownHosts } from "./hosts";
import { CompactKeysContext, useCompactKeys } from "./shortcut-runtime";
import { SourceProvider, useOptionalSource } from "./source";
import { space } from "./tokens";
import { useLayer } from "./layers";

// Multica's dialogs sit 20 px in, with 12 px between their parts (the SDK's default is 24 and 16).
const DIALOG_BODY = { padding: space[5], gap: space[3] };

function Content({ children, contentContainerStyle = DIALOG_BODY, ...props }: ModalContentProps) {
  const source = useOptionalSource();
  const hosts = useOptionalShownHosts();
  const compact = useCompactKeys();
  const inner = (
    <CompactKeysContext.Provider value={compact}>
      <ShownHostsProvider value={hosts}>{children}</ShownHostsProvider>
    </CompactKeysContext.Provider>
  );
  return <SdkModal.Content {...props} contentContainerStyle={contentContainerStyle}>{source ? <SourceProvider source={source}>{inner}</SourceProvider> : inner}</SdkModal.Content>;
}

// Mounted the first time it opens, then kept (so it closes with its animation): a screen's closed
// dialogs cost nothing on its first draw (issue #135).
function LazyModal(props: Parameters<typeof SdkModal>[0]) {
  useLayer(props.open);
  const [used, setUsed] = useState(props.open);
  if (props.open && !used) setUsed(true);
  return used || props.open ? <SdkModal {...props} /> : null;
}

export const Modal = Object.assign(LazyModal, { Content });
