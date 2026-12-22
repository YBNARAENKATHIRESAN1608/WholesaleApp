import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./Button";

/** A form that re-checks its field on blur, like every admin form (react-hook-form "onBlur"). */
function BlurForm({ onSave, onBlur }: { onSave: () => void; onBlur: () => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <input aria-label="Email" value={value} onChange={(e) => setValue(e.target.value)} onBlur={onBlur} />
      <Button type="submit">Save</Button>
      <Button>Other</Button>
    </form>
  );
}

describe("Button: pressing Save must not move the page under the mouse", () => {
  it("keeps the focus in the field while Save is pressed, and still submits", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onBlur = vi.fn();
    render(<BlurForm onSave={onSave} onBlur={onBlur} />);
    await user.type(screen.getByLabelText("Email"), "a@example.com");

    // A blur here would re-check the field and remove its error line between press and release,
    // so the button would move and the browser would drop the click.
    await user.pointer({ keys: "[MouseLeft>]", target: screen.getByRole("button", { name: "Save" }) });
    expect(onBlur).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText("Email"));

    await user.pointer({ keys: "[/MouseLeft]", target: screen.getByRole("button", { name: "Save" }) });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("leaves ordinary buttons as they were: pressing one moves the focus", async () => {
    const user = userEvent.setup();
    render(<BlurForm onSave={vi.fn()} onBlur={vi.fn()} />);
    await user.click(screen.getByLabelText("Email"));
    await user.click(screen.getByRole("button", { name: "Other" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Other" }));
  });
});
