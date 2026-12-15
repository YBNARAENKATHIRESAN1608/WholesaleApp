import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { AuthImage } from "../../components/AuthImage";
import { FormField } from "../../components/FormField";
import { imageIdFromUrl, listProducts, type ProductAdminOut } from "../products/api";
import { promotionKeys } from "./api";

/** The product a banner or featured entry points at. `sku` is null when only the name is known. */
export interface PickedProduct {
  id: string;
  name: string;
  sku: string | null;
}

interface EntityPickerProps {
  value: PickedProduct | null;
  onChange: (value: PickedProduct | null) => void;
  /** The field label, for example "Product". */
  label: string;
  error?: string;
}

const SEARCH_DELAY_MS = 300;
const RESULT_LIMIT = 20;

/**
 * Search-and-pick for one product (UI-SPEC B2). An ARIA combobox built by hand: a text input that
 * searches active products on the server 300 ms after the last key, a listbox of at most 20 results
 * (thumbnail, name, SKU), arrow keys and Enter to pick, Esc to close. Typing again clears the pick,
 * so what the field shows is always what will be saved. No package: the npm list is closed.
 */
export function EntityPicker({ value, onChange, label, error }: EntityPickerProps) {
  const listId = useId();
  const [text, setText] = useState(value?.name ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [settled, setSettled] = useState("");

  // The search waits for a pause in typing; one request per pause.
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  const wanted = text.trim();
  const search = useQuery({
    queryKey: promotionKeys.productSearch(settled),
    queryFn: () => listProducts({ q: settled, is_active: true, page_size: RESULT_LIMIT }),
    enabled: open && settled !== "" && settled === wanted,
    staleTime: 30_000,
  });
  const results: ProductAdminOut[] = search.data?.items ?? [];
  const current = open && settled === wanted && search.isSuccess;
  const showList = current && results.length > 0;
  const showEmpty = current && results.length === 0;
  const optionId = (index: number) => `${listId}-option-${index}`;

  function pick(product: ProductAdminOut) {
    onChange({ id: product.id, name: product.name, sku: product.sku });
    setText(product.name);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      else if (results.length > 0) setActive((index) => Math.min(index + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length > 0) setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      // Enter belongs to the picker: it never saves the whole banner by accident.
      event.preventDefault();
      const chosen = open && active >= 0 ? results[active] : undefined;
      if (chosen) pick(chosen);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div
      className="entity-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
          setActive(-1);
        }
      }}
    >
      <FormField label={label} required hint="Only active products can be shown." error={error}>
        {(control) => (
          <input
            {...control}
            className="input"
            role="combobox"
            aria-expanded={showList || showEmpty}
            aria-controls={showList ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
            autoComplete="off"
            placeholder="Search by name or SKU"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setOpen(true);
              setActive(-1);
              // Typing starts a new search, so the earlier pick no longer stands.
              if (value) onChange(null);
            }}
            onKeyDown={onKeyDown}
          />
        )}
      </FormField>
      {showList ? (
        <ul id={listId} role="listbox" aria-label={label} className="entity-picker-list">
          {results.map((product, index) => (
            <li
              key={product.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              className="entity-picker-option"
              // The input keeps focus while the mouse picks.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(product)}
            >
              <AuthImage
                imageId={imageIdFromUrl(product.thumb_url)}
                size="thumb"
                alt=""
                icon={product.icon}
                px={48}
              />
              <span className="entity-picker-text">
                <span className="cell-link">{product.name}</span>
                <span className="text-small text-muted">{product.sku}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {showEmpty ? (
        <div className="entity-picker-list entity-picker-empty" role="status">
          No products found.
        </div>
      ) : null}
    </div>
  );
}
