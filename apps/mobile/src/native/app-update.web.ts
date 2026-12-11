/** The self-update in the browser build and the UI tests: tests set globalThis.__studioAppUpdate. */
import type { AppUpdate, UpdateChannel } from "./app-update-pick";

interface Fake {
  canSelfUpdate?: boolean;
  installed?: number;
  check?: () => Promise<{ channel: UpdateChannel; update: AppUpdate | null }>;
  install?: (u: AppUpdate) => Promise<void>;
}
const fake = (): Fake => (globalThis as { __studioAppUpdate?: Fake }).__studioAppUpdate ?? {};

export const canSelfUpdate = (): boolean => fake().canSelfUpdate ?? false;
export const installedCode = (): number => fake().installed ?? 0;
export const checkForUpdate = (): Promise<{ channel: UpdateChannel; update: AppUpdate | null }> => fake().check?.() ?? Promise.resolve({ channel: "stable", update: null });
export const installUpdate = (u: AppUpdate): Promise<void> => fake().install?.(u) ?? Promise.resolve();
