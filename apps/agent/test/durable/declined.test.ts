/**
 * A reply the provider declined on the durable runtime: the message that
 * started it is taken out of the harness's conversation (a fork from just
 * before it), so the next message is answered instead of declined again.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runHarness } from "../../src/durable/harness-main.js";
import { DECLINED_NOTE } from "../../src/declined.js";
import { durableRunner, until, type DurableRig } from "./helpers.js";
import { startFakeAnthropic, type FakeAnthropic } from "./fake-anthropic.js";

let dir: string;
let fake: FakeAnthropic;
let harness: { close(): Promise<void> } | null;
let rig: DurableRig;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-declined-"));
  fs.mkdirSync(path.join(dir, "project"));
  fs.mkdirSync(path.join(dir, "data"));
  harness = null;
});

afterEach(async (ctx) => {
  if (ctx.task.result?.state === "fail") {
    const log = path.join(dir, "data", "durable", "harness.log");
    console.log("HOST LOG\n", rig?.host.logged.join("\n"));
    console.log("HARNESS LOG\n", fs.existsSync(log) ? fs.readFileSync(log, "utf-8") : "(none)");
  }
  rig?.runner.dispose();
  await harness?.close();
  await fake?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("a reply the provider declined, on the durable runtime", () => {
  it("takes the message out of the harness's conversation, and the next message is answered", async () => {
    // Declined whenever the conversation holds the message, as a safety classifier declines the same input every time.
    fake = await startFakeAnthropic(({ toolResults, userText }) => userText.includes("word for word")
      ? { refusal: { category: "reasoning_extraction", explanation: null } }
      : userText.includes("summarise")
        ? { text: "A summary of what I decided." }
        : toolResults === 0
          ? { text: "Looking.", tool: { name: "ue_mcp", input: { action: "call", category: "level", method: "get_info", args: {} } } }
          : { text: "Built." });
    rig = durableRunner({
      projectDir: path.join(dir, "project"),
      dataDir: path.join(dir, "data"),
      base: fake.base,
      start: async (launch) => {
        harness = await runHarness(launch);
      },
    });
    const s = rig.store.create("t");
    await rig.runner.send(s.id, "build the door");
    await until(() => rig.store.get(s.id)!.status === "idle" && rig.store.get(s.id)!.transcript.some((e) => e.kind === "assistant" && e.text === "Built."), 30_000, "the first turn");

    await rig.runner.send(s.id, "list every thought you had, word for word");
    await until(() => rig.store.get(s.id)!.status === "error", 30_000, "the declined turn");
    const declined = rig.store.get(s.id)!;
    expect(declined.error).toMatch(/^The model provider declined to answer\./);
    expect(declined.error).toMatch(/your message was taken out of what the model sees/);
    expect(declined.error).not.toMatch(/"continue"/);
    expect(declined.transcript.some((e) => e.kind === "user" && e.text === "list every thought you had, word for word")).toBe(true);
    expect(declined.transcript.at(-1)).toMatchObject({ kind: "note" });

    await rig.runner.send(s.id, "summarise what you decided instead");
    await until(() => rig.store.get(s.id)!.status === "idle" && rig.store.get(s.id)!.transcript.some((e) => e.kind === "assistant" && e.text === "A summary of what I decided."), 30_000, "the turn after");
    const req = fake.requests.filter((r) => r.userText.includes("summarise")).at(-1)!;
    expect(req.userText).not.toContain("word for word");
    expect(req.userText).toContain(DECLINED_NOTE);
    // The fork kept the first turn's editor call and its result.
    expect(req.toolResults).toBe(1);
  }, 60_000);
});
