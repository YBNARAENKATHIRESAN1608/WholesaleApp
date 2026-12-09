import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "./Toast";

let toast: ReturnType<typeof useToast>;

function Grab() {
  toast = useToast();
  return null;
}

function renderToasts() {
  render(
    <ToastProvider>
      <Grab />
    </ToastProvider>,
  );
}

// The two live regions are always mounted; success/info live in "status", warning/error in "alert".
const polite = () => screen.getByRole("status");
const assertive = () => screen.getByRole("alert");

function show(fn: () => void) {
  act(fn);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("toasts", () => {
  it("shows a success toast in the polite status region and removes it after 5 seconds", () => {
    renderToasts();
    show(() => toast.success("Product saved."));

    expect(within(polite()).getByText("Product saved.")).toBeInTheDocument();
    expect(within(assertive()).queryByText("Product saved.")).not.toBeInTheDocument();

    act(() => void vi.advanceTimersByTime(4999));
    expect(screen.getByText("Product saved.")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.queryByText("Product saved.")).not.toBeInTheDocument();
  });

  it("also dismisses an info toast after 5 seconds", () => {
    renderToasts();
    show(() => toast.info("Heads up."));
    expect(within(polite()).getByText("Heads up.")).toBeInTheDocument();

    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.queryByText("Heads up.")).not.toBeInTheDocument();
  });

  it("does not dismiss a success toast while it is hovered, then finishes the time that was left", () => {
    renderToasts();
    show(() => toast.success("Settings saved."));
    const item = screen.getByText("Settings saved.").closest(".toast")!;

    act(() => void vi.advanceTimersByTime(3000));
    fireEvent.mouseEnter(item);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByText("Settings saved.")).toBeInTheDocument();

    fireEvent.mouseLeave(item);
    act(() => void vi.advanceTimersByTime(1999));
    expect(screen.getByText("Settings saved.")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.queryByText("Settings saved.")).not.toBeInTheDocument();
  });

  it("does not dismiss a success toast while focus is inside it", () => {
    renderToasts();
    show(() => toast.success("Category saved."));
    const close = screen.getByRole("button", { name: "Close message" });

    act(() => close.focus());
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByText("Category saved.")).toBeInTheDocument();

    act(() => close.blur());
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.queryByText("Category saved.")).not.toBeInTheDocument();
  });

  it.each(["warning", "error"] as const)(
    "puts a %s toast in the assertive alert region and keeps it until it is closed",
    (kind) => {
      renderToasts();
      show(() => toast[kind]("Something needs attention."));

      expect(within(assertive()).getByText("Something needs attention.")).toBeInTheDocument();
      expect(within(polite()).queryByText("Something needs attention.")).not.toBeInTheDocument();

      act(() => void vi.advanceTimersByTime(10 * 60_000));
      expect(screen.getByText("Something needs attention.")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Close message" }));
      expect(screen.queryByText("Something needs attention.")).not.toBeInTheDocument();
    },
  );

  it("shows at most 3 toasts; a 4th waits until one is closed", () => {
    renderToasts();
    show(() => {
      toast.error("First");
      toast.error("Second");
      toast.error("Third");
      toast.error("Fourth");
    });

    expect(screen.getAllByRole("button", { name: "Close message" })).toHaveLength(3);
    expect(screen.queryByText("Fourth")).not.toBeInTheDocument();

    fireEvent.click(within(screen.getByText("Second").closest(".toast") as HTMLElement).getByRole("button"));

    expect(screen.queryByText("Second")).not.toBeInTheDocument();
    expect(screen.getByText("Fourth")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Close message" })).toHaveLength(3);
  });

  it("starts the 5 second clock for a queued success toast only once it is visible", () => {
    renderToasts();
    show(() => {
      toast.error("One");
      toast.error("Two");
      toast.error("Three");
      toast.success("Saved after the queue.");
    });
    act(() => void vi.advanceTimersByTime(30_000));
    expect(screen.queryByText("Saved after the queue.")).not.toBeInTheDocument();

    fireEvent.click(within(screen.getByText("One").closest(".toast") as HTMLElement).getByRole("button"));
    expect(screen.getByText("Saved after the queue.")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.queryByText("Saved after the queue.")).not.toBeInTheDocument();
  });

  it("closes a toast with the Close message button", () => {
    renderToasts();
    show(() => toast.success("Photo added."));

    fireEvent.click(screen.getByRole("button", { name: "Close message" }));
    expect(screen.queryByText("Photo added.")).not.toBeInTheDocument();
  });

  it("keeps the full text of a long message", () => {
    renderToasts();
    const long =
      "Stock updated. Basmati Rice Premium Aged 5 Kg Pack Of Twelve Retail Carton now has 1,20,000.";
    show(() => toast.success(long));

    expect(screen.getByText(long)).toBeInTheDocument();
  });
});
