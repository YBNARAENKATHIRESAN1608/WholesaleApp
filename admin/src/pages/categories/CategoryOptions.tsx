import { categoryOptions, type CategoryOut } from "./api";

const label = (category: CategoryOut) => (category.is_active ? category.name : `${category.name} (hidden)`);

interface CategoryOptionsProps {
  categories: CategoryOut[];
  /**
   * Form mode: a parent that has sub-categories is only a group label and cannot be chosen,
   * because a product goes in a sub-category (CAT-06).
   * Filter mode (default): each group starts with an "All of {parent}" choice, which includes
   * every sub-category on the server.
   */
  leafOnly?: boolean;
}

/** The <option> and <optgroup> children of a category select. */
export function CategoryOptions({ categories, leafOnly = false }: CategoryOptionsProps) {
  return (
    <>
      {categoryOptions(categories).map(({ parent, children }) =>
        children.length === 0 ? (
          <option key={parent.id} value={parent.id}>
            {label(parent)}
          </option>
        ) : (
          <optgroup key={parent.id} label={label(parent)}>
            {leafOnly ? null : <option value={parent.id}>All of {parent.name}</option>}
            {children.map((child) => (
              <option key={child.id} value={child.id}>
                {label(child)}
              </option>
            ))}
          </optgroup>
        ),
      )}
    </>
  );
}
