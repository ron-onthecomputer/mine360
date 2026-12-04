import { formatHarare } from "@mine360/domain";
import { useCallback } from "react";

/** UTF-8 byte-order mark, so Excel shows "m³" and "—" correctly. */
const BOM = String.fromCharCode(0xfeff);
const NEWLINE = String.fromCharCode(13, 10);

export interface CsvColumn<T> {
  /** Column header, with its unit: "Issued (L)". */
  header: string;
  value: (row: T) => string | number | boolean | null | undefined;
}

export interface CsvOptions<T> {
  /** Optional first line, e.g. "Fuel reconciliation". */
  title?: string;
  /** The selected period, ISO instants [from, to). Shown in Africa/Harare. */
  period: { from: string; to: string } | null;
  /** The record limit the server applied (Page.limit_applied), or null when nothing was capped. */
  limitApplied: number | null;
  columns: CsvColumn<T>[];
  rows: readonly T[];
}

function cell(value: string | number | boolean | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Builds a CSV whose first rows state the selected period and the record limit (INV-26), then a
 * blank line, the header row and the data.
 */
export function buildCsv<T>({ title, period, limitApplied, columns, rows }: CsvOptions<T>): string {
  const lines: (string | number | boolean | null | undefined)[][] = [];
  if (title) lines.push([title]);
  lines.push([
    "Period (Africa/Harare)",
    period ? `${formatHarare(period.from, "datetime")} to ${formatHarare(period.to, "datetime")} (end excluded)` : "All dates",
  ]);
  lines.push([
    "Record limit",
    limitApplied === null
      ? `No limit (${rows.length} records)`
      : `${limitApplied} (${rows.length} records exported; more may exist beyond the limit)`,
  ]);
  lines.push([]);
  lines.push(columns.map((c) => c.header));
  for (const row of rows) lines.push(columns.map((c) => c.value(row)));
  return lines.map((line) => line.map(cell).join(",")).join(NEWLINE) + NEWLINE;
}

/** Returns a function that downloads a CSV built with buildCsv(). */
export function useCsvExport() {
  return useCallback(<T,>(filename: string, options: CsvOptions<T>) => {
    const blob = new Blob([BOM, buildCsv(options)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }, []);
}
