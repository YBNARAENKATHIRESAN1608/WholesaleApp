import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ConfirmDialog, ConfirmProvider, useConfirm, type ConfirmOptions } from "./ConfirmDialog";

const LONG = `${"Check the photo before you remove it. ".repeat(6).slice(0, 199)}.`; // 200 characters

const destructive: ConfirmOptions = {
  title: "Remove this photo?",
  body: "The photo is deleted from the product.",
  confirmLabel: "Remove photo",
  cancelLabel: "Keep photo",
  destructive: true,
};

const plainDialog: ConfirmOptions = {
  title: "Reset password?",
  body: "A new temporary password is shown once.",
  confirmLabel: "Reset password",
  cancelLabel: "Keep current password",
};

function Harness({ options }: { options: ConfirmOptions }) {
  const confirm = useConfirm();
  const [answer, setAnswer] = useState("none");
  return (
    <>
      <button type="button" onClick={async () => setAnswer(String(await confirm(options)))}>
        Open it
      </button>
      <output aria-label="answer">{answer}</output>
    </>
  );
}

function renderHarness(options: ConfirmOptions) {
  render(
    <ConfirmProvider>
      <Harness options={options} />
    </ConfirmProvider>,
  );
  return userEvent.setup();
}

const answer = () => screen.getByLabelText("answer");

describe("useConfirm", () => {
  it("resolves true on the confirm button", async () => {
    const user = renderHarness(destructive);
    await user.click(screen.getByRole("button", { name: "Open it" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove this photo?" });
    expect(dialog).toHaveAccessibleDescription("The photo is deleted from the product.");

    await user.click(screen.getByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(answer()).toHaveTextContent("true"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("resolves false on the dismiss button", async () => {
    const user = renderHarness(destructive);
    await user.click(screen.getByRole("button", { name: "Open it" }));
    await user.click(await screen.findByRole("button", { name: "Keep photo" }));
    await waitFor(() => expect(answer()).toHaveTextContent("false"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("resolves false on Esc", async () => {
    const user = renderHarness(destructive);
    await user.click(screen.getByRole("button", { name: "Open it" }));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(answer()).toHaveTextContent("false"));
  });

  it("focuses the safe button first for a destructive dialog and uses the destructive variant", async () => {
    const user = renderHarness(destructive);
    await user.click(screen.getByRole("button", { name: "Open it" }));
    const keep = await screen.findByRole("button", { name: "Keep photo" });
    expect(keep).toHaveFocus();
    expect(screen.getByRole("button", { name: "Remove photo" })).toHaveClass("button-destructive");
  });

  it("focuses the confirm button first for a non-destructive dialog", async () => {
    const user = renderHarness(plainDialog);
    await user.click(screen.getByRole("button", { name: "Open it" }));
    const confirm = await screen.findByRole("button", { name: "Reset password" });
    expect(confirm).toHaveFocus();
    expect(confirm).toHaveClass("button-primary");
  });

  it("returns focus to the button that opened it", async () => {
    const user = renderHarness(destructive);
    const opener = screen.getByRole("button", { name: "Open it" });
    await user.click(opener);
    await user.click(await screen.findByRole("button", { name: "Keep photo" }));
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("wraps a 200-character body, keeps the footer outside the scrolling body and never truncates", async () => {
    expect(LONG).toHaveLength(200);
    const user = renderHarness({ ...destructive, body: LONG });
    await user.click(screen.getByRole("button", { name: "Open it" }));
    const body = await screen.findByText(LONG);
    expect(body).toHaveClass("dialog-body");
    expect(body.textContent).toBe(LONG);
    const dialog = screen.getByRole("dialog");
    const footer = dialog.querySelector(".dialog-footer")!;
    expect(footer).toBeInTheDocument();
    expect(body.contains(footer)).toBe(false);
  });

  it("uses the labels it is given and never a generic one", async () => {
    const user = renderHarness(destructive);
    await user.click(screen.getByRole("button", { name: "Open it" }));
    await screen.findByRole("dialog");
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(expect.arrayContaining(["Keep photo", "Remove photo"]));
    for (const label of labels) expect(label).not.toMatch(/^(OK|Cancel|Yes|No)$/);
  });
});

describe("ConfirmDialog while pending", () => {
  it("disables both buttons and ignores Esc", async () => {
    const calls: string[] = [];
    render(
      <ConfirmDialog
        open
        pending
        {...destructive}
        pendingLabel="Removing…"
        onConfirm={() => calls.push("confirm")}
        onDismiss={() => calls.push("dismiss")}
      />,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole("dialog");

    expect(screen.getByRole("button", { name: "Keep photo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Removing…" })).toBeDisabled();

    await user.keyboard("{Escape}");
    expect(calls).toEqual([]);
    expect(dialog).toHaveAttribute("open");
  });
});
