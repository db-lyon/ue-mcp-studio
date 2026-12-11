import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { authorLine, changesBySession } from "@ue-mcp-studio/shared";
import { attribution, joinChanges, packageOf, projectRelative, sessionFiles } from "../src/changes.js";
import type { StoredSession } from "../src/sessions.js";

const PROJECT = path.resolve("/work/Arena");

function session(id: string, title: string, createdAt: string, over: Partial<StoredSession> = {}): StoredSession {
  return { id, title, createdAt, updatedAt: createdAt, status: "idle", transcript: [], touched: [], messages: [], notes: [], draft: "", ...over } as unknown as StoredSession;
}
const tool = (id: string, name: string, input: unknown, parent?: string) =>
  ({ kind: "tool" as const, call: { id, name, input, outcome: "done" as const, startedAt: "" }, ...(parent ? { parent } : {}) });

const doors = session("s1", "Ease the doors", "2026-12-10T01:00:00Z", {
  transcript: [
    tool("w1", "edit_file", { path: "Source/Arena/Door.cpp" }),
    tool("a1", "agent", { description: "Retune the lights", prompt: "x" }),
    tool("u1", "ue_mcp", { action: "call", category: "asset", method: "set_property", args: { assetPath: "/Game/Lights/BP_Lamp.BP_Lamp" } }, "a1"),
  ],
  touched: [{ kind: "asset", path: "/Game/Lights/BP_Lamp.BP_Lamp", saved: true }, { kind: "asset", path: "/Game/Doors/BP_Door", saved: false }],
});
const level = session("s2", "Light the arena", "2026-12-10T02:00:00Z", {
  touched: [{ kind: "actor", path: "/Game/Maps/Arena.Arena:PersistentLevel.Lamp_1", saved: true }, { kind: "asset", path: "/Game/Lights/BP_Lamp", saved: true }],
});

const provider = {
  provider: "Git",
  files: [
    { file: path.join(PROJECT, "Source/Arena/Door.cpp"), state: "Modified", canRevert: true },
    { file: path.join(PROJECT, "Content/Lights/BP_Lamp.uasset"), packageName: "/Game/Lights/BP_Lamp", state: "Modified", canRevert: true, unsavedInEditor: false },
    { file: path.join(PROJECT, "Content/Maps/Arena.umap"), packageName: "/Game/Maps/Arena", state: "Modified", canRevert: true, unsavedInEditor: true },
    { file: path.join(PROJECT, "Config/DefaultGame.ini"), state: "Modified", canRevert: true },
  ],
};

describe("who changed what (#3)", () => {
  it("names packages from asset and object paths", () => {
    expect(packageOf("/Game/Maps/Arena.Arena:PersistentLevel.Lamp_1")).toBe("/Game/Maps/Arena");
    expect(packageOf("/Game/Lights/BP_Lamp")).toBe("/Game/Lights/BP_Lamp");
    expect(packageOf("Lamp_1")).toBeNull();
    expect(projectRelative(PROJECT, path.join(PROJECT, "Config\\DefaultGame.ini"))).toBe("Config/DefaultGame.ini");
  });

  it("credits files to the sessions that wrote them, a package to every session that changed it in order, and the subagent that did it", () => {
    const who = attribution([level, doors], PROJECT);
    expect(who.get("source/arena/door.cpp")).toEqual([{ sessionId: "s1", title: "Ease the doors" }]);
    expect(who.get("/game/lights/bp_lamp")).toEqual([{ sessionId: "s1", title: "Ease the doors", agent: "Retune the lights" }, { sessionId: "s2", title: "Light the arena" }]);
    expect(who.get("/game/maps/arena")).toEqual([{ sessionId: "s2", title: "Light the arena" }]);
  });

  it("joins the provider's files with their authors, leaves the rest to the user, and adds unsaved session edits", () => {
    const files = joinChanges(provider, [doors, level], PROJECT);
    const by = (f: string) => files.find((x) => x.file === f);
    expect(by("Source/Arena/Door.cpp")?.by.map((a) => a.sessionId)).toEqual(["s1"]);
    expect(by("Content/Maps/Arena.umap")).toMatchObject({ unsaved: true, canRevert: true, by: [{ sessionId: "s2" }] });
    expect(authorLine(by("Config/DefaultGame.ini")!.by)).toBe("you");
    expect(by("/Game/Doors/BP_Door")).toMatchObject({ state: "Not saved", unsaved: true, canRevert: false, by: [{ sessionId: "s1" }] });
    expect(changesBySession(files).map((g) => [g.title, g.files.length])).toEqual([["Ease the doors", 3], ["Light the arena", 2], ["You", 1]]);
  });

  it("reverts only a session's revertible files and keeps the edits only in the editor", () => {
    const files = joinChanges(provider, [doors, level], PROJECT);
    const { revert, kept } = sessionFiles(files, "s1");
    expect(revert.map((f) => f.file)).toEqual(["Source/Arena/Door.cpp", "Content/Lights/BP_Lamp.uasset"]);
    expect(kept.map((f) => f.file)).toEqual(["/Game/Doors/BP_Door"]);
  });

  it("lists what sessions recorded when there is no provider", () => {
    const files = joinChanges(null, [doors], PROJECT);
    expect(files.map((f) => [f.file, f.state, f.canRevert])).toEqual([
      ["Source/Arena/Door.cpp", "Written", false],
      ["/Game/Lights/BP_Lamp", "Saved", false],
      ["/Game/Doors/BP_Door", "Not saved", false],
    ]);
  });
});
