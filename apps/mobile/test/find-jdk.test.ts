/**
 * The APK build's JDK search (#672): JAVA_HOME_17, JAVA_HOME when it is a JDK
 * 17, then the usual install folders, and a list of where it looked when it
 * finds none. Fake JDKs are folders whose bin/java prints a version.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "find-jdk.sh");
const bash = spawnSync("bash", ["-c", "echo ok"], { encoding: "utf-8" }).stdout?.trim() === "ok";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "find-jdk-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** A folder that looks like a JDK whose java says `version`. */
function jdk(rel: string, version: string, javac = true): string {
  const home = path.join(root, rel);
  fs.mkdirSync(path.join(home, "bin"), { recursive: true });
  fs.writeFileSync(path.join(home, "bin", "java"), `#!/usr/bin/env bash\necho 'openjdk version "${version}" 2025-10-21' >&2\n`, { mode: 0o755 });
  if (javac) fs.writeFileSync(path.join(home, "bin", "javac"), "#!/usr/bin/env bash\n", { mode: 0o755 });
  return home;
}

function find(env: Record<string, string>): { code: number | null; out: string; err: string } {
  // The machine's own install folders and JAVA_HOME, in any casing, are replaced by the fakes.
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(programfiles|programw6432|localappdata|java_home|java_home_17)$/i.test(k)) base[k] = v;
  const fakes = { JAVA_HOME: "", JAVA_HOME_17: "", ProgramFiles: path.join(root, "pf"), ProgramW6432: path.join(root, "pf"), LOCALAPPDATA: path.join(root, "local") };
  const r = spawnSync("bash", [script], { env: { ...base, ...fakes, ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf-8" });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr };
}
const same = (a: string, b: string) => expect(path.resolve(a).toLowerCase()).toBe(path.resolve(b).toLowerCase());

describe.skipIf(!bash)("the APK build's JDK search", () => {
  it("takes JAVA_HOME when it is a JDK 17", () => {
    const home = jdk("custom/jdk", "17.0.12");
    jdk("pf/Microsoft/jdk-17.0.21-hotspot", "17.0.21");
    const r = find({ JAVA_HOME: home });
    expect(r.code).toBe(0);
    same(r.out, home);
  });

  it("passes over a JAVA_HOME that is not 17 and finds the Microsoft build under Program Files, newest first", () => {
    const old = jdk("custom/jdk21", "21.0.5");
    jdk("pf/Microsoft/jdk-17.0.9-hotspot", "17.0.9");
    const newest = jdk("pf/Microsoft/jdk-17.0.21-hotspot", "17.0.21");
    const r = find({ JAVA_HOME: old });
    expect(r.code).toBe(0);
    same(r.out, newest);
  });

  it("still finds Android's own jdk17 folder, and skips a JRE without javac", () => {
    jdk("pf/Eclipse Adoptium/jdk-17.0.8-jre", "17.0.8", false);
    const android = jdk("local/Android/jdk17", "17.0.6");
    const r = find({});
    expect(r.code).toBe(0);
    same(r.out, android);
  });

  it("names where it looked when there is no JDK 17", () => {
    jdk("pf/Java/jdk-21", "21.0.1");
    const r = find({});
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toMatch(/No JDK 17 found\. Set JAVA_HOME/);
    expect(r.err).toMatch(/Microsoft\/jdk-17\*/);
    expect(r.err).toMatch(/Android\/jdk17/);
  });
});
