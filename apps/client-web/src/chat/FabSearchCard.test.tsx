// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("../native", () => ({ openExternal: vi.fn() }));
import { openExternal } from "../native";
import { FabSearchCard } from "./FabSearchCard";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const URL_FULL = "https://www.fab.com/search?q=stylized+rocks&listing_types=3d-model&is_free=1";

describe("the Search on Fab card (#25)", () => {
  it("shows the query and filters, and opens fab.com's search page in the system browser", () => {
    render(<FabSearchCard search={{ url: URL_FULL, query: "stylized rocks", listingType: "3d-model", free: true }} />);
    const card = screen.getByRole("group", { name: "Search on Fab" });
    expect(within(card).getByText('"stylized rocks"')).toBeTruthy();
    expect(within(card).getByLabelText("Filters").textContent).toBe("3d modelFree only");
    fireEvent.click(within(card).getByRole("button", { name: "Open on fab.com" }));
    expect(openExternal).toHaveBeenCalledWith(URL_FULL);
  });

  it("offers nothing but that one button: no listing, price, picture, purchase or download", () => {
    render(<FabSearchCard search={{ url: "https://www.fab.com/search?q=door", query: "door", free: false }} />);
    const card = screen.getByRole("group", { name: "Search on Fab" });
    expect(within(card).queryByLabelText("Filters")).toBeNull();
    expect(card.querySelectorAll("img, a")).toHaveLength(0);
    expect(within(card).getAllByRole("button")).toHaveLength(1);
    expect(card.textContent).not.toMatch(/buy|download|add to library|\$/i);
  });
});
