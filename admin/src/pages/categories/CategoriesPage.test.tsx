import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminSession,
  jsonResponse,
  mockApi,
  renderRoutes,
  resetSupabase,
  type MockRequest,
} from "../../test/utils";
import type { CategoryOut } from "./api";

vi.mock("../../lib/supabase", async () => (await import("../../test/supabaseFake")).mockSupabase());

function category(overrides: Partial<CategoryOut> & Pick<CategoryOut, "id" | "name">): CategoryOut {
  return {
    parent_id: null,
    slug: overrides.name.toLowerCase().replace(/\s+/g, "-"),
    icon: null,
    sort_order: 1,
    is_active: true,
    has_children: false,
    updated_at: "2026-12-09T10:00:00Z",
    ...overrides,
  };
}

const GRAINS = category({ id: "g", name: "Grains", icon: "🌾", sort_order: 1, has_children: true });
const HOUSEHOLD = category({ id: "h", name: "Household", sort_order: 5, has_children: true });
const FLOUR = category({ id: "f", name: "Flour", parent_id: "g", sort_order: 2 });
const RICE = category({ id: "r", name: "Rice", parent_id: "g", sort_order: 1, is_active: false });
const CLEANING = category({ id: "c", name: "Cleaning", parent_id: "h", sort_order: 3 });
const SNACKS = category({ id: "s", name: "Snacks", sort_order: 2 });

// Deliberately out of order: the screen sorts them.
const TREE = [HOUSEHOLD, FLOUR, SNACKS, CLEANING, GRAINS, RICE];

beforeEach(() => {
  resetSupabase(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Server {
  reads: number;
  writes: MockRequest[];
}

function serve(
  list: CategoryOut[] | (() => Response | CategoryOut[]) = TREE,
  write: (request: MockRequest) => Response | unknown = (request) => ({
    ...category({ id: "new", name: "Saved" }),
    ...(request.body as object),
  }),
): Server {
  const server: Server = { reads: 0, writes: [] };
  const onWrite = (request: MockRequest) => {
    server.writes.push(request);
    return write(request);
  };
  mockApi({
    "GET /admin/session": adminSession,
    "GET /admin/categories": () => {
      server.reads += 1;
      return typeof list === "function" ? list() : list;
    },
    "POST /admin/categories": onWrite,
    "PATCH /admin/categories/h": onWrite,
    "PATCH /admin/categories/g": onWrite,
    "PATCH /admin/categories/c": onWrite,
  });
  return server;
}

async function open() {
  renderRoutes("/categories");
  await screen.findByRole("heading", { level: 1, name: "Categories" });
}

async function openLoaded() {
  await open();
  await screen.findByRole("list", { name: "Category tree" });
}

const names = () => Array.from(document.querySelectorAll(".category-name")).map((element) => element.textContent);

const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }));

describe("Categories: the tree", () => {
  it("lists top-level categories in sort order, each followed by its indented sub-categories", async () => {
    serve();
    await openLoaded();

    expect(names()).toEqual(["Grains", "Rice", "Flour", "Snacks", "Household", "Cleaning"]);
    const grains = screen.getByRole("list", { name: "Sub-categories of Grains" });
    expect(within(grains).getByText("Rice")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Sub-categories of Household" })).toBeInTheDocument();
    expect(screen.getByText("Sort 5")).toBeInTheDocument();
  });

  it("marks hidden categories with a Hidden badge", async () => {
    serve();
    await openLoaded();
    const riceRow = screen.getByText("Rice").closest(".category-row") as HTMLElement;
    expect(within(riceRow).getByText("Hidden")).toBeInTheDocument();
    const flourRow = screen.getByText("Flour").closest(".category-row") as HTMLElement;
    expect(within(flourRow).queryByText("Hidden")).not.toBeInTheDocument();
  });

  it("offers Add sub-category on top-level rows only, and Edit category with the name on every row", async () => {
    serve();
    await openLoaded();
    expect(screen.getAllByRole("button", { name: /^Add sub-category to / })).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Add sub-category to Rice" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Edit category / })).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Edit category Rice" })).toBeInTheDocument();
  });

  it("never shows the slug", async () => {
    serve();
    await openLoaded();
    expect(screen.queryByText("grains")).not.toBeInTheDocument();
  });

  it("shows 6 skeleton rows inside the card while loading", async () => {
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/categories": () => new Promise<never>(() => {}),
    });
    await open();
    const card = document.querySelector(".category-card") as HTMLElement;
    expect(card).toHaveAttribute("aria-busy", "true");
    expect(card.querySelectorAll(".skeleton")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Add category" })).toBeDisabled();
  });

  it("says No categories yet with an Add category button when there are none", async () => {
    serve([]);
    await open();
    expect(await screen.findByRole("heading", { name: "No categories yet" })).toBeInTheDocument();
    expect(screen.getByText("Create a category first, then add products inside it.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add category" })).toHaveLength(2);
  });

  it("shows the load error with Try loading again, and loads the tree after a retry", async () => {
    let fail = true;
    serve(() => (fail ? jsonResponse(500, { detail: "boom" }) : TREE));
    await open();
    expect(await screen.findByText("We could not load categories.")).toBeInTheDocument();
    expect(screen.getByText("Check your internet connection and try again.")).toBeInTheDocument();

    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try loading again" }));
    expect(await screen.findByRole("list", { name: "Category tree" })).toBeInTheDocument();
  });
});

describe("Categories: adding", () => {
  it("adds a category with the next sort number, saves it, toasts, and reloads the tree", async () => {
    const server = serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));

    const form = await dialog("Add category");
    expect(form.getByLabelText(/^Name/)).toHaveFocus();
    expect(form.getByLabelText("Sort order")).toHaveValue("6"); // Household has the highest top-level number, 5
    expect(form.getByRole("switch", { name: "Show to retailers" })).toBeChecked();
    expect(form.getByLabelText("Parent category")).toHaveValue("");
    expect(form.getByText("Lower numbers show first. Equal numbers are sorted by name.")).toBeInTheDocument();
    expect(form.getByText("Shown when a product has no photo.")).toBeInTheDocument();

    await user.type(form.getByLabelText(/^Name/), "  Beverages ");
    await user.type(form.getByLabelText("Icon"), "🥤");
    await user.click(form.getByRole("button", { name: "Save category" }));

    await waitFor(() => expect(server.writes).toHaveLength(1));
    const [request] = server.writes;
    expect(request.method).toBe("POST");
    expect(request.body).toEqual({ name: "Beverages", parent_id: null, icon: "🥤", sort_order: 6, is_active: true });
    expect(await screen.findByText("Category saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(server.reads).toBeGreaterThanOrEqual(2));
  });

  it("starts a sub-category under its parent with the next sibling number", async () => {
    const server = serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add sub-category to Grains" }));

    const form = await dialog("Add sub-category");
    expect(form.getByLabelText("Parent category")).toHaveValue("g");
    expect(form.getByLabelText("Sort order")).toHaveValue("3"); // Flour has 2
    await user.type(form.getByLabelText(/^Name/), "Pulses");
    await user.click(form.getByRole("button", { name: "Save category" }));

    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0].body).toMatchObject({ name: "Pulses", parent_id: "g", sort_order: 3 });
    expect(server.writes[0].body).not.toHaveProperty("icon");
  });

  it("follows the chosen parent for the sort number until the admin types their own", async () => {
    serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const form = await dialog("Add category");

    await user.selectOptions(form.getByLabelText("Parent category"), "Household");
    expect(form.getByLabelText("Sort order")).toHaveValue("4"); // Cleaning has 3
    await user.clear(form.getByLabelText("Sort order"));
    await user.type(form.getByLabelText("Sort order"), "9");
    await user.selectOptions(form.getByLabelText("Parent category"), "Grains");
    expect(form.getByLabelText("Sort order")).toHaveValue("9");
  });

  it("offers None and the top-level categories as parents", async () => {
    serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const form = await dialog("Add category");
    const options = within(form.getByLabelText("Parent category")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "None (top-level category)",
      "Grains",
      "Snacks",
      "Household",
    ]);
  });

  it("asks for a name and a valid sort number before saving", async () => {
    const server = serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const form = await dialog("Add category");

    await user.clear(form.getByLabelText("Sort order"));
    await user.type(form.getByLabelText("Sort order"), "-2");
    await user.click(form.getByRole("button", { name: "Save category" }));

    expect(form.getByText("Enter name.")).toBeInTheDocument();
    expect(form.getByText("Enter a whole number of 0 or more.")).toBeInTheDocument();
    expect(form.getByLabelText(/^Name/)).toHaveFocus();
    expect(server.writes).toHaveLength(0);
  });

  it("closes with Back to categories and changes nothing", async () => {
    const server = serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const form = await dialog("Add category");
    await user.click(form.getByRole("button", { name: "Back to categories" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(server.writes).toHaveLength(0);
  });

  it("says a very similar name is taken, on the Name field, and keeps the dialog open", async () => {
    serve(TREE, () => jsonResponse(409, { detail: "taken", code: "slug_taken" }));
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const form = await dialog("Add category");
    await user.type(form.getByLabelText(/^Name/), "Grain");
    await user.click(form.getByRole("button", { name: "Save category" }));

    expect(
      await form.findByText("Another category has a very similar name. Use a different name."),
    ).toBeInTheDocument();
    expect(form.getByLabelText(/^Name/)).toHaveValue("Grain");
    expect(form.getByLabelText(/^Name/)).toHaveFocus();
  });

  it("says a sub-category cannot have its own sub-categories", async () => {
    serve(TREE, () => jsonResponse(422, { detail: "depth", code: "category_depth" }));
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add sub-category to Grains" }));
    const form = await dialog("Add sub-category");
    await user.type(form.getByLabelText(/^Name/), "Deep");
    await user.click(form.getByRole("button", { name: "Save category" }));
    expect(await form.findByRole("alert")).toHaveTextContent("A sub-category cannot have its own sub-categories.");
  });

  it("says a category with products cannot get a sub-category", async () => {
    serve(TREE, () => jsonResponse(409, { detail: "has products", code: "category_has_products" }));
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add sub-category to Grains" }));
    const form = await dialog("Add sub-category");
    await user.type(form.getByLabelText(/^Name/), "Wheat");
    await user.click(form.getByRole("button", { name: "Save category" }));
    expect(await form.findByRole("alert")).toHaveTextContent(
      "The parent category has products in it, so it cannot have sub-categories. Move its products to another category first.",
    );
    expect(form.getByLabelText(/^Name/)).toHaveValue("Wheat");
  });

  it("puts a field error from the server on its field", async () => {
    serve(TREE, () =>
      jsonResponse(422, { detail: [{ loc: ["body", "icon"], msg: "String should have at most 16 characters" }] }),
    );
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const form = await dialog("Add category");
    await user.type(form.getByLabelText(/^Name/), "Tea");
    await user.click(form.getByRole("button", { name: "Save category" }));
    expect(await form.findByText("String should have at most 16 characters")).toBeInTheDocument();
    expect(form.getByLabelText("Icon")).toHaveFocus();
  });

  it("shows a general message when the save fails for another reason", async () => {
    serve(TREE, () => jsonResponse(500, { detail: "boom" }));
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const form = await dialog("Add category");
    await user.type(form.getByLabelText(/^Name/), "Tea");
    await user.click(form.getByRole("button", { name: "Save category" }));
    expect(await form.findByRole("alert")).toBeInTheDocument();
    expect(form.getByLabelText(/^Name/)).toHaveValue("Tea");
  });
});

describe("Categories: editing", () => {
  it("edits name, icon and sort order, and sends the version it opened with", async () => {
    const server = serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit category Cleaning" }));

    const form = await dialog("Edit category");
    expect(form.getByLabelText(/^Name/)).toHaveValue("Cleaning");
    expect(form.getByLabelText("Parent category")).toHaveValue("h");
    expect(form.getByLabelText("Sort order")).toHaveValue("3");
    await user.clear(form.getByLabelText(/^Name/));
    await user.type(form.getByLabelText(/^Name/), "Cleaning supplies");
    await user.clear(form.getByLabelText("Sort order"));
    await user.type(form.getByLabelText("Sort order"), "1");
    await user.click(form.getByRole("button", { name: "Save category" }));

    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0].method).toBe("PATCH");
    expect(server.writes[0].body).toEqual({
      name: "Cleaning supplies",
      parent_id: "h",
      icon: null,
      sort_order: 1,
      is_active: true,
      expected_updated_at: "2026-12-09T10:00:00Z",
    });
    expect(await screen.findByText("Category saved.")).toBeInTheDocument();
  });

  it("does not offer the category itself as its own parent", async () => {
    serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit category Cleaning" }));
    const form = await dialog("Edit category");
    const options = within(form.getByLabelText("Parent category")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "None (top-level category)",
      "Grains",
      "Snacks",
      "Household",
    ]);
    // A top-level category without children can move under another parent, but not under itself.
    await user.click(form.getByRole("button", { name: "Back to categories" }));
    await user.click(await screen.findByRole("button", { name: "Edit category Snacks" }));
    const snacks = await dialog("Edit category");
    const snackOptions = within(snacks.getByLabelText("Parent category")).getAllByRole("option");
    expect(snackOptions.map((option) => option.textContent)).toEqual([
      "None (top-level category)",
      "Grains",
      "Household",
    ]);
  });

  it("locks the parent of a category that has sub-categories", async () => {
    serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit category Household" }));
    const form = await dialog("Edit category");
    expect(form.getByLabelText("Parent category")).toBeDisabled();
    expect(form.getByLabelText("Parent category")).toHaveAccessibleDescription(
      "This category has sub-categories, so it must stay at the top level.",
    );
  });

  it("asks Hide {name}? before hiding, with Keep category visible focused first, and keeps it on that answer", async () => {
    const server = serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit category Household" }));
    const form = await dialog("Edit category");
    await user.click(form.getByRole("switch", { name: "Show to retailers" }));
    expect(form.getByRole("switch", { name: "Show to retailers" })).not.toBeChecked();
    await user.click(form.getByRole("button", { name: "Save category" }));

    const confirm = within(await screen.findByRole("dialog", { name: "Hide Household?" }));
    expect(
      confirm.getByText(
        "Retailers will no longer see this category or anything inside it. Existing orders keep their history. You can show it again later.",
      ),
    ).toBeInTheDocument();
    expect(confirm.getByRole("button", { name: "Keep category visible" })).toHaveFocus();
    expect(confirm.getByRole("button", { name: "Hide category" })).toBeInTheDocument();

    await user.click(confirm.getByRole("button", { name: "Keep category visible" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Hide Household?" })).not.toBeInTheDocument());
    expect(server.writes).toHaveLength(0);
    expect(screen.getByRole("dialog", { name: "Edit category" })).toBeInTheDocument();
  });

  it("hides the category once the admin confirms", async () => {
    const server = serve();
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit category Household" }));
    const form = await dialog("Edit category");
    await user.click(form.getByRole("switch", { name: "Show to retailers" }));
    await user.click(form.getByRole("button", { name: "Save category" }));
    await user.click(await screen.findByRole("button", { name: "Hide category" }));

    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0].body).toMatchObject({ is_active: false, name: "Household" });
    expect(await screen.findByText("Category saved.")).toBeInTheDocument();
  });

  it("shows a hidden category again without asking", async () => {
    const server: Server = { reads: 0, writes: [] };
    mockApi({
      "GET /admin/session": adminSession,
      "GET /admin/categories": [{ ...HOUSEHOLD, is_active: false }, CLEANING],
      "PATCH /admin/categories/h": (request: MockRequest) => {
        server.writes.push(request);
        return HOUSEHOLD;
      },
    });
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit category Household" }));
    const form = await dialog("Edit category");
    await user.click(form.getByRole("switch", { name: "Show to retailers" }));
    await user.click(form.getByRole("button", { name: "Save category" }));

    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0].body).toMatchObject({ is_active: true });
    expect(screen.queryByRole("dialog", { name: "Hide Household?" })).not.toBeInTheDocument();
  });

  it("shows a red Callout with Reload categories when the category changed elsewhere", async () => {
    let list = TREE;
    const server = serve(
      () => list as CategoryOut[],
      () => jsonResponse(409, { detail: "changed", code: "changed_elsewhere" }),
    );
    await openLoaded();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit category Cleaning" }));
    const form = await dialog("Edit category");
    await user.type(form.getByLabelText(/^Name/), " 2");
    await user.click(form.getByRole("button", { name: "Save category" }));

    const alert = await form.findByRole("alert");
    expect(alert).toHaveTextContent("This category was changed by someone else. Reload to see their changes.");
    expect(form.getByRole("button", { name: "Save category" })).toBeDisabled();

    list = TREE.map((item) => (item.id === "c" ? { ...item, name: "Cleaning (renamed)" } : item));
    const readsBefore = server.reads;
    await user.click(form.getByRole("button", { name: "Reload categories" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(server.reads).toBeGreaterThan(readsBefore);
    expect(await screen.findByText("Cleaning (renamed)")).toBeInTheDocument();
  });
});
