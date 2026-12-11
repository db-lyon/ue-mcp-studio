// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({ answerForm: vi.fn(async () => {}) }));
vi.mock("../api", () => ({ api: m }));
import { FormCard, FormCards } from "./Forms";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const form = {
  id: "f1", sessionId: "s1", call: "feedback(submit)", at: "", message: "File this report?",
  fields: { revisions: { type: "string" as const, title: "Changes" }, destination: { type: "string" as const, title: "Where", enum: ["ue-mcp", "plugin"] } },
  required: [],
};

describe("a form card", () => {
  it("sends what the user filled in", () => {
    render(<FormCard form={form} />);
    fireEvent.change(screen.getByLabelText(/Changes/), { target: { value: "shorter title" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(m.answerForm).toHaveBeenCalledWith("f1", { action: "accept", content: { revisions: "shorter title", destination: "ue-mcp" } });
  });

  it("declines", () => {
    render(<FormCard form={form} />);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(m.answerForm).toHaveBeenCalledWith("f1", { action: "decline" });
  });
});

describe("the agent's ask_user question", () => {
  const opts = (...labels: string[]) => labels.map((label) => ({ label }));
  const ask = (other: boolean) => ({
    id: "f3", sessionId: "s1", call: "ask_user", at: "", message: "Which door?", fields: {}, required: [],
    ask: { questions: [{ id: "answer", question: "Which door?", options: opts("Oak", "Steel", "Glass"), multi: false, other }], later: false },
  });
  const several = (later: boolean) => ({
    id: "f4", sessionId: "s1", call: "ask_user", at: "", message: "Level", fields: {}, required: [],
    ask: {
      title: "Level",
      later,
      questions: [
        { id: "lighting", question: "Which lighting?", options: [{ label: "Baked", description: "Lightmass, static", recommended: true }, { label: "Lumen" }], multi: false, other: false },
        { id: "extras", question: "Which effects?", options: opts("Fog", "Bloom", "Rain"), multi: true, other: false },
      ],
    },
  });

  it("answers with the option tapped, with no Send", () => {
    render(<FormCards forms={[ask(false)]} />);
    expect(screen.getByRole("group", { name: "A question from the agent" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.queryByLabelText("Your own answer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Steel" }));
    expect(m.answerForm).toHaveBeenCalledWith("f3", { action: "accept", content: { answer: "Steel" } });
  });

  it("sends an answer in the user's own words when the question allows one, and declines", () => {
    render(<FormCards forms={[ask(true)]} />);
    fireEvent.change(screen.getByLabelText("Your own answer"), { target: { value: " a curtain " } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(m.answerForm).toHaveBeenCalledWith("f3", { action: "accept", content: { "answer.other": "a curtain" } });
    cleanup();
    render(<FormCards forms={[ask(true)]} />);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(m.answerForm).toHaveBeenLastCalledWith("f3", { action: "decline" });
  });

  it("shows several questions with descriptions and the recommendation, takes several choices, and sends some answers now", () => {
    render(<FormCards forms={[several(false)]} />);
    expect(screen.getByText("Lightmass, static")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Baked, recommended" })).toBeTruthy();
    const send = () => screen.getByRole("button", { name: /^Send/ }) as HTMLButtonElement;
    expect(send().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Fog" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Rain" }));
    expect(send().textContent).toBe("Send 1 of 2");
    fireEvent.click(send());
    expect(m.answerForm).toHaveBeenCalledWith("f4", { action: "accept", content: { extras: ["Fog", "Rain"] } });
  });

  it("says when the agent goes on meanwhile, and offers Dismiss", () => {
    render(<FormCards forms={[several(true)]} />);
    expect(screen.getByText(/Answer when you can/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(m.answerForm).toHaveBeenCalledWith("f4", { action: "decline" });
  });
});

