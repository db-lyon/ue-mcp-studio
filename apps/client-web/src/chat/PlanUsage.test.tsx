// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import type { PlanUsageAnswer, PlanWarning } from "@ue-mcp-studio/client-core";
import { PlanUsageSection, PlanWarningBar, usePlanUsage } from "./PlanUsage";

afterEach(cleanup);

const NOW = Date.parse("2026-12-10T12:00:00Z");

function Reader({ busy, read }: { busy: boolean; read: () => Promise<PlanUsageAnswer> }) {
  const a = usePlanUsage(busy, read);
  return <span data-testid="plans">{a ? a.plans.map((p) => p.signIn).join(",") : "loading"}</span>;
}

describe("plan usage (#676)", () => {
  it("lists each signed-in plan's windows with when they were read", () => {
    render(<PlanUsageSection answer={{ now: NOW, plans: [
      { signIn: "claude", at: NOW - 4 * 60_000, windows: [{ kind: "five_hour", used: 42, resetsAt: NOW + 80 * 60_000 }, { kind: "seven_day", used: 96, resetsAt: null }] },
      { signIn: "chatgpt", at: NOW, windows: [{ kind: "primary", used: 10, resetsAt: null, minutes: 300 }] },
    ] }} />);
    const section = screen.getByRole("region", { name: "Plan usage" });
    expect(section.textContent).toContain("Claude plan read 4 min ago");
    expect(section.textContent).toContain("ChatGPT plan read just now");
    const items = screen.getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([expect.stringMatching(/^5-hour limit: 42% used, resets .+ \(in 1 h 20 min\)$/), "Weekly limit: 96% used", "5-hour limit: 10% used"]);
    expect(items[1].className).toContain("level-danger");
  });

  it("says a key route has no plan limit, and shows nothing before the first read", () => {
    const { rerender, container } = render(<PlanUsageSection answer={null} />);
    expect(container.textContent).toBe("");
    rerender(<PlanUsageSection answer={{ now: NOW, plans: [] }} route="key:openai" />);
    expect(screen.getByText(/Not available for this route/)).toBeTruthy();
  });

  it("marks a ChatGPT reading unconfirmed until a reply carries its headers, instead of the promise line", () => {
    render(<PlanUsageSection answer={{ now: NOW, plans: [], unverified: [{ signIn: "chatgpt", lastReplyAt: null }] }} />);
    const section = screen.getByRole("region", { name: "Plan usage" });
    expect(section.textContent).toContain("ChatGPT plan: unconfirmed.");
    expect(section.textContent).not.toContain("Plan usage shows here after a reply");
  });

  it("lists each API key's days with the reported cost apart from the estimate", () => {
    const today = new Date(NOW);
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    render(<PlanUsageSection answer={{ now: NOW, plans: [], keys: [
      { day, key: "anthropic", name: "Anthropic key", input: 1200, cacheRead: 0, cacheWrite: 0, output: 300, requests: 3, reportedRequests: 0, estimatedUsd: 0.05 },
      { day, key: "endpoint:r", name: "Router", input: 500, cacheRead: 0, cacheWrite: 0, output: 50, requests: 1, reportedRequests: 1, reportedUsd: 0.02 },
    ] }} route="key:anthropic" />);
    const keys = screen.getByRole("region", { name: "API key spend" });
    expect(keys.textContent).toContain("Today");
    expect(screen.getByText(/^Anthropic key: 3 requests/).textContent).toContain("About $0.05 at list prices (estimate).");
    expect(screen.getByText(/^Router: 1 request,/).textContent).toContain("$0.02 reported.");
    expect(keys.textContent).toContain("an estimate is at list prices");
  });

  it("shows no key spend section to an older daemon or on a sign-in with nothing spent on a key", () => {
    const { rerender } = render(<PlanUsageSection answer={{ now: NOW, plans: [] }} route="key:anthropic" />);
    expect(screen.queryByRole("region", { name: "API key spend" })).toBeNull();
    rerender(<PlanUsageSection answer={{ now: NOW, plans: [], keys: [] }} route="claude" />);
    expect(screen.queryByRole("region", { name: "API key spend" })).toBeNull();
    rerender(<PlanUsageSection answer={{ now: NOW, plans: [], keys: [] }} route="key:anthropic" />);
    expect(screen.getByRole("region", { name: "API key spend" }).textContent).toContain("counted here per day");
  });

  it("reads when the chat opens and again as each turn ends, not while it runs", async () => {
    const read = vi.fn(async () => ({ now: NOW, plans: [{ signIn: "claude" as const, at: NOW, windows: [] }] }));
    const { rerender } = render(<Reader busy={true} read={read} />);
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByTestId("plans").textContent).toBe("loading");
    rerender(<Reader busy={false} read={read} />);
    expect(await screen.findByText("claude")).toBeTruthy();
    rerender(<Reader busy={true} read={read} />);
    rerender(<Reader busy={false} read={read} />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it("warns above the composer until dismissed", () => {
    const warning: PlanWarning = { key: "claude:five_hour:warn", level: "warn", text: "Your Claude plan's 5-hour limit is 82% used." };
    function Host() {
      const [gone, setGone] = useState(false);
      return gone ? null : <PlanWarningBar warning={warning} onDismiss={() => setGone(true)} />;
    }
    render(<Host />);
    expect(screen.getByRole("status").textContent).toContain("82% used");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
