// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SessionPlan, ToolCallRecord } from "@ue-mcp-studio/shared";

vi.mock("../api", () => ({
  api: { approvePlan: vi.fn(async () => ({})) },
}));
import { api } from "../api";
import { PlanCard, PlanContext, planAgents, type PlanView } from "./Plan";
import { SessionIdContext } from "./attachments";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const STEPS = ["Survey the doors", "Add easing to the hinge", "Check it in PIE"];
const call: ToolCallRecord = { id: "p1", name: "propose_plan", input: { steps: STEPS }, outcome: "done", startedAt: "2026-12-10T00:00:00Z" };
const plan = (over: Partial<SessionPlan> = {}): SessionPlan => ({ steps: STEPS.map((text) => ({ text, state: "todo" })), status: "proposed", callId: "p1", at: "2026-12-10T00:00:01Z", ...over });
const show = (view: PlanView, c = call) =>
  render(<SessionIdContext.Provider value="s1"><PlanContext.Provider value={view}><PlanCard call={c} /></PlanContext.Provider></SessionIdContext.Provider>);

describe("the plan checklist (#21)", () => {
  it("lets the user edit, remove and add steps, then approves the plan as edited", async () => {
    show({ plan: plan(), agents: [] });
    expect(screen.getByRole("button", { name: "Approve plan" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Step 3"), { target: { value: "Check it in PIE and fix what looks wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove step 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a step" }));
    fireEvent.change(screen.getByLabelText("Step 3"), { target: { value: "Save the level" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Approve edited plan" })));
    expect(api.approvePlan).toHaveBeenCalledWith("s1", ["Add easing to the hinge", "Check it in PIE and fix what looks wrong", "Save the level"]);
  });

  it("drops empty steps and will not approve a plan with none", async () => {
    show({ plan: plan({ steps: [{ text: "Only step", state: "todo" }] }), agents: [] });
    fireEvent.change(screen.getByLabelText("Step 1"), { target: { value: "   " } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Approve edited plan" })));
    expect(api.approvePlan).not.toHaveBeenCalled();
    expect(screen.getByText(/needs at least one step/)).toBeTruthy();
  });

  it("ticks off live once approved, and links each subagent to the step that started it", () => {
    const onOpen = vi.fn();
    const approved = plan({ status: "approved", steps: [{ text: STEPS[0], state: "done" }, { text: STEPS[1], state: "doing" }, { text: STEPS[2], state: "todo" }] });
    const { rerender } = show({ plan: approved, agents: [{ id: "a1", step: 0, label: "Survey doors", outcome: "done" }], onOpen });
    expect(screen.getByRole("status").textContent).toBe("1 of 3 finished");
    expect(screen.getByRole("img", { name: "In progress" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Subagent: Survey doors/ }));
    expect(onOpen).toHaveBeenCalledWith("a1");
    const done = { ...approved, steps: approved.steps.map((s) => ({ ...s, state: "done" as const })) };
    rerender(<SessionIdContext.Provider value="s1"><PlanContext.Provider value={{ plan: done, agents: [] }}><PlanCard call={call} /></PlanContext.Provider></SessionIdContext.Provider>);
    expect(screen.getByRole("status").textContent).toBe("Every step finished");
    expect(screen.getAllByRole("img", { name: "Done" })).toHaveLength(3);
  });

  it("shows a proposal the agent replaced as an earlier plan, without buttons", () => {
    show({ plan: plan({ callId: "p2" }), agents: [] });
    expect(screen.getByText("An earlier plan")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("finds the subagents each step started in the transcript", () => {
    const transcript = [
      { kind: "tool", call: { id: "a1", name: "agent", input: { description: "Survey doors" }, outcome: "done", planStep: 0, startedAt: "" } },
      { kind: "tool", call: { id: "x", name: "ue_mcp", input: {}, outcome: "done", planStep: 0, startedAt: "" } },
      { kind: "tool", parent: "a1", call: { id: "a2", name: "agent", input: {}, outcome: "done", planStep: 0, startedAt: "" } },
    ];
    expect(planAgents(transcript)).toEqual([{ id: "a1", step: 0, label: "Survey doors", outcome: "done" }]);
  });
});
