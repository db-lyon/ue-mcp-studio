import { describe, expect, it } from "vitest";
import { IMAGE_LEFT_OUT, KEEP_IMAGES, MAX_IMAGE_CHARS, MAX_IMAGES, imagesToLeaveOut, withinImageBudget } from "../src/image-budget.js";

const image = (data = "aaaa") => ({ type: "image", data, mimeType: "image/png" });
const read = (i: number, data?: string) => ({ role: "toolResult", toolCallId: `c${i}`, content: [{ type: "text", text: `shot ${i}` }, image(data)] });
const history = (n: number, data?: string) => Array.from({ length: n }, (_, i) => read(i, data));
const images = (ms: ReadonlyArray<{ content?: unknown }>) => ms.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "image").length;

describe("withinImageBudget (#677)", () => {
  it("sends a history under the limit as it is", () => {
    const h = history(MAX_IMAGES - 1);
    expect(withinImageBudget(h)).toBe(h);
  });

  it("leaves out the oldest images in steps, so the cached start of the conversation changes rarely", () => {
    expect(images(withinImageBudget(history(MAX_IMAGES)))).toBe(KEEP_IMAGES);
    expect(images(withinImageBudget(history(MAX_IMAGES + 5)))).toBe(KEEP_IMAGES + 5);
    expect(images(withinImageBudget(history(106)))).toBeLessThan(MAX_IMAGES);
    const out = withinImageBudget(history(MAX_IMAGES)) as Array<{ content: Array<{ type: string; text?: string }> }>;
    expect(out[0].content).toEqual([{ type: "text", text: "shot 0" }, { type: "text", text: IMAGE_LEFT_OUT }]);
    expect(out[MAX_IMAGES - 1].content[1].type).toBe("image");
  });

  it("keeps the image data under the request size budget", () => {
    const big = "x".repeat(Math.ceil(MAX_IMAGE_CHARS / 10));
    const out = withinImageBudget(history(30, big));
    expect(images(out) * big.length).toBeLessThanOrEqual(MAX_IMAGE_CHARS);
    expect(images(out)).toBeGreaterThan(0);
  });

  it("counts images in user messages and leaves text alone", () => {
    const h = [{ role: "user", content: "hello" }, { role: "user", content: [image(), image()] }, { role: "assistant", content: [{ type: "text", text: "ok" }] }];
    expect(withinImageBudget(h)).toBe(h);
    expect(imagesToLeaveOut([])).toBe(0);
  });
});
