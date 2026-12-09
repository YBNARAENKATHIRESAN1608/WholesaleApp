import { useId } from "react";

interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}

/**
 * An on/off switch (UI-SPEC): a native checkbox with role="switch", drawn as a 40x24 track, with
 * the words On or Off next to it so the state is never colour alone.
 */
export function Switch({ label, checked, onChange, hint }: SwitchProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <span className="switch-row">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="switch-input"
          checked={checked}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="switch-text" aria-hidden="true">
          {checked ? "On" : "Off"}
        </span>
      </span>
      {hint ? (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
