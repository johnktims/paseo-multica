// The seam between the RPC handlers and where tickets live (issue #88). One method per ticket RPC,
// taking that RPC's input and returning its output, so every backend answers in the shapes the
// client already draws. Two backends:
//   - multica-backend.ts: the `multica` CLI and its HTTP routes (the default, and profile or
//     workspace-id connections).
//   - paseo-backend.ts: the host's own Paseo (a "Local (Paseo)" connection): workspaces are
//     tickets, agents are threads, agent turns are runs.
// GitHub-only RPCs (PR page, review, checks) and the settings' workspace lookup don't go through it.
import type { PluginRpcContract, RpcInput, RpcOutput } from "@getpaseo/plugin";
import type {
  addCommentRpc,
  agentsRpc,
  archiveIssueRpc,
  assignRpc,
  permissionRespondRpc,
  cancelRunRpc,
  queuedCommentRpc,
  chatArchiveRpc,
  chatCreateRpc,
  chatQueuedRpc,
  chatReadRpc,
  chatRpc,
  chatSendRpc,
  chatStopRpc,
  chatsRpc,
  commentsRpc,
  createIssueRpc,
  inboxActionRpc,
  inboxBulkRpc,
  inboxBulkRowsRpc,
  inboxFilterOptionsRpc,
  inboxCountRpc,
  inboxListRpc,
  issueRpc,
  issuesRpc,
  labelsRpc,
  linkScopeRpc,
  pinsRpc,
  prListRpc,
  quickCreateRpc,
  runTranscriptRpc,
  runWorkDirsRpc,
  searchRpc,
  setPinRpc,
  setStatusRpc,
  statusesRpc,
  ticketActivityRpc,
  ticketPrsRpc,
  ticketWorkDirRpc,
  treeRpc,
  updateIssueRpc,
  usableAgentsRpc,
  whoamiRpc,
} from "../shared/contracts.ts";

type Method<C extends PluginRpcContract> = (input: RpcInput<C>) => Promise<RpcOutput<C>>;

export interface Backend {
  // Projects and the people and agents tickets name.
  tree: Method<typeof treeRpc>;
  pins: Method<typeof pinsRpc>;
  agents: Method<typeof agentsRpc>;
  usableAgents: Method<typeof usableAgentsRpc>;
  whoami: Method<typeof whoamiRpc>;
  statuses: Method<typeof statusesRpc>;
  labels: Method<typeof labelsRpc>;
  // Tickets: the board, one ticket, search.
  issues: Method<typeof issuesRpc>;
  issue: Method<typeof issueRpc>;
  search: Method<typeof searchRpc>;
  // Recognising this connection's tickets in text (issue #126).
  linkScope: Method<typeof linkScopeRpc>;
  // A ticket's conversation, activity and runs.
  comments: Method<typeof commentsRpc>;
  ticketActivity: Method<typeof ticketActivityRpc>;
  runTranscript: Method<typeof runTranscriptRpc>;
  ticketPrs: Method<typeof ticketPrsRpc>;
  prList: Method<typeof prListRpc>;
  ticketWorkDir: Method<typeof ticketWorkDirRpc>;
  runWorkDirs: Method<typeof runWorkDirsRpc>;
  // The inbox.
  inboxList: Method<typeof inboxListRpc>;
  inboxCount: Method<typeof inboxCountRpc>;
  inboxFilterOptions: Method<typeof inboxFilterOptionsRpc>;
  // Writes. A backend that can't do one yet throws NotSupportedError, which the UI shows like any
  // other failed action.
  addComment: Method<typeof addCommentRpc>;
  setPin: Method<typeof setPinRpc>;
  assign: Method<typeof assignRpc>;
  setStatus: Method<typeof setStatusRpc>;
  quickCreate: Method<typeof quickCreateRpc>;
  createIssue: Method<typeof createIssueRpc>;
  updateIssue: Method<typeof updateIssueRpc>;
  cancelRun: Method<typeof cancelRunRpc>;
  // A comment waiting behind a run: into the running turn, or taken back (issue #188).
  queuedComment: Method<typeof queuedCommentRpc>;
  inboxAction: Method<typeof inboxActionRpc>;
  inboxBulk: Method<typeof inboxBulkRpc>;
  inboxBulkRows: Method<typeof inboxBulkRowsRpc>;
  // Local connections only: archiving the ticket's workspace, answering an agent's permission.
  archiveIssue: Method<typeof archiveIssueRpc>;
  respondPermission: Method<typeof permissionRespondRpc>;
  // Chat with an agent outside any ticket (issue #100; local connections, issue #106). A backend
  // without chats answers `chats` with `supported: false` (the client then hides Chat) and throws
  // NotSupportedError for the rest. Stop is local only (Multica's chat routes have none).
  chats: Method<typeof chatsRpc>;
  chat: Method<typeof chatRpc>;
  chatCreate: Method<typeof chatCreateRpc>;
  chatSend: Method<typeof chatSendRpc>;
  chatRead: Method<typeof chatReadRpc>;
  chatArchive: Method<typeof chatArchiveRpc>;
  chatStop: Method<typeof chatStopRpc>;
  // Edit, the up arrow and Cancel on a queued message of yours (multica.chat.queued).
  chatQueued: Method<typeof chatQueuedRpc>;
}

export class NotSupportedError extends Error {}
