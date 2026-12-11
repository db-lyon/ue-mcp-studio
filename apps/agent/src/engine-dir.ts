/**
 * The Engine folder of the Unreal Engine a project is on, for the approval
 * setting that counts it as part of the project (#551). Found the ways the
 * editor finds it, from the .uproject's EngineAssociation:
 *
 * - A project inside an engine tree (a source build beside its projects, an
 *   empty association): the nearest folder above the project holding
 *   Engine/Build/Build.version.
 * - A version such as 5.7: the launcher's install of it, from
 *   LauncherInstalled.dat.
 * - A source build's id: its folder from the registry
 *   (HKCU\Software\Epic Games\Unreal Engine\Builds).
 *
 * Null when none of them names a folder that exists.
 */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/** The Engine folder under an engine root, when the root is one. */
function engineUnder(root: string): string | null {
  const dir = path.join(root, "Engine");
  return fs.existsSync(path.join(dir, "Build", "Build.version")) ? dir : null;
}

/** The project's EngineAssociation, "" when it has none or no .uproject is found. */
export function associationOf(projectDir: string): string {
  try {
    const file = fs.readdirSync(projectDir).find((f) => f.toLowerCase().endsWith(".uproject"));
    if (!file) return "";
    const raw = JSON.parse(fs.readFileSync(path.join(projectDir, file), "utf-8")) as { EngineAssociation?: unknown };
    return typeof raw.EngineAssociation === "string" ? raw.EngineAssociation.trim() : "";
  } catch {
    return "";
  }
}

/** The nearest engine root above the project. */
function enclosingEngine(projectDir: string): string | null {
  let dir = path.resolve(projectDir);
  for (;;) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
    const found = engineUnder(dir);
    if (found) return found;
  }
}

/** The launcher's install of a version, from LauncherInstalled.dat. */
export function launcherEngine(version: string, programData = process.env.ProgramData ?? "C:\\ProgramData"): string | null {
  try {
    const dat = path.join(programData, "Epic", "UnrealEngineLauncher", "LauncherInstalled.dat");
    const list = (JSON.parse(fs.readFileSync(dat, "utf-8")) as { InstallationList?: Array<{ AppName?: string; InstallLocation?: string }> }).InstallationList ?? [];
    const hit = list.find((e) => e.AppName === `UE_${version}` && typeof e.InstallLocation === "string");
    return hit ? engineUnder(hit.InstallLocation!) : null;
  } catch {
    return null;
  }
}

/** A source build's folder from the registry. */
function registeredEngine(id: string): string | null {
  if (process.platform !== "win32" || !/^\{?[0-9A-Fa-f-]{36}\}?$/.test(id)) return null;
  try {
    const out = execFileSync("reg", ["query", "HKCU\\Software\\Epic Games\\Unreal Engine\\Builds", "/v", id], { encoding: "utf-8", windowsHide: true, timeout: 5000 });
    const m = new RegExp(`${id.replace(/[{}]/g, "\\$&")}\\s+REG_SZ\\s+(.+)`, "i").exec(out);
    return m ? engineUnder(m[1].trim()) : null;
  } catch {
    return null;
  }
}

/** The project's Engine folder, or null when it cannot be found. */
export function findEngineDir(projectDir: string): string | null {
  const assoc = associationOf(projectDir);
  if (/^\d+\.\d+$/.test(assoc)) return launcherEngine(assoc) ?? enclosingEngine(projectDir);
  if (assoc) return registeredEngine(assoc) ?? enclosingEngine(projectDir);
  return enclosingEngine(projectDir);
}
