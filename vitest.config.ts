import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { isClaudeCodeStream, patchClaudeCodeStream } from "./scripts/pi-claude-code-patch.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const piClaudeCode = path.join(root, "node_modules", "@earendil-works", "pi-claude-code", "src");

// Studio reads the user's own instruction file and skills from the home folder: tests get one of their own.
export default defineConfig({
  // pi-claude-code's request body goes through onPayload, as in the bundle (scripts/pi-claude-code-patch.mjs).
  plugins: [{ name: "pi-claude-code", enforce: "pre", transform: (code: string, id: string) => (isClaudeCodeStream(id.split("?")[0]) ? patchClaudeCodeStream(code) : undefined) }],
  // pi-claude-code ships as TypeScript source; the durable harness imports it by this name, and its modules by
  // studio-pi-claude-code/<module> (scripts/bundle-agent.mjs does the same).
  resolve: {
    alias: [
      { find: /^studio-pi-claude-code$/, replacement: path.join(piClaudeCode, "provider.ts") },
      { find: /^studio-pi-claude-code\/([\w-]+)$/, replacement: path.join(piClaudeCode, "$1.ts") },
    ],
  },
  test: {
    env: { STUDIO_USER_HOME: path.join(os.tmpdir(), "studio-test-home") },
    // jsdom's Web Storage where Node's own (25 and later) would shadow it (vitest.setup.ts).
    setupFiles: [path.join(root, "vitest.setup.ts")],
    server: { deps: { inline: [/pi-claude-code/] } },
  },
});
