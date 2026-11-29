// Bundle the agent into one ESM file, so an installed extension needs no node_modules.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { CLAUDE_SIGN_IN_AVAILABLE } from "@ue-mcp-studio/shared";
import { patchClaudeCodeStream } from "./pi-claude-code-patch.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The Claude runtime the subscription route fetches must match the bundled SDK.
const sdkVersion = JSON.parse(fs.readFileSync(path.join(root, "apps", "agent", "node_modules", "@anthropic-ai", "claude-agent-sdk", "package.json"), "utf-8")).version;
fs.rmSync(path.join(root, "apps", "agent", "dist"), { recursive: true, force: true });
const result = await build({
  // The extension, and the turn host: the process a Claude sign-in turn runs in, so it outlives a daemon restart.
  entryPoints: {
    index: path.join(root, "apps", "agent", "src", "index.ts"),
    "turn-host": path.join(root, "apps", "agent", "src", "turn-host-main.ts"),
    // The durable harness: one long-lived process per project that owns its Pi Durable storage.
    "durable-harness": path.join(root, "apps", "agent", "src", "durable", "harness-main.ts"),
    // Studio's extension alone, which a harness an older Studio started installs over its own.
    "durable-extension": path.join(root, "apps", "agent", "src", "durable", "extension.ts"),
    // Code mode's worker thread, which the harness's sandbox starts from beside itself.
    "codemode-worker": path.join(root, "apps", "agent", "src", "durable", "codemode-worker.ts"),
  },
  // pi-claude-code ships as TypeScript source from its pinned commit: only the durable harness imports it, by this
  // name, and its modules by studio-pi-claude-code/<module>.
  plugins: [{
    name: "pi-claude-code",
    setup(b) {
      // Its real path, as esbuild resolves the package's own imports: one copy of each module, linked node_modules or not.
      const src = fs.realpathSync(path.join(root, "node_modules", "@earendil-works", "pi-claude-code", "src"));
      b.onResolve({ filter: /^studio-pi-claude-code$/ }, () => ({ path: path.join(src, "provider.ts") }));
      b.onResolve({ filter: /^studio-pi-claude-code\/[\w-]+$/ }, (args) => ({ path: path.join(src, `${args.path.slice("studio-pi-claude-code/".length)}.ts`) }));
      // Its request body goes through onPayload, as every pi-ai API's does (scripts/pi-claude-code-patch.mjs).
      b.onLoad({ filter: /pi-claude-code[\\/]src[\\/]stream\.ts$/ }, (args) => ({ contents: patchClaudeCodeStream(fs.readFileSync(args.path, "utf-8")), loader: "ts" }));
    },
  }],
  // Runs first in every entry: child processes start with no console window on Windows.
  inject: [path.join(root, "apps", "agent", "src", "hide-child-windows.ts")],
  outdir: path.join(root, "apps", "agent", "dist"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  minify: true,
  legalComments: "none",
  // Some dependencies still call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  // With the Claude sign-in off, the Agent SDK is left out of the bundle.
  define: { __CLAUDE_SDK_VERSION__: JSON.stringify(sdkVersion), __CLAUDE_SIGN_IN__: JSON.stringify(CLAUDE_SIGN_IN_AVAILABLE) },
  logLevel: "warning",
  metafile: true,
  // Metafile paths are relative to this, and scripts/notices.mjs resolves them from the root.
  absWorkingDir: root,
});
// The WebP decoder's code, which the agent loads from beside the bundle.
fs.copyFileSync(path.join(root, "node_modules", "@jsquash", "webp", "codec", "dec", "webp_dec.wasm"), path.join(root, "apps", "agent", "dist", "webp_dec.wasm"));
// QuickJS for code mode's sandbox, which the harness loads from beside itself.
fs.copyFileSync(path.join(root, "node_modules", "quickjs-wasi", "quickjs.wasm"), path.join(root, "apps", "agent", "dist", "quickjs.wasm"));
// pi-claude-code starts this script beside its own module, which in the bundle is dist/durable-harness.js.
fs.copyFileSync(path.join(root, "node_modules", "@earendil-works", "pi-claude-code", "src", "inert-mcp.mjs"), path.join(root, "apps", "agent", "dist", "inert-mcp.mjs"));
// The harness caps the cache breakpoints of the requests pi-claude-code's relay sends by wrapping its class: a
// second copy of the module would leave the relay that runs unwrapped.
const relays = Object.keys(result.metafile.inputs).filter((f) => /pi-claude-code[\\/]src[\\/]turn-relay\.ts$/.test(f));
if (relays.length !== 1) throw new Error(`pi-claude-code's turn-relay.ts is bundled ${relays.length} times: ${relays.join(", ")}`);
// Which packages went into the bundle, for the third-party notices.
fs.writeFileSync(path.join(root, "apps", "agent", "dist", "meta.json"), JSON.stringify(result.metafile));
console.log("bundled the agent into apps/agent/dist/index.js, dist/turn-host.js, dist/durable-harness.js and dist/durable-extension.js");
