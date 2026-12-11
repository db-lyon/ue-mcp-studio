import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain ES module of the build scripts, without types.
import { ico, launcherMark, mark } from "../../../scripts/studio-mark.mjs";

type Image = { w: number; h: number; px: Buffer };
const at = (img: Image, x: number, y: number): number[] => [...img.px.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 4)];

describe("the app's and Studio's marks (#613)", () => {
  it("draw the UE-MCP app as Studio's mark inside out, so the two tell apart on the taskbar", () => {
    const studio: Image = mark(32);
    const app: Image = launcherMark(32);
    // Studio: an orange dot on a dark tile. The app: a dark dot on an orange tile.
    expect(at(studio, 16, 16).slice(0, 3)).toEqual([0xe8, 0x72, 0x0c]);
    expect(at(app, 16, 16).slice(0, 3)).toEqual([0x13, 0x13, 0x12]);
    expect(at(studio, 16, 3).slice(0, 3)).toEqual([0x13, 0x13, 0x12]);
    expect(at(app, 16, 3).slice(0, 3)).toEqual([0xe8, 0x72, 0x0c]);
    // The same shape: transparent corners, opaque tile.
    expect(at(app, 0, 0)[3]).toBe(at(studio, 0, 0)[3]);
    expect(at(app, 16, 3)[3]).toBe(255);
  });

  it("writes either mark as an icon file", () => {
    const studio: Buffer = ico();
    const app: Buffer = ico(undefined, launcherMark);
    expect(app.readUInt16LE(4)).toBe(studio.readUInt16LE(4));
    expect(app.equals(studio)).toBe(false);
  });
});
