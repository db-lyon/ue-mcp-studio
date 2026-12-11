import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { callInsideProject, callOutsideReason, commandInsideProject, insideProject } from "../src/project-scope.js";

const root = path.join(os.tmpdir(), "Proj");
const outside = path.join(os.tmpdir(), "Other");

describe("insideProject", () => {
  it("takes the folder and anything under it, and nothing beside it", () => {
    expect(insideProject(root, root)).toBe(true);
    expect(insideProject(root, path.join(root, "Content", "A.uasset"))).toBe(true);
    expect(insideProject(root, outside)).toBe(false);
    expect(insideProject(root, `${root}Two`)).toBe(false);
  });
});

describe("commandInsideProject", () => {
  const inside = (c: string) => commandInsideProject(root, c);
  it("allows commands that name only relative paths, URLs and null devices", () => {
    expect(inside("git status")).toBe(true);
    expect(inside("rm -rf Saved/Logs")).toBe(true);
    expect(inside("ls Source/../Content 2>/dev/null")).toBe(true);
    expect(inside("curl -s https://example.com/a > out.json")).toBe(true);
    expect(inside(`cat "${path.join(root, "a.txt")}"`)).toBe(true);
  });
  it("asks about absolute paths elsewhere, climbing out, the home folder and paths known only at run time", () => {
    expect(inside(`rm -rf "${outside}"`)).toBe(false);
    expect(inside("cp ../secrets.txt .")).toBe(false);
    expect(inside("rm -rf /")).toBe(false);
    expect(inside("ls ~/Documents")).toBe(false);
    expect(inside("cd")).toBe(false);
    expect(inside("git status && cd")).toBe(false);
    expect(inside("rm -rf $HOME/x")).toBe(false);
    expect(inside("Remove-Item $env:TEMP/x")).toBe(false);
    expect(inside("del %USERPROFILE%/x")).toBe(false);
    expect(inside("rm -rf $(pwd)/..")).toBe(false);
    expect(inside(String.raw`dir \\server\share`)).toBe(false);
  });
});

describe("commandInsideProject: what a command can reach (#674, #554)", () => {
  const inside = (c: string) => commandInsideProject(root, c);
  const drive = root.slice(0, 1).toLowerCase();
  it("asks about a Git Bash path or a redirect outside the project", () => {
    expect(inside(`mkdir -p /${drive}/ss_test && echo x > /${drive}/ss_test/a.txt`)).toBe(false);
    expect(inside(`echo x > "${path.join(outside, "a.txt")}"`)).toBe(false);
    expect(inside(`echo x >> /${drive}/ss_test/a.txt`)).toBe(false);
  });
  it("asks about any command that runs an interpreter, a shell or a script, whatever it names", () => {
    expect(inside(`python -c "open('C:/ss_test/a.txt','w').write('x')"`)).toBe(false);
    expect(inside(`python -c "import os; open(os.path.join('C:', 'x'),'w')"`)).toBe(false);
    expect(inside("python3 Tools/gen.py")).toBe(false);
    expect(inside("node -e \"require('fs').writeFileSync('x','y')\"")).toBe(false);
    expect(inside("powershell -Command Set-Content x y")).toBe(false);
    expect(inside("cmd /c echo hi")).toBe(false);
    expect(inside("bash -c 'echo hi'")).toBe(false);
    expect(inside("./Scripts/setup.sh")).toBe(false);
    expect(inside("git status && FOO=1 /usr/bin/env python x.py")).toBe(false);
    expect(inside("ls | xargs rm")).toBe(false);
  });
  it("lets a command that only reads look outside the project, unless its output goes there", () => {
    expect(inside(`grep -rn FVector "${path.join(outside, "Engine", "Source")}"`)).toBe(true);
    expect(inside(`ls "${outside}" 2>&1 | head -5`)).toBe(true);
    expect(inside(`find "${outside}" -name "*.h"`)).toBe(true);
    expect(inside(`find "${outside}" -name "*.h" -delete`)).toBe(false);
    expect(inside(`cat "${path.join(outside, "a")}" > "${path.join(outside, "b")}"`)).toBe(false);
    expect(inside(`cat "${path.join(outside, "a")}" | tee "${path.join(outside, "b")}"`)).toBe(false);
    expect(inside(`cd "${outside}" && rm x`)).toBe(false);
  });
  it("reads a quoted path with spaces as one path", () => {
    const spaced = path.join(root, "My Folder", "a.txt");
    expect(inside(`rm "${spaced}"`)).toBe(true);
  });
});

describe("callOutsideReason", () => {
  it("says why a call asks, and nothing for one that stays inside", () => {
    expect(callOutsideReason(root, "shell", { command: "git status" })).toBeNull();
    expect(callOutsideReason(root, "shell", { command: "python x.py" })).toMatch(/^runs python/);
    expect(callOutsideReason(root, "shell", { command: `rm -rf "${outside}"` })).toMatch(/outside the project$/);
    expect(callOutsideReason(root, "write_file", { path: "../a.txt" })).toBe("changes a file outside the project");
    expect(callOutsideReason(root, "ue_mcp", { action: "call", category: "editor", method: "execute_python" })).toMatch(/editor/);
  });
});

describe("callInsideProject", () => {
  it("reads a file change's path against the project folder", () => {
    expect(callInsideProject(root, "write_file", { path: "Config/DefaultGame.ini" })).toBe(true);
    expect(callInsideProject(root, "edit_file", { path: path.join(outside, "a.txt") })).toBe(false);
    expect(callInsideProject(root, "edit_file", { path: "../a.txt" })).toBe(false);
    expect(callInsideProject(root, "shell", { command: "git status" })).toBe(true);
  });
});

describe("variables a command sets (#551)", () => {
  it("reads a path held in a variable where it is used", () => {
    // The command from the report: reading engine headers through a variable.
    const read = `d=../Engine/Plugins/Marketplace/DirectiveSystem/Source/DirectiveSystem; cat "$d/Public/Core/DSAction.h" "$d/Public/Core/DSGoal.h"; cat Source/Game/Game.Build.cs`;
    expect(commandInsideProject(root, read)).toBe(true);
    expect(callOutsideReason(root, "shell", { command: `d=${outside}; rm -rf "$d/x"` })).toMatch(/outside the project$/);
    expect(callOutsideReason(root, "shell", { command: "d=../Other; echo x > ${d}/a.txt" })).toMatch(/^writes to/);
  });

  it("asks when a program that changes things uses a variable the command never set", () => {
    expect(callOutsideReason(root, "shell", { command: 'rm -rf "$TARGET/x"' })).toBe("names a path that is only known when it runs");
    expect(commandInsideProject(root, 'cat "$X/a.h"')).toBe(true);
  });
});

describe("the engine folder counted as the project (#551)", () => {
  const engine = path.join(os.tmpdir(), "UE_5.7", "Engine");
  it("lets commands and file changes in it through, and nothing beside it", () => {
    expect(callOutsideReason(root, "shell", { command: `touch "${path.join(engine, "Source", "a.h")}"` })).toMatch(/outside the project$/);
    expect(callOutsideReason(root, "shell", { command: `touch "${path.join(engine, "Source", "a.h")}"` }, [engine])).toBeNull();
    expect(callOutsideReason(root, "write_file", { path: path.join(engine, "Config", "a.ini") }, [engine])).toBeNull();
    expect(callOutsideReason(root, "write_file", { path: path.join(outside, "a.ini") }, [engine])).toBe("changes a file outside the project");
  });
});
