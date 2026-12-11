import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { channelOf, megabytes, pickUpdate, type Release } from "../src/native/app-update-pick";

const apk = (v: string, code: number) => ({ name: `ue-mcp-studio-android-${v}-${code}.apk`, browser_download_url: `https://github.com/x/${code}.apk`, size: 13_000_000 });
const rel = (tag: string, prerelease: boolean, assets: Release["assets"], draft = false): Release => ({ tag_name: tag, prerelease, draft, html_url: `https://github.com/db-lyon/ue-mcp-studio/releases/tag/${tag}`, assets });

const releases: Release[] = [
  rel("v0.1.47-beta.2", true, [apk("0.2.0", 81), { name: "studio-0.1.47-beta.2.zip", browser_download_url: "z" }]),
  rel("v0.1.47-beta.1", true, [apk("0.2.0", 80)]),
  rel("v0.1.46", false, [apk("0.2.0", 79), { name: "UE-MCP-Setup.exe", browser_download_url: "s" }]),
  rel("v0.1.45", false, [apk("0.2.0", 78)]),
  rel("v0.1.48", false, [apk("0.2.1", 90)], true),
  rel("v0.1.44", false, [{ name: "studio-0.1.44.zip", browser_download_url: "z" }]),
];

describe("the phone app's self-update (#657)", () => {
  it("takes the channel from the release the installed build came from", () => {
    expect(channelOf(releases, 78)).toBe("stable");
    expect(channelOf(releases, 80)).toBe("beta");
    // A build no release carries, made by hand, follows stable.
    expect(channelOf(releases, 77)).toBe("stable");
  });

  it("offers the newest APK on stable, never a prerelease or a draft", () => {
    expect(pickUpdate(releases, 78, "stable")).toEqual({
      versionCode: 79,
      appVersion: "0.2.0",
      studio: "v0.1.46",
      prerelease: false,
      url: "https://github.com/x/79.apk",
      fileName: "ue-mcp-studio-android-0.2.0-79.apk",
      size: 13_000_000,
      notesUrl: "https://github.com/db-lyon/ue-mcp-studio/releases/tag/v0.1.46",
    });
  });

  it("offers the newest of beta and stable on beta", () => {
    expect(pickUpdate(releases, 80, "beta")).toMatchObject({ versionCode: 81, studio: "v0.1.47-beta.2", prerelease: true });
    const stableAhead = [rel("v0.1.47", false, [apk("0.2.0", 82)]), ...releases];
    expect(pickUpdate(stableAhead, 81, "beta")).toMatchObject({ versionCode: 82, studio: "v0.1.47" });
  });

  it("offers nothing when the installed build is the newest, or newer", () => {
    expect(pickUpdate(releases, 79, "stable")).toBeNull();
    expect(pickUpdate(releases, 95, "beta")).toBeNull();
    expect(pickUpdate([], 1, "stable")).toBeNull();
  });

  it("asks Android for leave to install packages", () => {
    const app = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf-8")).expo;
    expect(app.android.permissions).toContain("android.permission.REQUEST_INSTALL_PACKAGES");
    expect(megabytes(13_000_000)).toBe("12.4 MB");
  });
});
