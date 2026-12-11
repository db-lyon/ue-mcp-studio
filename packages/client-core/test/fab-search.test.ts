import { describe, expect, it } from "vitest";
import type { ToolCallRecord, TranscriptEntry } from "@ue-mcp-studio/shared";
import { fabFilters, fabSearchOf, mainTimeline } from "../src/index.js";

const URL_FULL = "https://www.fab.com/search?q=stylized+rocks&listing_types=3d-model&asset_formats=unreal-engine&is_free=1";

const call = (over: Partial<ToolCallRecord> = {}): ToolCallRecord => ({
  id: "c1",
  name: "ue_mcp",
  input: { action: "call", category: "fab", method: "open_search", params: { query: "stylized rocks", open: false } },
  outcome: "done",
  startedAt: "",
  result: JSON.stringify({ url: URL_FULL, opened: false }),
  ...over,
});

describe("Search on Fab (#25)", () => {
  it("reads the query and filters from the URL fab.open_search built", () => {
    const s = fabSearchOf(call())!;
    expect(s).toEqual({ url: URL_FULL, query: "stylized rocks", listingType: "3d-model", assetFormat: "unreal-engine", free: true });
    expect(fabFilters(s)).toEqual(["3d model", "unreal engine", "Free only"]);
  });

  it("leaves out filters the search did not set", () => {
    const s = fabSearchOf(call({ result: JSON.stringify({ url: "https://www.fab.com/search?q=door", opened: true }) }))!;
    expect(s).toEqual({ url: "https://www.fab.com/search?q=door", query: "door", free: false });
    expect(fabFilters(s)).toEqual([]);
  });

  it("is no card for another call, a failed call, or a URL that is not fab.com's search page", () => {
    expect(fabSearchOf(call({ input: { action: "call", category: "fab", method: "list_owned" } }))).toBeNull();
    expect(fabSearchOf(call({ outcome: "error" }))).toBeNull();
    for (const url of ["http://www.fab.com/search?q=x", "https://fab.com.evil.example/search?q=x", "https://www.fab.com/listings/abc", "javascript:alert(1)"]) {
      expect(fabSearchOf(call({ result: JSON.stringify({ url }) }))).toBeNull();
    }
  });

  it("reads the call on a projected surface too, where the category is the tool", () => {
    expect(fabSearchOf(call({ name: "fab", input: { action: "open_search", query: "stylized rocks" } }))?.query).toBe("stylized rocks");
  });

  it("puts the card on its own line after the call, out of the folded steps", () => {
    const entries: TranscriptEntry[] = [
      { kind: "user", text: "rocks?", at: "" },
      { kind: "tool", call: call({ id: "a", input: { action: "call", category: "asset", method: "list" }, result: "{}" }) },
      { kind: "tool", call: call({ id: "b" }) },
      { kind: "assistant", text: "Try that search.", at: "" } as TranscriptEntry,
    ];
    expect(mainTimeline(entries).map((i) => i.kind)).toEqual(["entry", "steps", "fab", "entry"]);
  });
});
