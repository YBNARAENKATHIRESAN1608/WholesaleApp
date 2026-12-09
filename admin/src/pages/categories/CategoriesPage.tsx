import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Icon } from "../../components/Icon";
import { PageHeader } from "../../components/PageHeader";
import { Skeleton } from "../../components/Skeleton";
import { usePageTitle } from "../../hooks/usePageTitle";
import { categoriesKey, categoryOptions, listCategories, type CategoryOut } from "./api";
import { CategoryDialog, type CategoryTarget } from "./CategoryDialog";

const SKELETON_ROWS = 6;

interface CategoryRowProps {
  category: CategoryOut;
  /** A sub-category: indented, lighter, and it cannot have sub-categories of its own. */
  child?: boolean;
  onAddSub?: (category: CategoryOut) => void;
  onEdit: (category: CategoryOut) => void;
}

function CategoryRow({ category, child = false, onAddSub, onEdit }: CategoryRowProps) {
  return (
    <div className={child ? "category-row category-row-child" : "category-row"}>
      <span className="category-icon" aria-hidden="true">
        {category.icon ? category.icon : <Icon name="folder" />}
      </span>
      <span className="category-name">{category.name}</span>
      {category.is_active ? null : <Badge tone="neutral">Hidden</Badge>}
      <span className="category-sort text-muted">Sort {category.sort_order}</span>
      <span className="category-actions">
        {onAddSub ? (
          <Button
            variant="secondary"
            className="button-small"
            aria-label={`Add sub-category to ${category.name}`}
            onClick={() => onAddSub(category)}
          >
            Add sub-category
          </Button>
        ) : null}
        <Button
          variant="secondary"
          className="button-small"
          aria-label={`Edit category ${category.name}`}
          onClick={() => onEdit(category)}
        >
          Edit category
        </Button>
      </span>
    </div>
  );
}

/** The category tree (CAT-05): every top-level category with its sub-categories, always expanded. */
export function CategoriesPage() {
  usePageTitle("Categories");
  const query = useQuery({ queryKey: categoriesKey, queryFn: listCategories });
  const [target, setTarget] = useState<CategoryTarget | null>(null);

  const categories = query.data;
  const groups = categories ? categoryOptions(categories) : [];
  const addCategory = () => setTarget({ mode: "create", parentId: null });

  let body;
  if (query.isError) {
    body = <ErrorState things="categories" onRetry={() => void query.refetch()} />;
  } else if (query.isPending) {
    body = (
      <div className="card category-card" aria-busy="true">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => (
          <div key={index} className="category-row category-row-skeleton">
            <Skeleton />
          </div>
        ))}
      </div>
    );
  } else if (groups.length === 0) {
    body = (
      <EmptyState
        heading="No categories yet"
        body="Create a category first, then add products inside it."
        actions={<Button onClick={addCategory}>Add category</Button>}
      />
    );
  } else {
    body = (
      <div className="card category-card">
        <ul className="category-tree" aria-label="Category tree">
          {groups.map(({ parent, children }) => (
            <li key={parent.id} className="category-group">
              <CategoryRow
                category={parent}
                onAddSub={(category) => setTarget({ mode: "create", parentId: category.id })}
                onEdit={(category) => setTarget({ mode: "edit", category })}
              />
              {children.length > 0 ? (
                <ul className="category-children" aria-label={`Sub-categories of ${parent.name}`}>
                  {children.map((subCategory) => (
                    <li key={subCategory.id}>
                      <CategoryRow
                        category={subCategory}
                        child
                        onEdit={(category) => setTarget({ mode: "edit", category })}
                      />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="page-content">
      <PageHeader
        title="Categories"
        action={
          <Button icon="plus" disabled={!categories} onClick={addCategory}>
            Add category
          </Button>
        }
      />
      {body}
      {target && categories ? (
        <CategoryDialog
          key={target.mode === "edit" ? target.category.id : `new-${target.parentId ?? "top"}`}
          categories={categories}
          target={target}
          onClose={() => setTarget(null)}
        />
      ) : null}
    </div>
  );
}
