// @vitest-environment jsdom
/** Copy as markdown under a reply, and Copy on a code block: the web's .msg-copy and .code-copy on a phone. */
import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { Reply } from "../src/chat/Transcript";
import { clip } from "./mocks/clipboard";
import { renderInProject, settle } from "./helpers";

const reply = "## Plan\n\n- **one**\n- two\n\n```cpp\nint main() {}\n```\n";

describe("copying a reply on a phone", () => {
  it("copies the reply as the markdown the agent wrote, and says so", async () => {
    renderInProject(<Reply text={reply} />);
    fireEvent.click(screen.getByLabelText("Copy as markdown"));
    await settle();
    expect(clip.text).toBe(reply);
    expect(screen.getByLabelText("Copied as markdown")).toBeTruthy();
  });

  it("copies a code block's code alone", async () => {
    renderInProject(<Reply text={reply} />);
    fireEvent.click(screen.getByLabelText("Copy"));
    await settle();
    expect(clip.text).toBe("int main() {}");
  });
});
