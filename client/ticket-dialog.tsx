import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { INBOX_LIST_SCOPE, INBOX_SCOPE, TicketQueue } from "./ticket-queue";

export interface DialogTarget {
  scope: string;
  issueId: string;
}

interface TicketDialogProps {
  theme: PluginTheme;
  target: DialogTarget | null;
  onClose(): void;
  openScreen(input: PluginOpenScreenInput): void;
}

export function TicketDialog({ theme, target, onClose, openScreen }: TicketDialogProps) {
  return (
    <Modal title={target?.scope === INBOX_SCOPE || target?.scope === INBOX_LIST_SCOPE ? "Inbox" : "Ticket"} open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }} style={{ backgroundColor: theme.colors.surface0 }}>
        {target && <TicketQueue theme={theme} compact={false} scope={target.scope} issueId={target.issueId} openScreen={openScreen} />}
      </Modal.Content>
    </Modal>
  );
}
