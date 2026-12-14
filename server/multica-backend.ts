// The Multica backend: today's handlers, which run the `multica` CLI and call Multica's HTTP routes
// for the connection the request runs in (see connection.ts). Nothing here changes what they do.
import { NotSupportedError, type Backend } from "./backend.ts";
import { addComment, assignIssue, cancelRun, moveQueuedComment, createIssue, getAgents, getComments, getInboxCount, getInboxList, getIssue, getIssues, getPins, getRunTranscript, getTicketActivity, getTree, getUsableAgents, listLabels, listStatuses, quickCreate, runInboxAction, runInboxBulk, runInboxBulkRows, getInboxFilterOptions, searchIssues, setPin, setStatus, updateIssue, whoami } from "./handlers.ts";
import { archiveChat, createChat, getChat, listChats, markChatRead, sendChat } from "./chat.ts";
import { getLinkScope } from "./links.ts";
import { getPrList } from "./pr-list.ts";
import { getTicketPrs } from "./prs.ts";
import { getRunWorkDirs, getTicketWorkDir } from "./workdirs.ts";

export const multicaBackend: Backend = {
  tree: getTree,
  pins: getPins,
  agents: getAgents,
  usableAgents: getUsableAgents,
  whoami,
  statuses: listStatuses,
  labels: listLabels,
  issues: getIssues,
  issue: getIssue,
  search: searchIssues,
  linkScope: () => getLinkScope(),
  comments: getComments,
  ticketActivity: getTicketActivity,
  runTranscript: getRunTranscript,
  ticketPrs: getTicketPrs,
  prList: getPrList,
  ticketWorkDir: (input) => getTicketWorkDir(input),
  runWorkDirs: (input) => getRunWorkDirs(input),
  inboxList: getInboxList,
  inboxCount: getInboxCount,
  inboxFilterOptions: getInboxFilterOptions,
  addComment,
  setPin,
  assign: assignIssue,
  setStatus,
  quickCreate,
  createIssue,
  updateIssue,
  cancelRun,
  queuedComment: moveQueuedComment,
  inboxAction: runInboxAction,
  inboxBulk: runInboxBulk,
  inboxBulkRows: runInboxBulkRows,
  archiveIssue: async () => {
    throw new NotSupportedError("Multica tickets are closed by their status");
  },
  respondPermission: async () => {
    throw new NotSupportedError("Multica agents don't ask for permissions here");
  },
  chats: (input) => listChats(input),
  chat: (input) => getChat(input),
  chatCreate: (input) => createChat(input),
  chatSend: (input) => sendChat(input),
  chatRead: (input) => markChatRead(input),
  chatArchive: (input) => archiveChat(input),
  imageSupport: async () => ({ reason: null }),
  chatUnsent: async () => {
    throw new NotSupportedError("Multica's chats hold no refused messages");
  },
  chatStop: async () => {
    throw new NotSupportedError("Multica's chats can't be stopped from here");
  },
};
