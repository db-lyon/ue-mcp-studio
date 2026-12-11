/**
 * How many images a request carries. A conversation resends every image it
 * has seen, and a long one passes what a provider takes in one request: the
 * Messages API's 100 images and 32 MB, and Claude Code drops images past its
 * own limit, after which every turn of the conversation failed the same way
 * (#677). Before each request the oldest images become a line of text saying
 * one was there.
 *
 * Images are left out in steps rather than one at a time, so the start of the
 * conversation, which the provider caches, changes once every STEP images
 * instead of on every new one.
 */

/** Below this many images nothing is left out. */
export const MAX_IMAGES = 40;
/** What is kept when images are left out: between KEEP and MAX_IMAGES - 1. */
export const KEEP_IMAGES = 20;
const STEP = MAX_IMAGES - KEEP_IMAGES;
/** Base64 characters of image data a request carries at most. */
export const MAX_IMAGE_CHARS = 20 * 1024 * 1024;
const BYTE_STEP = 5;

export const IMAGE_LEFT_OUT = "[An earlier image was left out of this request to stay within the model's image limits. Read or capture it again if it is still needed.]";

interface ImageBlock {
  type: "image";
  data?: string;
}
type Block = { type: string; [k: string]: unknown };
type Message = { role: string; content?: unknown; [k: string]: unknown };

const isImage = (b: unknown): b is ImageBlock => !!b && typeof b === "object" && (b as Block).type === "image";

/** How many of `count` images, oldest first, to leave out. */
export function imagesToLeaveOut(sizes: readonly number[]): number {
  const count = sizes.length;
  let drop = count < MAX_IMAGES ? 0 : Math.floor((count - KEEP_IMAGES) / STEP) * STEP;
  const kept = (from: number) => sizes.slice(from).reduce((a, b) => a + b, 0);
  while (drop < count && kept(drop) > MAX_IMAGE_CHARS) drop = Math.min(count, drop + BYTE_STEP);
  return drop;
}

/** The messages with their oldest images replaced by a line of text, or the same array when none needs to go. */
export function withinImageBudget<M extends Message>(messages: readonly M[]): readonly M[] {
  const sizes: number[] = [];
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) if (isImage(b)) sizes.push(typeof b.data === "string" ? b.data.length : 0);
  }
  let drop = imagesToLeaveOut(sizes);
  if (drop === 0) return messages;
  return messages.map((m) => {
    if (drop === 0 || !Array.isArray(m.content) || !m.content.some(isImage)) return m;
    const content = (m.content as unknown[]).map((b) => {
      if (!isImage(b) || drop === 0) return b;
      drop--;
      return { type: "text", text: IMAGE_LEFT_OUT };
    });
    return { ...m, content };
  });
}
