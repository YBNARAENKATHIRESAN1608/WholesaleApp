import { apiJson } from "../../lib/api";

/** One category, as the server sends it (Plan 02-03). A parent has `parent_id: null`. */
export interface CategoryOut {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  icon: string | null;
  sort_order: number;
  is_active: boolean;
  has_children: boolean;
  updated_at: string;
}

/** Plans 02-12 to 02-14 read categories from this query key. */
export const categoriesKey = ["categories"] as const;

export function listCategories(): Promise<CategoryOut[]> {
  return apiJson<CategoryOut[]>("/admin/categories");
}

/** A top-level category and the sub-categories under it. */
export interface CategoryGroup {
  parent: CategoryOut;
  children: CategoryOut[];
}

function bySortThenName(a: CategoryOut, b: CategoryOut): number {
  return a.sort_order - b.sort_order || a.name.localeCompare(b.name);
}

/**
 * Top-level categories in sort order, each with its sub-categories, ready for a select:
 * a parent with children becomes an optgroup label, a parent without children is an option itself.
 */
export function categoryOptions(categories: CategoryOut[]): CategoryGroup[] {
  const parents = categories.filter((category) => category.parent_id === null).sort(bySortThenName);
  return parents.map((parent) => ({
    parent,
    children: categories.filter((category) => category.parent_id === parent.id).sort(bySortThenName),
  }));
}
