import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PaymentState } from "./api";
import { PaymentBadge, ReviewBadge } from "./PaymentBadge";

const CASES: Array<[Exclude<PaymentState, "none">, string, string]> = [
  ["pending", "Payment pending", "badge-warning"],
  ["paid", "Paid", "badge-success"],
  ["failed", "Payment failed", "badge-danger"],
  ["refunded", "Refunded", "badge-neutral"],
  ["credit_unpaid", "Credit · unpaid", "badge-warning"],
];

describe("PaymentBadge", () => {
  it.each(CASES)("shows the word and an icon for %s", (state, word, tone) => {
    render(<PaymentBadge state={state} />);
    const badge = screen.getByText(word);
    expect(badge).toHaveClass("badge", tone);
    // Never colour alone: an icon sits beside the word.
    expect(badge.querySelector("svg.icon")).not.toBeNull();
  });

  it("uses a different icon for each state", () => {
    const shapes = CASES.map(([state, word]) => {
      const view = render(<PaymentBadge state={state} />);
      const html = screen.getByText(word).querySelector("svg")?.innerHTML ?? "";
      view.unmount();
      return html;
    });
    // Pending and credit share a tone but not an icon; failed and review share alert on purpose.
    expect(new Set(shapes).size).toBe(CASES.length);
  });

  it("renders nothing when the order has no payment", () => {
    const { container } = render(<PaymentBadge state="none" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the review badge as danger with an icon", () => {
    render(<ReviewBadge />);
    const badge = screen.getByText("Paid after the order ended");
    expect(badge).toHaveClass("badge-danger");
    expect(badge.querySelector("svg.icon")).not.toBeNull();
  });
});
