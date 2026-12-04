import type { EstimateValue } from "@mine360/schemas";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { AreaChip, StatusChip } from "./chips";
import { FigureRow } from "./figure-row";
import { MeterBar } from "./meter-bar";
import { SectionCard } from "./section-card";
import { StageList } from "./stage-list";
import { StatCard } from "./stat-card";
import { PickaxeIcon } from "lucide-react";

const value = (kind: EstimateValue["kind"], v: number | null, assumptions: string[] = []): EstimateValue => ({
  kind,
  value: v,
  unit: "t",
  assumptions,
  available: v !== null,
});

describe("StatCard (MASTER.md v2 §4.5)", () => {
  it("shows a comparison only when the server returned both values (no invented trends)", () => {
    const { rerender } = render(<StatCard label="Measured" value="520 t" comparison={{ label: "of expected", value: "520 t", reference: "576 t" }} />);
    expect(screen.getByText("of expected")).toBeInTheDocument();

    rerender(<StatCard label="Measured" value="520 t" comparison={{ label: "of expected", value: "520 t", reference: null }} />);
    expect(screen.queryByText("of expected")).not.toBeInTheDocument();
  });

  it("shows the reason for a missing figure, never 0 (INV-10)", () => {
    render(<StatCard label="Measured" value={null} missingText="Not measured — weighbridge down" />);
    expect(screen.getByText("Not measured — weighbridge down")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("keeps a figure and its unit together as one text", () => {
    render(<StatCard label="Delivered" value="520 t" />);
    expect(screen.getByText("520 t")).toBeInTheDocument();
  });
});

describe("FigureRow (INV-11)", () => {
  it("keeps expected, camera estimate and measured as separate tiles, each with its own badge", () => {
    render(
      <FigureRow
        label="Output"
        items={[
          { label: "Expected", value: value("expected", 576) },
          { label: "Camera estimate", value: value("camera_estimate", 552) },
          { label: "Measured", value: value("measured", null, ["Weighbridge down"]) },
        ]}
      />,
    );
    const group = screen.getByRole("group", { name: "Output" });
    const tiles = within(group).getAllByRole("region");
    expect(tiles).toHaveLength(3);
    expect(group.querySelectorAll("[data-kind]")).toHaveLength(3);
    expect(within(tiles[2] as HTMLElement).getByText("Not measured — Weighbridge down")).toBeInTheDocument();
  });
});

describe("MeterBar", () => {
  it("reads its value and maximum with units", () => {
    render(<MeterBar label="Fuel remaining" value={139} max={300} unit="L" markers={[{ value: 48, label: "Low-fuel threshold 48 L" }]} />);
    const bar = screen.getByRole("progressbar", { name: "Fuel remaining" });
    expect(bar).toHaveAttribute("aria-valuetext", "139 L of 300 L");
    expect(screen.getByText("Low-fuel threshold 48 L")).toBeInTheDocument();
  });

  it("shows the missing reason instead of an empty bar", () => {
    render(<MeterBar label="Fuel remaining" value={null} max={300} unit="L" missingText="No fuel check yet" />);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText("No fuel check yet")).toBeInTheDocument();
  });
});

describe("StageList (INV-16, INV-17)", () => {
  it("keeps every stage on its own row, in order, with its status in words", () => {
    render(
      <StageList
        label="Production"
        stages={[
          { key: "delivered", label: "Delivered", quantity: "520 t" },
          { key: "processed", label: "Processed", quantity: "500 t", status: "current" },
          { key: "gold", label: "Gold recovered", status: "pending" },
        ]}
      />,
    );
    const items = within(screen.getByRole("list", { name: "Production" })).getAllByRole("listitem");
    expect(items.map((li) => li.dataset.status)).toEqual(["done", "current", "pending"]);
    expect(items[0]).toHaveTextContent("Delivered");
    expect(items[0]).toHaveTextContent("520 t");
    expect(items[2]).toHaveTextContent("Not yet");
  });
});

describe("SectionCard (SCP-02) and chips", () => {
  it("makes the whole card a link to its evidence", () => {
    render(
      <MemoryRouter>
        <SectionCard title="Fuel" to="/fuel">
          <p>Body</p>
        </SectionCard>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Fuel" })).toHaveAttribute("href", "/fuel");
    expect(screen.getByRole("heading", { level: 2, name: "Fuel" })).toBeInTheDocument();
  });

  it("status chips and area chips carry a word, not colour alone", () => {
    render(
      <>
        <StatusChip icon={PickaxeIcon} label="In process" variant="success" />
        <AreaChip name="North pit" />
      </>,
    );
    expect(screen.getByText("In process")).toBeInTheDocument();
    expect(screen.getByText("North pit").closest("[data-slot=area-chip]")).toHaveAttribute("data-variant", "sage");
  });
});
