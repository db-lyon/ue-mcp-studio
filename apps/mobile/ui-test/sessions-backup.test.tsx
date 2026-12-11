import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import type { BackupState } from "@ue-mcp-studio/shared";
import { SessionsBackup } from "../src/screens/settings/SessionsBackupCard";
import { renderInProject } from "./helpers";

const g = globalThis as { __studioExports?: Array<{ fileName: string; via: string }>; __studioPickFile?: { name: string; text: string } | null };
const state = (over: Partial<BackupState> = {}): BackupState => ({ settings: { folder: null, keep: 10, everyHours: 24 }, lastAt: null, lastFile: null, lastError: null, sessionsDir: "C:\\Vale\\Saved\\Studio\\sessions", count: 2, ...over });

function fakeApi() {
  return {
    backups: vi.fn(async () => state()),
    setBackups: vi.fn(async () => state({ settings: { folder: "D:\\Backups", keep: 10, everyHours: 12 } })),
    runBackup: vi.fn(async () => state()),
    sessionsBackup: vi.fn(async () => ({ format: "ue-mcp-studio.sessions" as const, version: 1 as const, project: "Vale", exportedAt: "x", sessions: [{ id: "a", title: "A" }] })),
    importSessions: vi.fn(async () => ({ imported: 1, renamed: 0, skipped: 0, invalid: 0, sessions: ["a"] })),
  };
}

describe("Sessions backup on the phone (#345)", () => {
  it("sets the computer's backup folder and how often", async () => {
    const api = fakeApi();
    await act(async () => renderInProject(<SessionsBackup api={api} />));
    expect(screen.getByText("Off: choose a folder to turn backups on.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Backup folder"), { target: { value: "D:\\Backups" } });
    fireEvent.change(screen.getByLabelText("Every (hours)"), { target: { value: "12" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(api.setBackups).toHaveBeenCalledWith({ folder: "D:\\Backups", keep: 10, everyHours: 12 });
  });

  it("saves every session to a folder and imports a file", async () => {
    g.__studioExports = [];
    g.__studioPickFile = { name: "s.json", text: JSON.stringify({ format: "ue-mcp-studio.sessions" }) };
    const api = fakeApi();
    await act(async () => renderInProject(<SessionsBackup api={api} />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save all to a folder" })));
    expect(g.__studioExports[0]).toMatchObject({ fileName: "studio-sessions-vale.json", via: "folder" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Import sessions" })));
    expect(api.importSessions).toHaveBeenCalledWith({ format: "ue-mcp-studio.sessions" });
    expect(screen.getByText("1 session added.")).toBeTruthy();
    g.__studioPickFile = { name: "bad.json", text: "nope" };
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Import sessions" })));
    expect(screen.getByText("bad.json is not JSON.")).toBeTruthy();
  });
});
