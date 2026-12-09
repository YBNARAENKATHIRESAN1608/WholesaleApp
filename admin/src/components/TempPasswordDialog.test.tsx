import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TempPasswordDialog } from "./TempPasswordDialog";

const PASSWORD = "Maple-River-4821-Tulip";

function setClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

function show(overrides: { onClose?: () => void; password?: string; open?: boolean } = {}) {
  const onClose = overrides.onClose ?? vi.fn();
  render(
    <TempPasswordDialog
      open={overrides.open ?? true}
      title="Account created"
      recipientName="Sita Stores"
      username="sita"
      password={overrides.password ?? PASSWORD}
      onClose={onClose}
    />,
  );
  return { onClose };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TempPasswordDialog", () => {
  it("shows the username, the password and the one-time warning, with focus on Copy password", () => {
    show();
    const dialog = screen.getByRole("alertdialog", { name: "Account created" });
    expect(dialog).toHaveTextContent("Give these sign-in details to Sita Stores.");
    expect(dialog).toHaveTextContent("sita");
    expect(screen.getByRole("note")).toHaveTextContent(
      "This will not be shown again. Copy it now and send it to them safely. If it is lost, use Reset password to make a new one.",
    );
    expect(screen.getByRole("button", { name: "Copy password" })).toHaveFocus();
  });

  it("never cuts the password: all of it is in the output, with a break only after each hyphen", () => {
    show();
    const output = screen.getByText(/Maple/, { selector: "output" });
    expect(output.textContent).toBe(PASSWORD);
    expect(output.querySelectorAll("wbr")).toHaveLength(PASSWORD.split("-").length - 1);
    for (const wbr of output.querySelectorAll("wbr")) {
      expect(wbr.previousSibling?.textContent?.endsWith("-")).toBe(true);
    }
  });

  it("copies the password, shows Copied for 3 seconds and announces it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setClipboard(writeText);
    show();
    await user.click(screen.getByRole("button", { name: "Copy password" }));
    expect(writeText).toHaveBeenCalledWith(PASSWORD);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByText("Password copied")).toHaveAttribute("role", "status");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByRole("button", { name: "Copy password" })).toBeInTheDocument();
    expect(screen.queryByText("Password copied")).not.toBeInTheDocument();
  });

  it("copies the username and the password together", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setClipboard(writeText);
    show();
    await user.click(screen.getByRole("button", { name: "Copy username and password" }));
    expect(writeText).toHaveBeenCalledWith(`Username: sita\nPassword: ${PASSWORD}`);
  });

  it("when the clipboard is blocked, selects the password and says so", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setClipboard(vi.fn().mockRejectedValue(new Error("denied")));
    show();
    await user.click(screen.getByRole("button", { name: "Copy password" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not copy. Select the password and copy it yourself.",
    );
    expect(screen.getByRole("button", { name: "Copy password" })).toBeInTheDocument();
    expect(window.getSelection()?.toString()).toBe(PASSWORD);
  });

  it("is not closed by Esc or a click on the backdrop; only by the footer button", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { onClose } = show();
    await user.keyboard("{Escape}");
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveAttribute("open");
    await user.click(dialog); // the backdrop is the dialog element itself
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog).toHaveAttribute("open");
    await user.click(screen.getByRole("button", { name: "I have copied the password" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("drops the password from the page when it closes", () => {
    const { rerender } = render(
      <TempPasswordDialog
        open
        title="Password reset"
        recipientName="Sita"
        username="sita"
        password={PASSWORD}
        onClose={() => {}}
      />,
    );
    rerender(
      <TempPasswordDialog
        open={false}
        title="Password reset"
        recipientName=""
        username=""
        password=""
        onClose={() => {}}
      />,
    );
    expect(document.body.textContent).not.toContain("Maple");
  });
});
