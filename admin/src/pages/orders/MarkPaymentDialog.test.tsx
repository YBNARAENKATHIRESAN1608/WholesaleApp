import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "../../components/ConfirmDialog";
import { order } from "../../test/orderFixtures";
import { MarkPaymentDialog, type PaymentActionKind } from "./MarkPaymentDialog";

function setup(kind: PaymentActionKind, overrides: { pending?: boolean; error?: string | null } = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(
    <ConfirmProvider>
      <MarkPaymentDialog
        kind={kind}
        order={order({ payment_method: "credit", payment_state: kind === "paid" ? "credit_unpaid" : "paid" })}
        open
        pending={overrides.pending ?? false}
        error={overrides.error ?? null}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    </ConfirmProvider>,
  );
  return { onConfirm, onClose, user: userEvent.setup() };
}

describe("MarkPaymentDialog", () => {
  it("shows the mark paid copy with the safe button first and sends the trimmed note", async () => {
    const { onConfirm, user } = setup("paid");
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    expect(
      within(dialog).getByText(
        "Use this when Ramesh Traders has paid you outside the app, for example by cash, bank transfer or cheque.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("For example: cash received on 12 Dec, or a bank reference. Only admins see this."),
    ).toBeInTheDocument();
    const buttons = within(dialog).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Keep as unpaid", "Mark order paid"]);
    expect(buttons[1]).toHaveClass("button-primary");

    await user.type(within(dialog).getByLabelText("Payment note (optional)"), "  Cash received  ");
    expect(within(dialog).getByText("17 of 200 characters")).toBeInTheDocument();
    await user.click(buttons[1]);
    expect(onConfirm).toHaveBeenCalledWith("Cash received");
  });

  it("sends null when the note is left empty", async () => {
    const { onConfirm, user } = setup("paid");
    await user.click(await screen.findByRole("button", { name: "Mark order paid" }));
    expect(onConfirm).toHaveBeenCalledWith(null);
  });

  it("shows the mark refunded copy, says no money is sent and offers Keep as paid", async () => {
    const { onConfirm, onClose, user } = setup("refunded");
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as refunded?" });
    expect(
      within(dialog).getByText(
        "Refund the money in the Razorpay dashboard first. This only records the refund here. It does not send any money. It cannot be undone.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Refund note (optional)")).toBeInTheDocument();
    expect(within(dialog).getByText("For example: the Razorpay refund ID.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Mark order refunded" })).toHaveClass("button-primary");

    await user.click(within(dialog).getByRole("button", { name: "Keep as paid" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("Keep as unpaid closes without a request, even with a note typed", async () => {
    const { onConfirm, onClose, user } = setup("paid");
    await user.type(await screen.findByLabelText("Payment note (optional)"), "abc");
    await user.click(screen.getByRole("button", { name: "Keep as unpaid" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("refuses a note longer than 200 characters", async () => {
    const { onConfirm, user } = setup("paid");
    const field = await screen.findByLabelText("Payment note (optional)");
    await user.click(field);
    await user.paste("x".repeat(201));
    expect(screen.getByText("Use 200 characters or fewer.")).toBeInTheDocument();
    expect(screen.getByText("201 of 200 characters")).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Mark order paid" })).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();

    await user.keyboard("{Backspace}");
    expect(screen.queryByText("Use 200 characters or fewer.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mark order paid" }));
    expect(onConfirm).toHaveBeenCalledWith("x".repeat(200));
  });

  it("closes on Esc when nothing was typed", async () => {
    const { onClose, user } = setup("paid");
    await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks Leave without saving? on Esc after an edit, and keeps the dialog on Keep editing", async () => {
    const { onClose, user } = setup("paid");
    const field = await screen.findByLabelText("Payment note (optional)");
    await user.type(field, "bank ref 42");
    await user.keyboard("{Escape}");

    const ask = await screen.findByRole("dialog", { name: "Leave without saving?" });
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(field).toHaveValue("bank ref 42");

    await user.keyboard("{Escape}");
    const again = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(again).getByRole("button", { name: "Leave without saving" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a click outside the dialog", async () => {
    const { onClose, user } = setup("paid");
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    await user.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores Esc and disables both buttons while the request is under way", async () => {
    const { onClose, user } = setup("paid", { pending: true });
    const dialog = await screen.findByRole("dialog", { name: "Mark order ORD/26-27/00001 as paid?" });
    expect(within(dialog).getByRole("button", { name: "Keep as unpaid" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Saving…" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows a failure inside the dialog as plain text", async () => {
    setup("paid", { error: "<b>Boom</b> we could not save" });
    expect(await screen.findByRole("alert")).toHaveTextContent("<b>Boom</b> we could not save");
  });
});
