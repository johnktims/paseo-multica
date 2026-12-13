// A notification on no ticket (issue #157: Multica's "Quick create failed" has `issue_id: null`) is
// an inbox row of its own, under this id: it opens a small detail, not a ticket, and can be read or
// archived but not snoozed (Multica snoozes tickets).
export const NOTICE_INBOX_PREFIX = "notice-";
export const noticeInboxId = (notificationId: string) => `${NOTICE_INBOX_PREFIX}${notificationId}`;
export const isNoticeId = (issueId: string) => issueId.startsWith(NOTICE_INBOX_PREFIX);
