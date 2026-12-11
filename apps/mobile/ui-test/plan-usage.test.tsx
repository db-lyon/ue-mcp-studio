// @vitest-environment jsdom
/** The sign-in plans' usage (#676) on a phone: the lines in the context meter's details and the warning above the composer. */
import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { PlanUsageSection, PlanWarningBar } from "../src/screens/chat/composer/PlanUsage";
import { renderInProject } from "./helpers";

const NOW = Date.parse("2026-12-10T12:00:00Z");

describe("plan usage on a phone", () => {
  it("lists each signed-in plan's windows with when they were read", () => {
    renderInProject(<PlanUsageSection answer={{ now: NOW, plans: [{ signIn: "claude", at: NOW - 4 * 60_000, windows: [{ kind: "five_hour", used: 42, resetsAt: NOW + 80 * 60_000 }, { kind: "seven_day", used: 96, resetsAt: null }] }] }} />);
    expect(screen.getByText("Plan usage")).toBeTruthy();
    expect(screen.getByText("read 4 min ago")).toBeTruthy();
    expect(screen.getByText(/^5-hour limit: 42% used, resets .+ \(in 1 h 20 min\)$/)).toBeTruthy();
    expect(screen.getByText("Weekly limit: 96% used")).toBeTruthy();
  });

  it("says a key route has no plan limit", () => {
    renderInProject(<PlanUsageSection answer={{ now: NOW, plans: [] }} route="key:anthropic" />);
    expect(screen.getByText(/Not available for this route/)).toBeTruthy();
  });

  it("warns above the composer until dismissed", () => {
    function Host() {
      const [gone, setGone] = useState(false);
      return gone ? null : <PlanWarningBar warning={{ key: "k", level: "danger", text: "Your ChatGPT plan's weekly limit is 96% used." }} onDismiss={() => setGone(true)} />;
    }
    renderInProject(<Host />);
    expect(screen.getByText("Your ChatGPT plan's weekly limit is 96% used.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Dismiss"));
    expect(screen.queryByText(/96% used/)).toBeNull();
  });
});
