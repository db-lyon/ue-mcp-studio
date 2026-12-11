import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { Linking } from "react-native";
import { FabSearchCard } from "../src/chat/FabSearchCard";
import { renderInProject } from "./helpers";

const URL_FULL = "https://www.fab.com/search?q=stylized+rocks&listing_types=3d-model&is_free=1";

describe("the Search on Fab card on the phone (#25)", () => {
  it("shows the query and filters and opens fab.com's search page in the browser", () => {
    const open = vi.spyOn(Linking, "openURL").mockResolvedValue(undefined as never);
    renderInProject(<FabSearchCard search={{ url: URL_FULL, query: "stylized rocks", listingType: "3d-model", free: true }} />);
    expect(screen.getByLabelText("Search on Fab")).toBeTruthy();
    expect(screen.getByText('"stylized rocks"')).toBeTruthy();
    expect(screen.getByText("3d model")).toBeTruthy();
    expect(screen.getByText("Free only")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open on fab.com" }));
    expect(open).toHaveBeenCalledWith(URL_FULL);
  });

  it("has no filters row when the search set none", () => {
    renderInProject(<FabSearchCard search={{ url: "https://www.fab.com/search?q=door", query: "door", free: false }} />);
    expect(screen.queryByLabelText("Filters")).toBeNull();
  });
});
