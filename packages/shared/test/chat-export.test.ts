import { describe, expect, it } from "vitest";
import { REDACTED, exportFileName, exportSession, redactSecrets, sessionMarkdown, type ExportableSession } from "../src/index.js";

// Built at run time so no scanner mistakes the fixtures for real keys.
const rep = (c: string, n: number) => c.repeat(n);
const TOKENS: Array<[string, string, string]> = [
  ["Anthropic", `sk-ant-api03-${rep("A", 40)}`, "sk-ant-"],
  ["OpenAI project", `sk-proj-${rep("b", 48)}`, "sk-"],
  ["OpenAI", `sk-${rep("c", 48)}`, "sk-"],
  ["GitHub classic", `ghp_${rep("d", 36)}`, "ghp_"],
  ["GitHub fine-grained", `github_pat_${rep("e", 82)}`, "gith"],
  ["Google API", `AIza${rep("f", 35)}`, "AIza"],
  ["Google OAuth", `ya29.${rep("g", 40)}`, "ya29."],
  ["AWS key id", `AKIA${rep("H", 16)}`, "AKIA"],
  ["Slack", `xoxb-${rep("1", 12)}-${rep("2", 12)}-${rep("i", 24)}`, "xoxb-"],
  ["Stripe", `sk_live_${rep("j", 24)}`, "sk_live_"],
  ["Hugging Face", `hf_${rep("k", 34)}`, "hf_"],
  ["JWT", `eyJ${rep("l", 20)}.eyJ${rep("m", 20)}.${rep("n", 30)}`, "eyJ"],
];

describe("redactSecrets (#22)", () => {
  it.each(TOKENS)("redacts a %s token and keeps only its prefix", (_name, token, prefix) => {
    const r = redactSecrets(`the key is ${token} here`);
    expect(r.text).toBe(`the key is ${prefix}${REDACTED} here`);
    expect(r.count).toBe(1);
    expect(r.text).not.toContain(token);
  });

  it("redacts bearer headers, credentials in URLs, private keys and secret assignments", () => {
    const pem = `-----BEGIN RSA PRIVATE KEY-----\n${rep("x", 64)}\n-----END RSA PRIVATE KEY-----`;
    const text = [
      `Authorization: Bearer ${rep("o", 32)}`,
      `git clone https://me:${rep("p", 20)}@github.com/a/b.git`,
      pem,
      `API_KEY=${rep("q", 24)}`,
      `{"password": "${rep("r", 12)}"}`,
    ].join("\n");
    const r = redactSecrets(text);
    expect(r.text).toBe([
      `Authorization: Bearer ${REDACTED}`,
      `git clone https://${REDACTED}@github.com/a/b.git`,
      REDACTED,
      `API_KEY=${REDACTED}`,
      `{"password": "${REDACTED}"}`,
    ].join("\n"));
    expect(r.count).toBe(5);
  });

  it("leaves ordinary text alone: paths, GUIDs, hashes, short words after token", () => {
    const text = "Edited /Game/Doors/BP_Door.BP_Door, node 8F2C1A0B-4D11-4E2A-9C3B-77A1D0E5F9C2, commit 7a0b49e9c485f3b5, token: abc, sk-short";
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });

  it("counts a secret once even when it also matches a wider shape", () => {
    const r = redactSecrets(`token = sk-ant-api03-${rep("A", 40)}`);
    expect(r.count).toBe(1);
    expect(r.text).toBe(`token = sk-ant-${REDACTED}`);
  });
});

const KEY = `sk-ant-api03-${rep("Z", 40)}`;
const session: ExportableSession = {
  id: "s-1234567890",
  title: "Ease the doors open!",
  createdAt: "2026-12-10T10:00:00Z",
  updatedAt: "2026-12-10T10:05:00Z",
  model: "claude-sonnet-5-5",
  tokens: { main: 1200, a1: 300 },
  transcript: [
    { kind: "user", text: `Use my key ${KEY} if you need it.`, at: "2026-12-10T10:00:00Z" },
    { kind: "tool", call: { id: "r1", name: "read_file", input: { path: "Source/Door.cpp" }, outcome: "done", startedAt: "2026-12-10T10:00:01Z", endedAt: "2026-12-10T10:00:01.250Z", result: "float Alpha = 1.f;" } },
    { kind: "tool", call: { id: "a1", name: "agent", input: { description: "Find door Blueprints", prompt: "list them" }, outcome: "done", startedAt: "2026-12-10T10:00:02Z", endedAt: "2026-12-10T10:00:09Z", result: "BP_Door uses it." } },
    { kind: "tool", call: { id: "g1", name: "grep", input: { pattern: "Door" }, outcome: "done", startedAt: "2026-12-10T10:00:03Z", result: "BP_Door" }, parent: "a1" },
    { kind: "tool", call: { id: "w1", name: "edit_file", input: { path: "Source/Door.cpp", old_string: "float Alpha = 1.f;", new_string: "float Alpha = Ease(T);" }, outcome: "done", startedAt: "2026-12-10T10:00:10Z", result: "Edited" } },
    { kind: "assistant", text: "Done: the door eases.", at: "2026-12-10T10:00:11Z" },
  ],
};

describe("exportSession (#22)", () => {
  it("writes Markdown with the model, the thread, timings, and each subagent's thread as a linked section", () => {
    const md = sessionMarkdown(session);
    expect(md).toContain("# Ease the doors open!");
    expect(md).toContain("- Model: claude-sonnet-5-5");
    expect(md).toContain("#### read_file Source/Door.cpp (done, 250 ms)");
    expect(md).toContain("Thread: [Subagent: Find door Blueprints](#subagent-a1)");
    expect(md).toContain('## <a id="subagent-a1"></a>Subagent: Find door Blueprints');
    // The subagent's own step sits in its section, after the main thread's last message.
    expect(md.indexOf("#### grep Door")).toBeGreaterThan(md.indexOf("Done: the door eases."));
  });

  it("redacts secrets in both formats and says how many", () => {
    for (const format of ["markdown", "json"] as const) {
      const e = exportSession(session, { format });
      expect(e.text).not.toContain(KEY);
      expect(e.text).toContain(`sk-ant-${REDACTED}`);
      expect(e.redactions).toBe(1);
    }
  });

  it("writes JSON with the session, the main thread and each subagent's transcript", () => {
    const e = exportSession(session, { format: "json" });
    expect(e.fileName).toBe("ease-the-doors-open.json");
    const j = JSON.parse(e.text);
    expect(j.session).toMatchObject({ id: "s-1234567890", model: "claude-sonnet-5-5", tokens: { main: 1200, a1: 300 }, fileContentsStripped: false });
    expect(j.transcript.map((t: { kind: string }) => t.kind)).toEqual(["user", "tool", "tool", "tool", "assistant"]);
    expect(j.subagents).toEqual([{ callId: "a1", task: "Find door Blueprints", transcript: [session.transcript[3]] }]);
  });

  it("strips file contents on request and keeps the paths", () => {
    const j = JSON.parse(exportSession(session, { format: "json", stripFiles: true }).text);
    const read = j.transcript.find((t: { call?: { id: string } }) => t.call?.id === "r1").call;
    const edit = j.transcript.find((t: { call?: { id: string } }) => t.call?.id === "w1").call;
    expect(read.result).toBe("[file contents stripped, 18 characters]");
    expect(edit.input).toEqual({ path: "Source/Door.cpp", old_string: "[file contents stripped, 18 characters]", new_string: "[file contents stripped, 22 characters]" });
    expect(j.session.fileContentsStripped).toBe(true);
    expect(exportSession(session, { format: "markdown", stripFiles: true }).text).not.toContain("float Alpha");
  });

  it("names the file after the title, or the session id when the title has no letters", () => {
    expect(exportFileName({ title: "???", id: "abcdef1234" }, "markdown")).toBe("session-abcdef12.md");
  });
});
