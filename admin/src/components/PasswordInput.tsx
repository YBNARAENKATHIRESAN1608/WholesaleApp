import { useState, type InputHTMLAttributes, type Ref } from "react";
import { Button } from "./Button";

interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  ref?: Ref<HTMLInputElement>;
}

/** A password input with the "Show" / "Hide" toggle (aria-pressed). Pass it the FormField props. */
export function PasswordInput({ ref, ...inputProps }: PasswordInputProps) {
  const [shown, setShown] = useState(false);
  return (
    <div className="input-with-toggle">
      <input {...inputProps} ref={ref} className="input" type={shown ? "text" : "password"} />
      <Button
        variant="secondary"
        aria-pressed={shown}
        aria-label={shown ? "Hide password" : "Show password"}
        onClick={() => setShown((value) => !value)}
      >
        {shown ? "Hide" : "Show"}
      </Button>
    </div>
  );
}
