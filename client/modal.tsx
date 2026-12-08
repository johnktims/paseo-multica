// The SDK's Modal, keeping this plugin's contexts. On a phone the host renders Modal.Content as a
// sheet outside the plugin's React tree, so the source and shown hosts are captured where the
// content is declared and provided again inside the sheet, with the layout the key handling reads.
import { Modal as SdkModal, type ModalContentProps } from "@getpaseo/plugin/client/ui";
import { ShownHostsProvider, useOptionalShownHosts } from "./hosts";
import { CompactKeysContext, useCompactKeys } from "./shortcut-runtime";
import { SourceProvider, useOptionalSource } from "./source";

function Content({ children, ...props }: ModalContentProps) {
  const source = useOptionalSource();
  const hosts = useOptionalShownHosts();
  const compact = useCompactKeys();
  const inner = (
    <CompactKeysContext.Provider value={compact}>
      <ShownHostsProvider value={hosts}>{children}</ShownHostsProvider>
    </CompactKeysContext.Provider>
  );
  return <SdkModal.Content {...props}>{source ? <SourceProvider source={source}>{inner}</SourceProvider> : inner}</SdkModal.Content>;
}

export const Modal = Object.assign((props: Parameters<typeof SdkModal>[0]) => <SdkModal {...props} />, { Content });
