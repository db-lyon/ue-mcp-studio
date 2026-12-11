// @vitest-environment jsdom
/** The plan usage and API key spend lines in the context meter's details (#676), as the web draws them. */
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { PlanUsageSection } from "../src/screens/chat/composer/PlanUsage";
import { renderInProject } from "./helpers";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const today = (): string => {
  const d = new Date(NOW);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

describe("plan usage on a phone", () => {
  it("marks a ChatGPT reading unconfirmed until a reply carries its headers", () => {
    renderInProject(<PlanUsageSection answer={{ now: NOW, plans: [], unverified: [{ signIn: "chatgpt", lastReplyAt: NOW - 4 * 60_000 }] }} />);
    expect(screen.getByText(/^ChatGPT plan: unconfirmed\. The last reply \(4 min ago\) carried no plan headers/)).toBeTruthy();
    expect(screen.queryByText(/Plan usage shows here after a reply/)).toBeNull();
  });

  it("lists each API key's day with the reported cost apart from the estimate", () => {
    renderInProject(<PlanUsageSection answer={{ now: NOW, plans: [], keys: [
      { day: today(), key: "anthropic", name: "Anthropic key", input: 1200, cacheRead: 0, cacheWrite: 0, output: 300, requests: 3, reportedRequests: 0, estimatedUsd: 0.05 },
      { day: today(), key: "endpoint:r", name: "Router", input: 500, cacheRead: 0, cacheWrite: 0, output: 50, requests: 1, reportedRequests: 1, reportedUsd: 0.02 },
    ] }} route="key:anthropic" />);
    expect(screen.getByLabelText("API key spend")).toBeTruthy();
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.getByText(/^Anthropic key: 3 requests/).textContent).toContain("About $0.05 at list prices (estimate).");
    expect(screen.getByText(/^Router: 1 request,/).textContent).toContain("$0.02 reported.");
  });

  it("shows no key spend to an older daemon", () => {
    renderInProject(<PlanUsageSection answer={{ now: NOW, plans: [] }} route="key:anthropic" />);
    expect(screen.queryByLabelText("API key spend")).toBeNull();
  });
});
