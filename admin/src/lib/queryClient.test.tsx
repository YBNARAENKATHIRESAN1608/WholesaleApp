import { keepPreviousData, onlineManager, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "./queryClient";

let online = true;

function setOnline(value: boolean) {
  online = value;
  act(() => onlineManager.setOnline(value));
}

/** Answers while online, fails like fetch does while offline. */
async function server<T>(value: T): Promise<T> {
  if (!online) throw new Error("network_error");
  return value;
}

function Panel() {
  const [filter, setFilter] = useState("all");
  const list = useQuery({
    queryKey: ["list", filter],
    queryFn: () => server(`rows for ${filter}`),
    placeholderData: keepPreviousData,
  });
  const save = useMutation({ mutationFn: () => server("ok") });
  return (
    <>
      <p>{list.isError ? "Could not load" : (list.data ?? "Loading")}</p>
      <button onClick={() => setFilter("order")}>Filter</button>
      <button onClick={() => save.mutate()}>Save</button>
      <p>Save is {save.status}</p>
    </>
  );
}

describe("the query client with no internet", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
    setOnline(true);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Panel />
      </QueryClientProvider>,
    );
  });
  afterEach(() => {
    setOnline(true);
    vi.restoreAllMocks();
  });

  it("fails an action straight away instead of leaving it on Saving…", async () => {
    await screen.findByText("rows for all");
    setOnline(false);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Save is error")).toBeInTheDocument();

    // The person was told it failed, so it must not be sent later behind their back.
    setOnline(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByText("Save is error")).toBeInTheDocument();
  });

  it("says a list could not load instead of showing the old rows, and reloads it when back online", async () => {
    await screen.findByText("rows for all");
    setOnline(false);
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    expect(await screen.findByText("Could not load")).toBeInTheDocument();

    setOnline(true);
    expect(await screen.findByText("rows for order")).toBeInTheDocument();
  });
});
