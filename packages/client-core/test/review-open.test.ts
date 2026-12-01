import { describe, expect, it } from "vitest";
import type { ReviewItem } from "@ue-mcp-studio/shared";
import { reviewOpenTarget } from "../src/index.js";

const item = (o: Partial<ReviewItem>): ReviewItem => ({ path: "Content/SM_Box.uasset", status: "added", kind: "package", group: "asset", state: "pending", ...o }) as ReviewItem;

describe("what a review item's Open opens", () => {
  it("opens an asset by its object path, from anywhere", () => {
    for (const remote of [false, true]) expect(reviewOpenTarget(item({ asset: "/Game/SM_Box.SM_Box" }), remote)).toEqual({ kind: "asset", path: "/Game/SM_Box.SM_Box" });
  });
  it("opens a config or source file only on the computer", () => {
    const ini = item({ path: "Config/DefaultGame.ini", kind: "config", group: "config", status: "modified" });
    expect(reviewOpenTarget(ini, false)).toEqual({ kind: "file", path: "Config/DefaultGame.ini" });
    expect(reviewOpenTarget(ini, true)).toBeNull();
  });
  it("has nothing to open for a deleted item", () => {
    expect(reviewOpenTarget(item({ status: "deleted", asset: "/Game/SM_Box.SM_Box" }), false)).toBeNull();
  });
});
