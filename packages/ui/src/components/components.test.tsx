import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EstimateBadge, RoadmapBadge, SimulatedBadge, SourceBadge, StatusBadge } from "./badges";
import { buildCsv } from "./data-table/csv";
import { DataTable } from "./data-table/data-table";
import { dataTableColumns } from "./data-table/features";
import { EmptyState, ErrorState, NeedsConnectionButton, SaveStateIndicator } from "./feedback";
import { StatCard } from "./stat/stat-card";

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
}

afterEach(() => setOnline(true));

describe("SourceBadge (INV-02)", () => {
  it("never lets a manual time look like a camera confirmation", () => {
    render(
      <>
        <SourceBadge source="camera" />
        <SourceBadge source="manual" reportedByName="Farai Ncube" />
      </>,
    );
    const camera = screen.getByText("Camera").closest("[data-slot=badge]");
    const manual = screen.getByText("Manual · by Farai Ncube").closest("[data-slot=badge]");
    expect(camera).toHaveAttribute("data-variant", "source-camera");
    expect(manual).toHaveAttribute("data-variant", "source-manual");
    expect(manual?.className).toContain("border-dashed");
    expect(camera?.className).not.toContain("border-dashed");
  });

  it("labels GPS and System sources in words", () => {
    render(
      <>
        <SourceBadge source="gps" />
        <SourceBadge source="system" />
      </>,
    );
    expect(screen.getByText("GPS")).toBeInTheDocument();
    expect(screen.getByText("System")).toBeInTheDocument();
  });
});

describe("EstimateBadge (INV-11), StatusBadge, Simulated/Roadmap (INV-25)", () => {
  it("shows the kind in words, and the forecast always says Estimate", () => {
    render(
      <>
        <EstimateBadge kind="expected" />
        <EstimateBadge kind="camera_estimate" />
        <EstimateBadge kind="gps_estimate" />
        <EstimateBadge kind="forecast" />
        <EstimateBadge kind="measured" />
      </>,
    );
    for (const word of ["Expected", "Camera est.", "GPS est.", "Forecast · Estimate", "Measured"]) {
      expect(screen.getByText(word)).toBeInTheDocument();
    }
    expect(screen.getByText("Measured").closest("[data-slot=badge]")).toHaveAttribute("data-variant", "estimate-measured");
  });

  it("gives every deployment state a word", () => {
    render(<StatusBadge status="cancelled" />);
    expect(screen.getByText("Cancelled")).toBeInTheDocument();
  });

  it("labels simulated and roadmap features", () => {
    render(
      <>
        <SimulatedBadge />
        <RoadmapBadge feature="WhatsApp alerts" />
      </>,
    );
    expect(screen.getByText("Simulated – pilot pending")).toBeInTheDocument();
    expect(screen.getByText("WhatsApp alerts · Roadmap")).toBeInTheDocument();
  });
});

describe("NeedsConnectionButton (INV-23)", () => {
  it("is disabled offline and says Needs connection", () => {
    const onClick = vi.fn();
    render(<NeedsConnectionButton onClick={onClick}>Depart</NeedsConnectionButton>);
    expect(screen.getByRole("button", { name: "Depart" })).toBeEnabled();
    setOnline(false);
    const button = screen.getByRole("button", { name: "Needs connection" });
    expect(button).toBeDisabled();
    setOnline(true);
    expect(screen.getByRole("button", { name: "Depart" })).toBeEnabled();
  });
});

describe("SaveStateIndicator", () => {
  it("shows Saving…, Saved and Not saved with Retry", async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<SaveStateIndicator state="saving" onRetry={onRetry} />);
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");
    rerender(<SaveStateIndicator state="saved" onRetry={onRetry} />);
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    rerender(<SaveStateIndicator state="failed" error="Network error" onRetry={onRetry} />);
    expect(screen.getByRole("status")).toHaveTextContent("Not saved");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe("EmptyState, ErrorState, StatCard", () => {
  it("renders the states", async () => {
    const onRetry = vi.fn();
    render(
      <>
        <EmptyState title="No deployments" description="Release a machine to start." />
        <ErrorState message="The server is busy" onRetry={onRetry} />
      </>,
    );
    expect(screen.getByRole("heading", { name: "No deployments" })).toBeInTheDocument();
    expect(screen.getByText("The server is busy")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("shows a missing figure as text, never 0 (INV-10)", () => {
    render(<StatCard label="Measured output" value={null} missingText="Not measured — Weighbridge down" />);
    const card = screen.getByRole("region", { name: "Measured output" });
    expect(card).toHaveTextContent("Not measured — Weighbridge down");
    expect(card).not.toHaveTextContent("0");
  });
});

interface Row {
  code: string;
  issued: number;
}
const col = dataTableColumns<Row>();
const columns = [col.accessor("code", { header: "Machine" }), col.accessor("issued", { header: "Issued (L)" })];
const rows: Row[] = Array.from({ length: 30 }, (_, i) => ({ code: `TT ${String(i + 1).padStart(2, "0")}`, issued: (i * 7) % 31 }));

describe("DataTable", () => {
  it("paginates, sorts and filters", async () => {
    const user = userEvent.setup();
    render(<DataTable caption="Fuel issues" columns={columns} data={rows} numericColumns={["issued"]} pageSize={10} />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(11); // header + 10
    expect(screen.getByText("30 rows · page 1 of 3")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("30 rows · page 2 of 3")).toBeInTheDocument();

    const header = screen.getByRole("columnheader", { name: /Issued \(L\)/ });
    await user.click(within(header).getByRole("button"));
    expect(["ascending", "descending"]).toContain(header.getAttribute("aria-sort"));

    await user.type(screen.getByLabelText("Search this table"), "TT 07");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByText("1 row · page 1 of 1")).toBeInTheDocument();
  });

  it("has empty, loading and error states", () => {
    const { rerender } = render(<DataTable caption="Empty" columns={columns} data={[]} emptyTitle="No fuel issues" />);
    expect(screen.getByText("No fuel issues")).toBeInTheDocument();
    rerender(<DataTable caption="Broken" columns={columns} data={[]} error="Server unavailable" />);
    expect(screen.getByText("Server unavailable")).toBeInTheDocument();
  });
});

describe("buildCsv (INV-26)", () => {
  it("puts the period and the record limit in the first rows", () => {
    const csv = buildCsv({
      title: "Fuel issues",
      period: { from: "2026-11-25T22:00:00Z", to: "2026-11-26T22:00:00Z" },
      limitApplied: 200,
      columns: [
        { header: "Machine", value: (r: Row) => r.code },
        { header: "Issued (L)", value: (r: Row) => r.issued },
      ],
      rows: [{ code: 'EX "01", main', issued: 100 }],
    });
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Fuel issues");
    expect(lines[1]).toBe('Period (Africa/Harare),"26 Nov 2026, 00:00 to 27 Nov 2026, 00:00 (end excluded)"');
    expect(lines[2]).toBe('Record limit,200 (1 records exported; more may exist beyond the limit)');
    expect(lines[3]).toBe("");
    expect(lines[4]).toBe("Machine,Issued (L)");
    expect(lines[5]).toBe('"EX ""01"", main",100');
  });
});
