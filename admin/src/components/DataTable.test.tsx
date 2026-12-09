import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DataTable, type Column } from "./DataTable";
import { Pagination } from "./Pagination";

interface Row {
  id: string;
  name: string;
  qty: number;
}

const columns: Column<Row>[] = [
  { key: "name", header: "Name", sortable: true, sticky: true },
  { key: "qty", header: "Quantity", align: "right", hideBelow: 768 },
];

const LONG_NAME = "A".repeat(120);
const rows: Row[] = [
  { id: "1", name: "Rice", qty: 5 },
  { id: "2", name: LONG_NAME, qty: 7 },
];

function renderTable(props: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) {
  const onSortChange = vi.fn();
  render(
    <DataTable
      caption="Things"
      regionLabel="Things table"
      columns={columns}
      rows={rows}
      getRowKey={(row) => row.id}
      sort="name"
      onSortChange={onSortChange}
      {...props}
    />,
  );
  return { onSortChange };
}

describe("DataTable", () => {
  it("has a caption, column headers with scope and a keyboard-reachable scroll region", () => {
    renderTable();
    expect(screen.getByRole("table", { name: "Things" })).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Things table" });
    expect(region).toHaveAttribute("tabindex", "0");
    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).toHaveAttribute("scope", "col");
    }
  });

  it("marks the sorted column with aria-sort and asks for the flipped sort on a click", async () => {
    const { onSortChange } = renderTable({ sort: "name" });
    const nameHeader = screen.getByRole("columnheader", { name: /Name/ });
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    // A column that cannot be sorted has no aria-sort.
    expect(screen.getByRole("columnheader", { name: "Quantity" })).not.toHaveAttribute("aria-sort");

    await userEvent.click(within(nameHeader).getByRole("button", { name: /Name/ }));
    expect(onSortChange).toHaveBeenCalledWith("-name");
  });

  it("shows descending and none states", async () => {
    const { onSortChange } = renderTable({ sort: "-name" });
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute("aria-sort", "descending");
    await userEvent.click(screen.getByRole("button", { name: /Name/ }));
    expect(onSortChange).toHaveBeenCalledWith("name");
  });

  it("has aria-sort none when another column is sorted", () => {
    renderTable({ sort: "qty" });
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute("aria-sort", "none");
  });

  it("shows five skeleton rows and aria-busy while the first load runs", () => {
    renderTable({ rows: [], loading: true });
    const table = screen.getByRole("table");
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table.querySelectorAll("tbody tr.skeleton-row")).toHaveLength(5);
  });

  it("keeps the rows and sets aria-busy while a new page loads", () => {
    renderTable({ fetching: true });
    const table = screen.getByRole("table");
    expect(table).toHaveAttribute("aria-busy", "true");
    expect(table).toHaveClass("is-fetching");
    expect(screen.getByText("Rice")).toBeInTheDocument();
    expect(table.querySelectorAll(".skeleton-row")).toHaveLength(0);
  });

  it("is not busy when idle", () => {
    renderTable();
    expect(screen.getByRole("table")).not.toHaveAttribute("aria-busy");
  });

  it("truncates a long cell to one line and keeps the full text in title", () => {
    renderTable();
    const cell = screen.getByText(LONG_NAME);
    expect(cell).toHaveAttribute("title", LONG_NAME);
    expect(cell).toHaveClass("cell-text");
  });

  it("marks sticky and hide-below columns for the stylesheet", () => {
    renderTable();
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveClass("col-sticky");
    expect(screen.getByRole("columnheader", { name: "Quantity" })).toHaveClass("hide-below-768", "cell-right");
  });
});

describe("Pagination", () => {
  const noun = { one: "thing", many: "things" };

  it("summarises the range and the page", () => {
    render(<Pagination page={2} pageSize={25} total={134} noun={noun} onPageChange={() => {}} />);
    expect(screen.getByText("Showing 26–50 of 134 things")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 6")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Pagination" })).toBeInTheDocument();
  });

  it("uses the singular for one row", () => {
    render(<Pagination page={1} pageSize={25} total={1} noun={noun} onPageChange={() => {}} />);
    expect(screen.getByText("Showing 1–1 of 1 thing")).toBeInTheDocument();
  });

  it("disables Previous page on the first page and Next page on the last", () => {
    const { rerender } = render(
      <Pagination page={1} pageSize={25} total={60} noun={noun} onPageChange={() => {}} />,
    );
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next page" })).toBeEnabled();
    rerender(<Pagination page={3} pageSize={25} total={60} noun={noun} onPageChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Previous page" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("asks for the next page and moves focus to the table caption", async () => {
    const onPageChange = vi.fn();
    render(
      <>
        <DataTable
          caption="Things"
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          sort="name"
          onSortChange={() => {}}
        />
        <Pagination page={1} pageSize={25} total={60} noun={noun} onPageChange={onPageChange} />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPageChange).toHaveBeenCalledWith(2);
    expect(document.querySelector("caption")).toHaveFocus();
  });

  it("shows nothing when there are no rows", () => {
    const { container } = render(
      <Pagination page={1} pageSize={25} total={0} noun={noun} onPageChange={() => {}} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
