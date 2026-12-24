// Whether node_modules holds what package-lock.json names. The bundle takes its packages, and the Claude runtime's
// version, from node_modules, so a release built on an old install ships old ones.
import * as fs from "node:fs";
import * as path from "node:path";

/** Each package whose installed version is not the lockfile's, one line each. A missing optional package is fine. */
export function unlockedPackages(root) {
  const { packages } = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf-8"));
  const wrong = [];
  for (const [dir, locked] of Object.entries(packages)) {
    if (!dir.includes("node_modules/") || locked.link) continue;
    const file = path.join(root, dir, "package.json");
    const installed = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")).version : null;
    if (installed === locked.version || (installed === null && (locked.optional || locked.devOptional))) continue;
    wrong.push(`${dir} is ${installed ?? "missing"}, package-lock.json has ${locked.version}`);
  }
  return wrong;
}
