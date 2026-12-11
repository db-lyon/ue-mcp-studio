import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { associationOf, findEngineDir, launcherEngine } from "../src/engine-dir.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-engine-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** An engine root with the file the editor recognises it by. */
function engineAt(root: string): string {
  fs.mkdirSync(path.join(root, "Engine", "Build"), { recursive: true });
  fs.writeFileSync(path.join(root, "Engine", "Build", "Build.version"), "{}");
  return path.join(root, "Engine");
}

function projectAt(folder: string, association: string): string {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "Game.uproject"), JSON.stringify({ EngineAssociation: association }));
  return folder;
}

describe("the project's engine folder (#551)", () => {
  it("finds the engine a project sits inside, as a source build beside its projects", () => {
    const engine = engineAt(path.join(dir, "depot"));
    const project = projectAt(path.join(dir, "depot", "Game"), "");
    expect(associationOf(project)).toBe("");
    expect(findEngineDir(project)).toBe(engine);
  });

  it("finds a launcher install of the project's version", () => {
    const engine = engineAt(path.join(dir, "UE_5.7"));
    const programData = path.join(dir, "ProgramData");
    fs.mkdirSync(path.join(programData, "Epic", "UnrealEngineLauncher"), { recursive: true });
    fs.writeFileSync(
      path.join(programData, "Epic", "UnrealEngineLauncher", "LauncherInstalled.dat"),
      JSON.stringify({ InstallationList: [{ AppName: "UE_5.6", InstallLocation: path.join(dir, "nope") }, { AppName: "UE_5.7", InstallLocation: path.join(dir, "UE_5.7") }] }),
    );
    expect(launcherEngine("5.7", programData)).toBe(engine);
    expect(launcherEngine("5.6", programData)).toBeNull();
    expect(launcherEngine("5.7", path.join(dir, "none"))).toBeNull();
  });

  it("gives null when nothing names an engine that exists", () => {
    expect(findEngineDir(projectAt(path.join(dir, "Lone"), ""))).toBeNull();
    expect(findEngineDir(path.join(dir, "missing"))).toBeNull();
  });
});
