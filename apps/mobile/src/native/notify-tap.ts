/**
 * What a notification response says, with no native calls: the data the app
 * put on the notification, and the button pressed when it was an approval's
 * Allow or Deny (#27). notify.ts reads expo's responses through it.
 */
import { isNoticeAction, type NoticeAction } from "@ue-mcp-studio/shared";

/** What a notification carries for its tap: the project, and the session (when the app showed it itself). */
export interface NotifyData {
  deviceId: string;
  kind: string;
  sessionId?: string;
  runId?: string;
  /** An approval's notice: the request its Allow and Deny answer. */
  approvalId?: string;
  /** The button pressed, on a tap that was Allow or Deny rather than the notification itself. */
  action?: NoticeAction;
}

export function dataOf(raw: unknown): NotifyData | null {
  const d = (raw ?? {}) as Record<string, unknown>;
  if (typeof d.deviceId !== "string") return null;
  return {
    deviceId: d.deviceId,
    kind: typeof d.kind === "string" ? d.kind : "",
    ...(typeof d.sessionId === "string" ? { sessionId: d.sessionId } : {}),
    ...(typeof d.runId === "string" ? { runId: d.runId } : {}),
    ...(typeof d.approvalId === "string" ? { approvalId: d.approvalId } : {}),
  };
}

/** A response as a tap: its data, with the button pressed when it was Allow or Deny on an approval's notification. */
export function tapOf(r: { actionIdentifier?: string; notification: { request: { content: { data?: unknown } } } }): NotifyData | null {
  const d = dataOf(r.notification.request.content.data);
  if (!d) return null;
  return isNoticeAction(r.actionIdentifier) && d.approvalId ? { ...d, action: r.actionIdentifier } : d;
}
