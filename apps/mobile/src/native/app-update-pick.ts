/**
 * Which APK the phone app updates to (#657): the newest attached to a Studio
 * release on the install's channel, when its versionCode is newer than the
 * installed one. Pure, so it is tested without a phone.
 */

export const RELEASES_URL = "https://api.github.com/repos/db-lyon/ue-mcp-studio/releases?per_page=30";

/** ue-mcp-studio-android-0.2.0-62.apk: the app's version name, then its versionCode. */
export const APK_NAME = /^ue-mcp-studio-android-(.+)-(\d+)\.apk$/;

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

export interface Release {
  tag_name: string;
  prerelease: boolean;
  draft?: boolean;
  html_url?: string;
  published_at?: string | null;
  assets: ReleaseAsset[];
}

export type UpdateChannel = "stable" | "beta";

export interface AppUpdate {
  versionCode: number;
  appVersion: string;
  /** The Studio release it is attached to, such as v0.1.46. */
  studio: string;
  prerelease: boolean;
  url: string;
  fileName: string;
  size: number | null;
  notesUrl: string | null;
}

function apkOf(r: Release): { asset: ReleaseAsset; appVersion: string; versionCode: number } | null {
  for (const asset of r.assets ?? []) {
    const m = APK_NAME.exec(asset.name);
    if (m) return { asset, appVersion: m[1], versionCode: Number(m[2]) };
  }
  return null;
}

/**
 * The install's channel: beta when the build installed came from a
 * prerelease, stable otherwise, including a build no release carries (one
 * built by hand).
 */
export function channelOf(releases: Release[], installedCode: number): UpdateChannel {
  const from = releases.find((r) => !r.draft && apkOf(r)?.versionCode === installedCode);
  return from?.prerelease ? "beta" : "stable";
}

/** The newest APK on the channel above the installed versionCode, or null when the app is up to date. Beta takes stable releases too. */
export function pickUpdate(releases: Release[], installedCode: number, channel: UpdateChannel): AppUpdate | null {
  let best: AppUpdate | null = null;
  for (const r of releases) {
    if (r.draft || (r.prerelease && channel !== "beta")) continue;
    const apk = apkOf(r);
    if (!apk || apk.versionCode <= installedCode || (best && best.versionCode >= apk.versionCode)) continue;
    best = { versionCode: apk.versionCode, appVersion: apk.appVersion, studio: r.tag_name, prerelease: r.prerelease, url: apk.asset.browser_download_url, fileName: apk.asset.name, size: apk.asset.size ?? null, notesUrl: r.html_url ?? null };
  }
  return best;
}

/** "12.4 MB". */
export const megabytes = (n: number | null): string => (n ? `${(n / 1_048_576).toFixed(1)} MB` : "");
