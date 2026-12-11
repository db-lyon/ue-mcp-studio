/**
 * The phone app's self-update (#657) on Android: read the Studio releases,
 * download the APK into the cache, and hand it to Android's package
 * installer. Android asks once to allow installs from this app
 * (REQUEST_INSTALL_PACKAGES), and installs over the old app because the
 * release keeps the same signing key.
 */
import { Platform } from "react-native";
import * as Application from "expo-application";
import * as IntentLauncher from "expo-intent-launcher";
import { File, Paths } from "expo-file-system";
import { RELEASES_URL, channelOf, pickUpdate, type AppUpdate, type Release, type UpdateChannel } from "./app-update-pick";

/** Android only: iOS updates through its store. */
export const canSelfUpdate = (): boolean => Platform.OS === "android";

export const installedCode = (): number => Number(Application.nativeBuildVersion ?? 0) || 0;

export async function checkForUpdate(): Promise<{ channel: UpdateChannel; update: AppUpdate | null }> {
  const r = await fetch(RELEASES_URL, { headers: { Accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error(r.status === 403 ? "GitHub is limiting requests from this network. Try again in an hour." : `GitHub answered ${r.status}.`);
  const releases = (await r.json()) as Release[];
  const code = installedCode();
  const channel = channelOf(releases, code);
  return { channel, update: pickUpdate(releases, code, channel) };
}

/** Download the APK, then open Android's installer on it. */
export async function installUpdate(u: AppUpdate): Promise<void> {
  const dest = new File(Paths.cache, u.fileName);
  if (dest.exists) dest.delete();
  const file = await File.downloadFileAsync(u.url, dest);
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: file.contentUri,
    type: "application/vnd.android.package-archive",
    // FLAG_GRANT_READ_URI_PERMISSION: the installer reads the file through Studio's content URI.
    flags: 1,
  });
}
