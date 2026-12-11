// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ChangesList } from "@ue-mcp-studio/shared";

const LIST: ChangesList = {
  provider: "Git",
  at: "2026-12-10T00:00:00Z",
  files: [
    { file: "Source/Door.cpp", state: "Modified", unsaved: false, canRevert: true, by: [{ sessionId: "s1", title: "Ease the doors" }] },
    { file: "Content/Maps/Arena.umap", packageName: "/Game/Maps/Arena", state: "Modified", unsaved: true, canRevert: true, by: [{ sessionId: "s1", title: "Ease the doors" }, { sessionId: "s2", title: "Light the arena" }] },
    { file: "/Game/Lights/BP_Lamp", packageName: "/Game/Lights/BP_Lamp", state: "Not saved", unsaved: true, canRevert: false, by: [{ sessionId: "s2", title: "Light the arena", agent: "Retune lamps" }] },
    { file: "Config/DefaultGame.ini", state: "Modified", unsaved: false, canRevert: true, by: [] },
  ],
};

vi.mock("../api", () => ({
  api: {
    changes: vi.fn(async () => LIST),
    changeDiff: vi.fn(async (file: string) => (file.endsWith(".umap") ? { kind: "editor", opened: true } : { kind: "text", diff: "@@ -1 +1 @@\n-old\n+new", identical: false, truncated: false })),
    revertPreview: vi.fn(async () => ({ sessionId: "s1", files: ["Source/Door.cpp", "Content/Maps/Arena.umap"], unsaved: ["Content/Maps/Arena.umap"], shared: [{ file: "Content/Maps/Arena.umap", others: ["Light the arena"] }], kept: [] })),
    revertSession: vi.fn(async () => ({ reverted: ["Source/Door.cpp", "Content/Maps/Arena.umap"], failed: [] })),
    openAsset: vi.fn(async () => ({})),
  },
}));
import { api } from "../api";
import { ChangesView } from "./Changes";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const group = (name: string) => screen.getByRole("region", { name });

describe("the Changes tab (#3)", () => {
  it("shows a spinner until the list is read, then groups files by session with the user's own last", async () => {
    const onSession = vi.fn();
    render(<ChangesView events={[]} onSession={onSession} />);
    expect(screen.getByRole("status").textContent).toMatch(/Reading the project's changes/);
    await screen.findByText("Source control: Git");
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["Changes by Ease the doors", "Changes by Light the arena", "Your changes"]);
    const doors = group("Changes by Ease the doors");
    expect(within(doors).getByText("not saved")).toBeTruthy();
    expect(within(doors).getByText("Also changed by Light the arena")).toBeTruthy();
    expect(within(group("Changes by Light the arena")).getByText("Changed by Light the arena (subagent: Retune lamps)")).toBeTruthy();
    expect(within(group("Your changes")).queryByRole("button", { name: /Revert/ })).toBeNull();
    fireEvent.click(within(doors).getByRole("button", { name: "Open session" }));
    expect(onSession).toHaveBeenCalledWith("s1");
  });

  it("shows a text diff inline and opens a package's diff in the editor", async () => {
    render(<ChangesView events={[]} onSession={() => {}} />);
    const doors = await screen.findByRole("region", { name: "Changes by Ease the doors" });
    await act(async () => fireEvent.click(within(doors).getByRole("button", { name: "Diff" })));
    expect(doors.querySelector("pre.diff")?.textContent).toContain("new");
    await act(async () => fireEvent.click(within(doors).getByRole("button", { name: "Diff in editor" })));
    expect(api.changeDiff).toHaveBeenLastCalledWith("Content/Maps/Arena.umap");
    expect(within(doors).getByText("Opened in the editor's diff.")).toBeTruthy();
  });

  it("previews what reverting a session loses, then reverts it and reads the list again", async () => {
    render(<ChangesView events={[]} onSession={() => {}} />);
    const doors = await screen.findByRole("region", { name: "Changes by Ease the doors" });
    await act(async () => fireEvent.click(within(doors).getByRole("button", { name: "Revert this session's changes" })));
    const preview = within(doors).getByRole("group", { name: "What reverting would lose" });
    expect(preview.textContent).toMatch(/unsaved editor edits are lost/);
    expect(preview.textContent).toMatch(/also changed by Light the arena/);
    expect(api.revertSession).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(within(preview).getByRole("button", { name: "Revert 2 files" })));
    expect(api.revertSession).toHaveBeenCalledWith("s1");
    await waitFor(() => expect(api.changes).toHaveBeenCalledTimes(2));
    expect(within(doors).getByText("Reverted 2 files.")).toBeTruthy();
  });

  it("offers no revert without a provider, and says why the list is partial", async () => {
    vi.mocked(api.changes).mockResolvedValueOnce({ ...LIST, provider: null, warning: "The editor is not running." });
    render(<ChangesView events={[]} onSession={() => {}} />);
    await screen.findByText("The editor is not running.");
    expect(screen.queryByRole("button", { name: /Revert this session/ })).toBeNull();
  });
});
