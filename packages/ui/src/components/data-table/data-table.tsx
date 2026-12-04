import { useTable, type RowData } from "@tanstack/react-table";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { dataTableFeatures, type DataTableColumn } from "./features";
import { EmptyState, ErrorState } from "../feedback";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Skeleton } from "../ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

export interface DataTableProps<T extends RowData> {
  /** Accessible name of the table, shown as its caption. */
  caption: string;
  columns: DataTableColumn<T>[];
  data: T[];
  /** Column ids whose cells are numbers: right-aligned (headers carry the unit). */
  numericColumns?: string[];
  getRowId?: (row: T, index: number) => string;
  /** Default 25. */
  pageSize?: number;
  /** Show the search box (filters every text/number column). Default true. */
  searchable?: boolean;
  searchLabel?: string;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  /** Extra controls next to the search box, e.g. an "Export CSV" button. */
  toolbar?: ReactNode;
  /**
   * Tints a row that needs attention (e.g. a fuel variance). Colour is never the only signal:
   * the row must also say why in one of its cells (icon + word).
   */
  rowTone?: (row: T) => "warning" | "danger" | undefined;
  className?: string;
}

/**
 * A data table with sorting, filtering and pagination over the rows it is given (client-side).
 * Loading, empty and error states are built in (MASTER §6).
 */
export function DataTable<T extends RowData>({
  caption,
  columns,
  data,
  numericColumns = [],
  getRowId,
  pageSize = 25,
  searchable = true,
  searchLabel = "Search this table",
  isLoading = false,
  error,
  onRetry,
  emptyTitle = "Nothing to show",
  emptyDescription,
  toolbar,
  rowTone,
  className,
}: DataTableProps<T>) {
  const searchId = useId();
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data,
    getRowId,
    globalFilterFn: "includesString",
    initialState: { pagination: { pageIndex: 0, pageSize } },
  });

  const numeric = new Set(numericColumns);
  const filtered = table.getFilteredRowModel().rows.length;
  const pageCount = Math.max(1, table.getPageCount());
  const { pageIndex } = table.state.pagination;
  const globalFilter = String(table.state.globalFilter ?? "");

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {(searchable || toolbar) && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          {searchable ? (
            <div className="flex min-w-56 flex-col gap-1">
              <label htmlFor={searchId} className="text-sm font-semibold">
                {searchLabel}
              </label>
              <div className="relative">
                <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id={searchId}
                  type="search"
                  value={globalFilter}
                  onChange={(event) => table.setGlobalFilter(event.target.value)}
                  className="pl-8"
                />
              </div>
            </div>
          ) : (
            <span />
          )}
          {toolbar ? <div className="flex flex-wrap items-center gap-2">{toolbar}</div> : null}
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-card shadow-card ring-1 ring-border">
          <Table>
            <TableCaption className="sr-only">{caption}</TableCaption>
            <TableHeader className="sticky top-0 z-10">
              {table.getHeaderGroups().map((group) => (
                <TableRow key={group.id}>
                  {group.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
                    const canSort = header.column.getCanSort();
                    const toggle = header.column.getToggleSortingHandler();
                    return (
                      <TableHead
                        key={header.id}
                        aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : canSort ? "none" : undefined}
                        className={cn("h-row", numeric.has(header.column.id) && "text-right")}
                      >
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={toggle}
                            className={cn(
                              "inline-flex min-h-control-xs items-center gap-1 font-semibold",
                              numeric.has(header.column.id) && "flex-row-reverse",
                            )}
                          >
                            <table.FlexRender header={header} />
                            {sorted === "asc" ? (
                              <ArrowUpIcon aria-hidden="true" className="size-4" />
                            ) : sorted === "desc" ? (
                              <ArrowDownIcon aria-hidden="true" className="size-4" />
                            ) : (
                              <ArrowUpDownIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                            )}
                          </button>
                        ) : (
                          <table.FlexRender header={header} />
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 3 }, (_, i) => (
                  <TableRow key={`skeleton-${i}`} aria-hidden="true">
                    {table.getAllLeafColumns().map((column) => (
                      <TableCell key={column.id} className="h-row">
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={table.getAllLeafColumns().length} className="p-0">
                    <EmptyState
                      className="border-0"
                      title={globalFilter ? "No rows match your search" : emptyTitle}
                      description={globalFilter ? "Try a different search, or clear it." : emptyDescription}
                    />
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-tone={rowTone?.(row.original)}
                    className={cn(
                      rowTone?.(row.original) === "warning" && "bg-warning-soft text-warning-soft-foreground hover:bg-warning-soft",
                      rowTone?.(row.original) === "danger" && "bg-danger-soft text-danger-soft-foreground hover:bg-danger-soft",
                    )}
                  >
                    {row.getAllCells().map((cell) => (
                      <TableCell key={cell.id} className={cn("h-row", numeric.has(cell.column.id) && "text-right")}>
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {!error && !isLoading && filtered > 0 ? (
        <nav aria-label={`${caption} pages`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-muted-foreground" aria-live="polite">
            {filtered} {filtered === 1 ? "row" : "rows"} · page {pageIndex + 1} of {pageCount}
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
              <ChevronLeftIcon aria-hidden="true" />
              Previous
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
              Next
              <ChevronRightIcon aria-hidden="true" />
            </Button>
          </div>
        </nav>
      ) : null}
    </div>
  );
}
