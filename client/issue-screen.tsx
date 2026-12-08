import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { TicketQueue } from "./ticket-queue";

export { INBOX_SCOPE } from "./ticket-queue";

export function IssueScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  return <TicketQueue theme={theme} compact={layout.compact} scope={params.scope} issueId={params.issueId} openScreen={openScreen} backToBoard={!layout.compact} />;
}
