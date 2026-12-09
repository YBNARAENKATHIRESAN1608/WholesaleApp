import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";

export interface FilterSelect {
  /** Passed back to onChange as the first argument. */
  name: string;
  label: string;
  /** The first option is the "no filter" choice and should have the value "". */
  options: { value: string; label: string }[];
  value: string;
  /** More <option> or <optgroup> elements after `options`, for example a grouped category list. */
  extraOptions?: ReactNode;
}

interface FilterBarProps {
  /** The search text currently applied (from the address bar). */
  search: string;
  searchLabel?: string;
  placeholder: string;
  selects: FilterSelect[];
  /** `name` is "search" for the text box (sent 300 ms after typing stops) or the select's name. */
  onChange: (name: string, value: string) => void;
  onClear: () => void;
}

const DEBOUNCE_MS = 300;

/** Search box, selects and a "Clear filters" button that shows only while a filter is active. */
export function FilterBar({
  search,
  searchLabel = "Search",
  placeholder,
  selects,
  onChange,
  onClear,
}: FilterBarProps) {
  const id = useId();
  const [text, setText] = useState(search);
  const [seen, setSeen] = useState(search);
  // The last text this box sent: the address catching up to it must not overwrite newer typing.
  const [sent, setSent] = useState(search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The address changed from outside (Clear filters, back button): show it.
  if (search !== seen) {
    setSeen(search);
    if (search !== sent) {
      setText(search);
      setSent(search);
    }
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  function onType(value: string) {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setSent(value);
      onChange("search", value);
    }, DEBOUNCE_MS);
  }

  const active = text !== "" || selects.some((select) => select.value !== "");

  return (
    <div className="filter-bar">
      <div className="field filter-search">
        <label className="field-label" htmlFor={`${id}-search`}>
          {searchLabel}
        </label>
        <input
          id={`${id}-search`}
          className="input"
          type="search"
          value={text}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => onType(event.target.value)}
        />
      </div>
      {selects.map((select) => (
        <div className="field filter-select" key={select.name}>
          <label className="field-label" htmlFor={`${id}-${select.name}`}>
            {select.label}
          </label>
          <select
            id={`${id}-${select.name}`}
            className="input"
            value={select.value}
            onChange={(event) => onChange(select.name, event.target.value)}
          >
            {select.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
            {select.extraOptions}
          </select>
        </div>
      ))}
      {active ? (
        <Button
          variant="text"
          onClick={() => {
            clearTimeout(timer.current);
            setText("");
            setSent("");
            onClear();
          }}
        >
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}
