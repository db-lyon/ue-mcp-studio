import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { AppUpdateCard } from "../src/screens/AppUpdateCard";
import type { AppUpdate } from "../src/native/app-update-pick";
import { renderInProject } from "./helpers";

const g = globalThis as { __studioAppUpdate?: unknown };
const update: AppUpdate = { versionCode: 79, appVersion: "0.2.0", studio: "v0.1.46", prerelease: false, url: "u", fileName: "f.apk", size: 13_000_000, notesUrl: null };

afterEach(() => {
  delete g.__studioAppUpdate;
});

describe("the app's own update in About (#657)", () => {
  it("offers a newer build and hands it to the installer", async () => {
    const install = vi.fn(async () => {});
    g.__studioAppUpdate = { canSelfUpdate: true, installed: 78, check: async () => ({ channel: "stable", update }), install };
    await act(async () => renderInProject(<AppUpdateCard />));
    expect(screen.getByText("Build 79 is ready, from Studio v0.1.46.")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Download and install" })));
    expect(install).toHaveBeenCalledWith(update);
    expect(screen.getByText(/Android's installer has build 79/)).toBeTruthy();
  });

  it("says up to date only once GitHub has answered", async () => {
    let answer!: (v: unknown) => void;
    g.__studioAppUpdate = { canSelfUpdate: true, installed: 79, check: () => new Promise((r) => (answer = r)) };
    await act(async () => renderInProject(<AppUpdateCard />));
    expect(screen.getByText("Checking for an app update")).toBeTruthy();
    expect(screen.queryByText(/up to date/)).toBeNull();
    await act(async () => answer({ channel: "beta", update: null }));
    expect(screen.getByText("This app is up to date on the beta channel (build 79).")).toBeTruthy();
  });

  it("shows why a check or a download failed, with Try again", async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error("GitHub answered 502.")).mockResolvedValue({ channel: "stable", update });
    g.__studioAppUpdate = { canSelfUpdate: true, installed: 78, check, install: async () => { throw new Error("no space left"); } };
    await act(async () => renderInProject(<AppUpdateCard />));
    expect(screen.getByRole("alert").textContent).toContain("GitHub answered 502.");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Download and install" })));
    expect(screen.getByRole("alert").textContent).toContain("The update was not installed: no space left");
  });

  it("is left out where the app cannot update itself", async () => {
    g.__studioAppUpdate = { canSelfUpdate: false };
    const { container } = await act(async () => renderInProject(<AppUpdateCard />));
    expect(container.textContent).toBe("");
  });
});
