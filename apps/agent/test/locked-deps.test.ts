/** A release is built from the packages package-lock.json names, not from whatever an old install left behind. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore a build script, without types
import { unlockedPackages } from "../../../scripts/locked-deps.mjs";

const SDK = "apps/agent/node_modules/@anthropic-ai/claude-agent-sdk";
let root: string;

const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), JSON.stringify(value));
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-locked-deps-"));
  write("package-lock.json", {
    packages: {
      "": { version: "1.0.0" },
      "apps/agent": { version: "1.0.0" },
      "node_modules/@ue-mcp-studio/agent": { resolved: "apps/agent", link: true },
      "node_modules/other-platform": { version: "1.0.0", optional: true },
      [SDK]: { version: "0.3.354" },
    },
  });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("unlockedPackages", () => {
  it("accepts an install that matches the lockfile, without another platform's optional packages", () => {
    write(`${SDK}/package.json`, { version: "0.3.354" });
    expect(unlockedPackages(root)).toEqual([]);
  });

  it("names a package left at an older version", () => {
    write(`${SDK}/package.json`, { version: "0.3.296" });
    expect(unlockedPackages(root)).toEqual([`${SDK} is 0.3.296, package-lock.json has 0.3.354`]);
  });

  it("names a package that is not installed", () => {
    expect(unlockedPackages(root)).toEqual([`${SDK} is missing, package-lock.json has 0.3.354`]);
  });
});
