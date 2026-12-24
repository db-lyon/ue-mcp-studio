/**
 * The models a Claude sign-in runs, read from the Claude runtime itself, so
 * the picker offers what the bundled Agent SDK's runtime lists and a newer SDK
 * is all a new model needs.
 */
import * as fs from "node:fs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { claudeEnv, claudeHome } from "./claude-auth.js";
import { claudePickerModels, type RuntimeModel } from "./claude-ids.js";
import { installedRuntime } from "./runtime.js";

const READ_MS = 15_000;
/** How long a failed read stands before the runtime is asked again. */
const RETRY_MS = 60_000;

/** Ask the runtime for its models. It sends no request to a model: the prompt never yields a message. */
async function readRuntime(exe: string): Promise<RuntimeModel[]> {
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    fs.mkdirSync(claudeHome(), { recursive: true });
    const q = query({
      prompt: (async function* () {
        await new Promise<void>((resolve) => abort.signal.addEventListener("abort", () => resolve(), { once: true }));
      })(),
      options: { pathToClaudeCodeExecutable: exe, abortController: abort, env: claudeEnv(), cwd: claudeHome(), settingSources: [], tools: [], persistSession: false },
    });
    return await Promise.race([
      q.supportedModels(),
      new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("the Claude runtime did not list its models in time")), READ_MS))),
    ]);
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** The signed-in account's Claude models, read once per account. */
export class ClaudeModels {
  private read: { account: string; at: number; models: Array<{ id: string; name: string }> | null } | null = null;
  private reading: { account: string; done: Promise<void> } | null = null;

  constructor(
    private readonly log: (message: string) => void,
    private readonly ask: (exe: string) => Promise<RuntimeModel[]> = readRuntime,
    private readonly runtime: () => string | null = installedRuntime,
  ) {}

  /** The models last read for this account; null before that, so the built-in list stands in. */
  list(account: string | null): Array<{ id: string; name: string }> | null {
    return account !== null && this.read?.account === account ? this.read.models : null;
  }

  /** Read them when this account's have not been; null is signed out. */
  refresh(account: string | null): Promise<void> {
    if (account === null) return Promise.resolve();
    if (this.reading?.account === account) return this.reading.done;
    if (this.read?.account === account && (this.read.models || Date.now() - this.read.at < RETRY_MS)) return Promise.resolve();
    const exe = this.runtime();
    if (!exe) return Promise.resolve();
    const done = this.ask(exe)
      .then((rows) => claudePickerModels(rows), (e: unknown) => {
        this.log(`the Claude runtime's models could not be read: ${e instanceof Error ? e.message : String(e)}`);
        return [];
      })
      .then((models) => {
        if (this.reading?.done !== done) return;
        this.read = { account, at: Date.now(), models: models.length ? models : null };
        this.reading = null;
      });
    this.reading = { account, done };
    return done;
  }
}
