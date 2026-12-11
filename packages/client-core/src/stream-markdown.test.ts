import { describe, expect, it } from "vitest";
import { provisionalMarkdown } from "./stream-markdown.js";

describe("provisionalMarkdown (#177)", () => {
  it("closes the spans the last paragraph left open", () => {
    expect(provisionalMarkdown("Done. **BP_Hero** dashes 600 units on `IA_Dash`, **M_Shrine_Emi")).toBe("Done. **BP_Hero** dashes 600 units on `IA_Dash`, **M_Shrine_Emi**");
    expect(provisionalMarkdown("Uses `IA_Da")).toBe("Uses `IA_Da`");
    expect(provisionalMarkdown("It is *very **bold")).toBe("It is *very **bold***");
  });

  it("drops a marker with nothing after it yet", () => {
    expect(provisionalMarkdown("Done. **")).toBe("Done. ");
    expect(provisionalMarkdown("Done `")).toBe("Done ");
    expect(provisionalMarkdown("**")).toBe("");
  });

  it("shows an unfinished link as its text", () => {
    expect(provisionalMarkdown("See [the docs](https://ex")).toBe("See the docs");
    expect(provisionalMarkdown("See [the do")).toBe("See the do");
    expect(provisionalMarkdown("See [the docs](https://ex.com) now")).toBe("See [the docs](https://ex.com) now");
  });

  it("closes an open code fence and leaves its inside alone", () => {
    expect(provisionalMarkdown("Here:\n\n```cpp\nint* p = **q")).toBe("Here:\n\n```cpp\nint* p = **q\n```");
  });

  it("leaves list markers, escapes, closed spans and earlier paragraphs as they are", () => {
    expect(provisionalMarkdown("Steps:\n\n* one\n* two")).toBe("Steps:\n\n* one\n* two");
    expect(provisionalMarkdown("2 \\* 3 is **six**")).toBe("2 \\* 3 is **six**");
    expect(provisionalMarkdown("A **b** c\n\nNext")).toBe("A **b** c\n\nNext");
  });
});
