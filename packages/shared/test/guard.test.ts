import { describe, expect, it } from "vitest";
import { guardBlockOf, guardMetaOf, guardOverrideOf, guardTitle } from "../src/guard";

describe("a ue-mcp guard in the chat (#163)", () => {
  it("reads a block that names its guard, one from an older ue-mcp that does not, and a guard that errored", () => {
    expect(guardBlockOf("Error [WRITE_BLOCKED]: guard 'no-deletes' blocked (delete_asset) on Content/A.uasset, Content/B.uasset: deletes need a review")).toEqual({
      guard: "no-deletes", call: "delete_asset", paths: ["Content/A.uasset", "Content/B.uasset"], reason: "deletes need a review",
    });
    expect(guardBlockOf("Error [WRITE_BLOCKED]: blocked (place_actor): exit 3")).toEqual({ guard: null, call: "place_actor", paths: [], reason: "exit 3" });
    expect(guardBlockOf("Error [WRITE_BLOCKED]: guard 'lint' errored on save_asset: spawn ENOENT")).toMatchObject({ guard: "lint", call: "save_asset", reason: "the guard failed: spawn ENOENT" });
  });

  it("leaves every other failure alone", () => {
    expect(guardBlockOf("Error [TIMEOUT]: the editor did not answer")).toBeNull();
    expect(guardBlockOf("Error [WRITE_BLOCKED]: this session is read only")).toBeNull();
    expect(guardBlockOf("blocked (place_actor): not an error line")).toBeNull();
  });

  it("names the guard in the card's title when it is known", () => {
    expect(guardTitle({ guard: "no-deletes", call: "", reason: "", paths: [] })).toBe("Guard no-deletes blocked this call");
    expect(guardTitle({ guard: null, call: "", reason: "", paths: [] })).toBe("A ue-mcp guard blocked this call");
  });

  it("turns ue-mcp's override form into the card's three answers", () => {
    const guard = guardMetaOf({ "ue-mcp/guard": { guard: "no-deletes", method: "delete_asset", call: "asset(delete)", reason: "deletes need a review", paths: ["Content/A.uasset"] } });
    expect(guard).toEqual({ guard: "no-deletes", call: "asset(delete)", reason: "deletes need a review", paths: ["Content/A.uasset"] });
    const fields = { decision: { type: "string", enum: ["allow", "allow_session", "deny"], enumNames: ["Allow this call", "Allow for this session", "Deny"] } };
    expect(guardOverrideOf({ guard, fields })).toMatchObject({ field: "decision", allowOnce: "allow", allowSession: "allow_session", deny: "deny" });
    expect(guardOverrideOf({ guard: null, fields })).toBeNull();
    expect(guardMetaOf({ other: {} })).toBeNull();
    expect(guardMetaOf(undefined)).toBeNull();
  });
});
