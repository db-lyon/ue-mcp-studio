// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Reply } from "./Transcript";

const writeText = vi.fn(async (_text: string) => {});
beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  cleanup();
  writeText.mockClear();
});

const reply = "## Plan\n\n- **one**\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```cpp\nint main() {}\n```\n";

describe("copying a reply", () => {
  it("copies the reply as the markdown the agent wrote, and says so", async () => {
    render(<Reply text={reply} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy as markdown" })));
    expect(writeText).toHaveBeenCalledWith(reply);
    expect(screen.getByRole("button", { name: "Copied as markdown" })).toBeTruthy();
  });

  /** Selects from the start of `from` to the end of `to` and copies, returning what went on the clipboard. */
  function copySelection(from: Node, to: Node): Record<string, string> {
    const range = document.createRange();
    range.setStartBefore(from);
    range.setEndAfter(to);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    const data: Record<string, string> = {};
    const msg = document.querySelector(".msg")!;
    fireEvent.copy(msg, { clipboardData: { setData: (type: string, value: string) => void (data[type] = value) } });
    return data;
  }

  it("copies a whole selected reply as markdown, leaving out the copy buttons (#675)", () => {
    render(<Reply text={reply} />);
    const md = document.querySelector(".md")!;
    const data = copySelection(md.querySelector("h2")!, md.querySelector(".md-pre")!);
    expect(data["text/plain"]).toBe("## Plan\n\n- **one**\n- two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```cpp\nint main() {}\n```");
    expect(data["text/html"]).toContain("<strong>one</strong>");
  });

  it("copies part of a list as list items, and part of a code block as a fence (#675)", () => {
    render(<Reply text={reply} />);
    const items = document.querySelectorAll("li");
    expect(copySelection(items[0], items[1])["text/plain"]).toBe("- **one**\n- two");
    const code = document.querySelector("pre code")!;
    expect(copySelection(code.firstChild!, code.firstChild!)["text/plain"]).toBe("```cpp\nint main() {}\n```");
  });

  it("copies a link and inline code inside a paragraph with their markdown (#675)", () => {
    render(<Reply text={"See [the docs](https://example.com/a) and `run()` now."} />);
    const p = document.querySelector(".md p")!;
    expect(copySelection(p.firstChild!, p.lastChild!)["text/plain"]).toBe("See [the docs](https://example.com/a) and `run()` now.");
  });

  it("keeps nested and numbered lists, task boxes, quotes and line breaks (#675)", () => {
    render(<Reply text={"1. first\n   - inner\n2. second\n\n- [x] done\n- [ ] open\n\n> quoted\n> line\n\nline one\nline two"} />);
    const md = document.querySelector(".md")!;
    expect(copySelection(md.firstElementChild!, md.lastElementChild!)["text/plain"]).toBe(
      "1. first\n   - inner\n2. second\n\n- [x] done\n- [ ] open\n\n> quoted\n> line\n\nline one\nline two",
    );
  });

  it("copies a code block's code alone", async () => {
    render(<Reply text={reply} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy" })));
    expect(writeText).toHaveBeenCalledWith("int main() {}");
  });
});
