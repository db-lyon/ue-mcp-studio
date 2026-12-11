/**
 * The phone's notifications, through expo-notifications: local ones the app
 * shows from the event stream while it runs, the channels that carry each
 * sound and vibration choice, taps, and the FCM token the relay pushes to.
 */
import { Linking, Platform } from "react-native";
import * as Application from "expo-application";
import * as Notifications from "expo-notifications";
import { NOTICE_ACTION_LABEL, type NoticeAction, type NotifySound, type NotifyVibrate } from "@ue-mcp-studio/shared";
import { notifyChannel } from "@ue-mcp-studio/client-core";

import { tapOf, type NotifyData } from "./notify-tap";

export type { NotifyData };

export interface NotifyRequest {
  title: string;
  body: string;
  sound: NotifySound;
  vibrate: NotifyVibrate;
  tag: string;
  data: NotifyData;
  /** Allow and Deny under the notification: an approval's (#27). */
  actions?: NoticeAction[];
}

/** The category an approval's notification uses, which carries its Allow and Deny. */
export const APPROVAL_CATEGORY = "studio-approval";
let category: Promise<unknown> | null = null;

/**
 * Allow and Deny open the app, which answers through the project's
 * connection: the phone reaches the computer only through the relay, while
 * the app runs.
 */
function approvalCategory(): Promise<unknown> {
  return (category ??= Notifications.setNotificationCategoryAsync(
    APPROVAL_CATEGORY,
    (["allow", "deny"] as const).map((id) => ({ identifier: id, buttonTitle: NOTICE_ACTION_LABEL[id], options: { opensAppToForeground: true, ...(id === "deny" ? { isDestructive: true } : {}) } })),
  ).catch(() => (category = null)));
}

// Shown while the app is in front too: the caller already decided whether it should be.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

const VIBRATION: Record<NotifyVibrate, number[] | null> = { default: [0, 250, 250, 250], short: [0, 120], none: null };
const made = new Set<string>();

async function channel(sound: NotifySound, vibrate: NotifyVibrate): Promise<string> {
  const id = notifyChannel({ sound, vibrate });
  if (Platform.OS !== "android" || made.has(id)) return id;
  await Notifications.setNotificationChannelAsync(id, {
    name: `Studio (${sound === "none" ? "silent" : sound === "soft" ? "soft sound" : "sound"}, ${vibrate === "none" ? "no vibration" : vibrate === "short" ? "short vibration" : "vibration"})`,
    importance: sound === "none" ? Notifications.AndroidImportance.DEFAULT : Notifications.AndroidImportance.HIGH,
    sound: sound === "none" ? null : "default",
    enableVibrate: vibrate !== "none",
    ...(VIBRATION[vibrate] ? { vibrationPattern: VIBRATION[vibrate]! } : {}),
  });
  made.add(id);
  return id;
}

/** Make the channel the relay's pushes name, before a token goes to the relay. */
export const prepareChannel = (sound: NotifySound, vibrate: NotifyVibrate): Promise<string> => channel(sound, vibrate).catch(() => notifyChannel({ sound, vibrate }));

export type NotifyPermission = "granted" | "denied" | "undetermined";

/**
 * Android 13 and later report "denied" before the app has asked; while the
 * system can still ask, that is undetermined. Denied means only the system's
 * settings can allow notifications now.
 */
export async function permission(): Promise<NotifyPermission> {
  const p = await Notifications.getPermissionsAsync().catch(() => null);
  if (!p) return "undetermined";
  if (p.granted) return "granted";
  return p.canAskAgain === false ? "denied" : "undetermined";
}

/** This app's notification settings in Android, where a denied permission is allowed again. */
export async function openNotificationSettings(): Promise<void> {
  if (Platform.OS === "android") {
    const pkg = Application.applicationId ?? "com.uemcp.studio.remote";
    const opened = await Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS", [{ key: "android.provider.extra.APP_PACKAGE", value: pkg }]).then(
      () => true,
      () => false,
    );
    if (opened) return;
  }
  await Linking.openSettings().catch(() => undefined);
}

export async function askPermission(): Promise<NotifyPermission> {
  await Notifications.requestPermissionsAsync().catch(() => null);
  return permission();
}

/** Show one now. */
export async function present(r: NotifyRequest): Promise<void> {
  const channelId = await channel(r.sound, r.vibrate).catch(() => undefined);
  const buttons = !!r.actions?.length && !!(await approvalCategory());
  await Notifications.scheduleNotificationAsync({
    identifier: r.tag,
    content: { title: r.title, body: r.body, data: r.data as unknown as Record<string, unknown>, sound: r.sound !== "none", ...(buttons ? { categoryIdentifier: APPROVAL_CATEGORY } : {}) },
    trigger: channelId ? { channelId } : null,
  });
}

/** Taps, including the one that opened the app. Returns the unsubscribe. */
export function onTap(cb: (d: NotifyData) => void): () => void {
  const last = Notifications.getLastNotificationResponse?.();
  const first = last ? tapOf(last) : null;
  if (first) setTimeout(() => cb(first), 0);
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const d = tapOf(r);
    if (d) cb(d);
  });
  return () => sub.remove();
}

/** The FCM token the relay pushes to; null without Firebase in the build (google-services.json) or on iOS without APNs. */
export async function pushToken(): Promise<{ platform: "android" | "ios"; token: string } | null> {
  if (Platform.OS !== "android") return null;
  const t = await Notifications.getDevicePushTokenAsync().catch(() => null);
  return t && typeof t.data === "string" ? { platform: "android", token: t.data } : null;
}
