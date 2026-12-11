// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { BackupState } from "@ue-mcp-studio/shared";

const state = (over: Partial<BackupState> = {}): BackupState => ({ settings: { folder: null, keep: 10, everyHours: 24 }, lastAt: null, lastFile: null, lastError: null, sessionsDir: "C:\\Vale\\Saved\\Studio\\sessions", count: 3, ...over });

vi.mock("../../api", () => {
  class ApiError extends Error {
    constructor(readonly status: number, message: string) {
      super(message);
    }
  }
  return {
    ApiError,
    notThere: (x: unknown) => x instanceof ApiError && x.status === 404,
    api: {
      backups: vi.fn(),
      setBackups: vi.fn(),
      runBackup: vi.fn(),
      sessionsBackup: vi.fn(async () => ({ format: "ue-mcp-studio.sessions", version: 1, project: "Vale", exportedAt: "x", sessions: [{ id: "a", title: "A" }, { id: "b", title: "B" }] })),
      importSessions: vi.fn(async () => ({ imported: 2, renamed: 1, skipped: 1, invalid: 0, sessions: ["a", "b", "c"] })),
    },
  };
});
vi.mock("./NativePanel", () => ({ Path: ({ p }: { p: string }) => <code>{p}</code> }));
import { ApiError, api } from "../../api";
import { SessionsBackupCard } from "./SessionsBackupCard";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Sessions backup in Project settings (#345)", () => {
  it("says where sessions are kept, and turns automatic backups on for a folder", async () => {
    vi.mocked(api.backups).mockResolvedValue(state());
    vi.mocked(api.setBackups).mockResolvedValue(state({ settings: { folder: "D:\\Backups", keep: 5, everyHours: 24 } }));
    await act(async () => render(<SessionsBackupCard />));
    expect(document.body.textContent).toContain("3 sessions in this folder:C:\\Vale\\Saved\\Studio\\sessions");
    expect(screen.getByText("Off: choose a folder to turn backups on.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Back up now" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "D:\\Backups" } });
    fireEvent.change(screen.getByLabelText("Keep the newest"), { target: { value: "5" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(api.setBackups).toHaveBeenCalledWith({ folder: "D:\\Backups", keep: 5, everyHours: 24 });
    expect(screen.getByText("No backup yet. The first runs within a few minutes.")).toBeTruthy();
  });

  it("backs up now and shows the last run, or why it failed", async () => {
    vi.mocked(api.backups).mockResolvedValue(state({ settings: { folder: "D:\\Backups", keep: 5, everyHours: 24 } }));
    vi.mocked(api.runBackup).mockResolvedValue(state({ settings: { folder: "D:\\Backups", keep: 5, everyHours: 24 }, lastError: "The backup was not written: EACCES" }));
    await act(async () => render(<SessionsBackupCard />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Back up now" })));
    expect(screen.getByRole("alert").textContent).toBe("The backup was not written: EACCES");
  });

  it("exports every session to a file and reads one back", async () => {
    vi.mocked(api.backups).mockResolvedValue(state());
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => render(<SessionsBackupCard />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Export all sessions" })));
    expect(screen.getByRole("status").textContent).toBe("Saved 2 sessions. The file holds them as they are, so keep it private.");
    const file = new File([JSON.stringify({ format: "ue-mcp-studio.sessions" })], "s.json");
    Object.defineProperty(file, "text", { value: async () => JSON.stringify({ format: "ue-mcp-studio.sessions" }) });
    await act(async () => fireEvent.change(screen.getByLabelText("Sessions file"), { target: { files: [file] } }));
    expect(api.importSessions).toHaveBeenCalledWith({ format: "ue-mcp-studio.sessions" });
    expect(screen.getByRole("status").textContent).toBe("3 sessions added, 1 under a new id, since a different session here had the same id, 1 already here.");
  });

  it("shows a spinner, not settings, until they are read, and why they could not be", async () => {
    vi.mocked(api.backups).mockRejectedValue(new ApiError(503, "Studio is starting"));
    await act(async () => render(<SessionsBackupCard />));
    expect(screen.getByRole("alert").textContent).toBe("Studio is starting");
    expect(screen.queryByLabelText("Folder")).toBeNull();
  });

  it("is left out on an older agent without the backup routes", async () => {
    vi.mocked(api.backups).mockRejectedValue(new ApiError(404, "no such route on this agent"));
    const { container } = await act(async () => render(<SessionsBackupCard />));
    expect(container.innerHTML).toBe("");
  });
});
