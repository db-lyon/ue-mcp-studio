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

  it("copies a code block's code alone", async () => {
    render(<Reply text={reply} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy" })));
    expect(writeText).toHaveBeenCalledWith("int main() {}");
  });
});
