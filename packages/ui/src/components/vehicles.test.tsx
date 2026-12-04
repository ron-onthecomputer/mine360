import { VEHICLE_STATES } from "@mine360/schemas";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  VEHICLE_ICON_GLYPHS,
  VEHICLE_KINDS,
  VEHICLE_STATE_STYLES,
  vehicleHeadingSvg,
  vehicleKind,
  vehicleMarkerSvg,
  vehicleStateBadgeSvg,
} from "./vehicle-sprites";
import { VehicleIcon, VehicleStateLabel } from "./vehicles";

describe("vehicle sprites", () => {
  it("maps API categories to sprite kinds", () => {
    expect(vehicleKind("excavator")).toBe("excavator");
    expect(vehicleKind("Dump truck")).toBe("tipper");
    expect(vehicleKind("light_vehicle")).toBe("light_vehicle");
    expect(vehicleKind("wheel-loader")).toBe("loader");
    expect(vehicleKind("generator")).toBe("light_vehicle");
  });

  it("draws every kind as an icon marker: state-coloured ring, machine icon and state glyph (D6)", () => {
    for (const kind of VEHICLE_KINDS) {
      const svg = vehicleMarkerSvg(kind, "working", 80);
      expect(svg).toContain('width="80"');
      expect(svg).toContain(`stroke="${VEHICLE_STATE_STYLES.working.colour}"`);
      for (const d of VEHICLE_ICON_GLYPHS[kind]) expect(svg).toContain(d);
      for (const d of VEHICLE_STATE_STYLES.working.glyph) expect(svg).toContain(d);
    }
    expect(new Set(VEHICLE_KINDS.map((k) => VEHICLE_ICON_GLYPHS[k].join())).size).toBe(VEHICLE_KINDS.length);
    expect(vehicleHeadingSvg()).toContain("<path");
  });

  it("gives every state its own colour and glyph", () => {
    const colours = new Set(VEHICLE_STATES.map((s) => VEHICLE_STATE_STYLES[s].colour));
    expect(colours.size).toBe(VEHICLE_STATES.length);
    for (const state of VEHICLE_STATES) expect(vehicleStateBadgeSvg(state)).toContain("<path");
  });

  it("renders an accessible icon only when titled, and state as icon + word", () => {
    render(
      <>
        <VehicleIcon kind="tipper" title="Tipper" />
        <VehicleIcon kind="loader" />
        <VehicleStateLabel state="stale" />
      </>,
    );
    expect(screen.getAllByRole("img", { name: "Tipper" })).toHaveLength(1);
    expect(screen.getByText("No signal")).toBeInTheDocument();
  });
});
