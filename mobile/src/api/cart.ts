// Server cart for the member app (CART-01). The cart lives on the server. The only thing the app
// ever sends is a quantity; every price, GST and total comes back from the server as strings and
// replaces whatever the screen computed locally (SEC-04, D-05).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";

import { ApiError, apiJson, errorMessage } from "../lib/api";
import type { StockStatus } from "./catalogue";

export type CartIssue = "unavailable" | "out_of_stock" | "below_minimum" | "off_step" | "insufficient_stock";

export interface CartLine {
  product_id: string;
  sku: string;
  name: string;
  unit: string | null;
  pack_size: string | null;
  icon: string | null;
  thumb_url: string | null;
  price: string;
  gst_rate: string;
  moq: number;
  qty_step: number;
  quantity: number;
  line_subtotal: string;
  line_gst: string;
  line_total: string;
  stock_status: StockStatus;
  issues: CartIssue[];
}

export interface CartOut {
  lines: CartLine[];
  item_count: number;
  subtotal: string;
  gst_total: string;
  total: string;
  has_issues: boolean;
}

export const cartKey = ["cart"] as const;

export function useCart() {
  return useQuery({ queryKey: cartKey, queryFn: () => apiJson<CartOut>("/cart") });
}

export interface SetQuantityInput {
  productId: string;
  quantity: number;
}

export interface SetQuantityCallbacks {
  onSuccess?: (cart: CartOut, input: SetQuantityInput) => void;
  onError?: (error: unknown, input: SetQuantityInput) => void;
}

/** The wait before a burst of stepper taps becomes one PUT (Pitfall 10). */
export const QUANTITY_DEBOUNCE_MS = 400;

function putQuantity({ productId, quantity }: SetQuantityInput): Promise<CartOut> {
  return apiJson<CartOut>(`/cart/items/${encodeURIComponent(productId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quantity }),
  });
}

interface PendingChange {
  timer: ReturnType<typeof setTimeout>;
  input: SetQuantityInput;
  callbacks?: SetQuantityCallbacks;
}

/**
 * PUT the absolute quantity. The body is only {quantity}; the returned cart replaces the cached one.
 * With `debounceMs` above 0 (the Cart screen passes QUANTITY_DEBOUNCE_MS) `mutate` waits for that long
 * after the last call for the same product and then sends ONE request with the final quantity; only the
 * last call's callbacks run. Requests for one product never overlap, so a slow answer cannot overwrite a
 * newer one. `cancel(productId)` drops a waiting change; `flush()` sends the waiting changes now (also
 * done when the screen goes away, so a tap is never lost).
 */
export function useSetQuantity({ debounceMs = 0 }: { debounceMs?: number } = {}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: putQuantity,
    onSuccess: (cart) => {
      queryClient.setQueryData(cartKey, cart);
    },
  });
  const { mutate: rawMutate, mutateAsync } = mutation;

  const waiting = useRef(new Map<string, PendingChange>());
  const chains = useRef(new Map<string, Promise<unknown>>());

  const send = useCallback(
    (input: SetQuantityInput, callbacks?: SetQuantityCallbacks) => {
      const previous = chains.current.get(input.productId) ?? Promise.resolve();
      const run = previous
        .catch(() => undefined)
        .then(() => mutateAsync(input))
        .then(
          (cart) => callbacks?.onSuccess?.(cart, input),
          (error: unknown) => callbacks?.onError?.(error, input),
        );
      chains.current.set(input.productId, run);
    },
    [mutateAsync],
  );

  const mutate = useCallback(
    (input: SetQuantityInput, callbacks?: SetQuantityCallbacks) => {
      if (debounceMs <= 0) {
        rawMutate(input, callbacks);
        return;
      }
      const existing = waiting.current.get(input.productId);
      if (existing) clearTimeout(existing.timer);
      const timer = setTimeout(() => {
        waiting.current.delete(input.productId);
        send(input, callbacks);
      }, debounceMs);
      waiting.current.set(input.productId, { timer, input, callbacks });
    },
    [debounceMs, rawMutate, send],
  );

  const cancel = useCallback((productId: string) => {
    const existing = waiting.current.get(productId);
    if (!existing) return;
    clearTimeout(existing.timer);
    waiting.current.delete(productId);
  }, []);

  const flush = useCallback(() => {
    for (const change of waiting.current.values()) {
      clearTimeout(change.timer);
      send(change.input, change.callbacks);
    }
    waiting.current.clear();
  }, [send]);

  const flushOnLeave = useRef(flush);
  useEffect(() => {
    flushOnLeave.current = flush;
  }, [flush]);
  useEffect(() => () => flushOnLeave.current(), []);

  return { ...mutation, mutate, cancel, flush };
}

/** DELETE the line. The returned cart replaces the cached one. */
export function useRemoveLine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (productId: string) =>
      apiJson<CartOut>(`/cart/items/${encodeURIComponent(productId)}`, { method: "DELETE" }),
    onSuccess: (cart) => {
      queryClient.setQueryData(cartKey, cart);
    },
  });
}

/** Puts a removed line back with the quantity it had (kept in memory by the screen, never stored). */
export function useUndoRemove() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: putQuantity,
    onSuccess: (cart) => {
      queryClient.setQueryData(cartKey, cart);
    },
  });
}

/** How many of a product are in the cart (0 when none). */
export function quantityInCart(cart: CartOut | undefined, productId: string): number {
  return cart?.lines.find((line) => line.product_id === productId)?.quantity ?? 0;
}

export const COPY = {
  stock: "We do not have that much in stock. Try a smaller quantity.",
  outOfStock: "This item is out of stock right now. Please check again later.",
} as const;

/** The shop's words for a refused cart change (UI-SPEC Copywriting: stock, below minimum, off step). */
export function cartErrorMessage(err: unknown, rules: { moq: number; qtyStep: number }): string {
  if (err instanceof ApiError) {
    if (err.code === "insufficient_stock") return COPY.stock;
    if (err.code === "out_of_stock") return COPY.outOfStock;
    if (err.code === "below_minimum") return `The minimum order is ${rules.moq}.`;
    if (err.code === "off_step") {
      return `This item is sold in steps of ${rules.qtyStep}, starting at ${rules.moq}. Change the quantity.`;
    }
  }
  return errorMessage(err);
}

/** The sentence under a cart line for each problem the server reports (UI-SPEC A9 issue table). */
export function issueMessage(issue: CartIssue, line: Pick<CartLine, "moq" | "qty_step">): string {
  switch (issue) {
    case "unavailable":
      return "This item is no longer sold. Remove it to continue.";
    case "out_of_stock":
      return "Out of stock right now. Remove it or check again later.";
    case "below_minimum":
      return `The minimum order is ${line.moq}. Raise the quantity or remove it.`;
    case "off_step":
      return `This item is sold in steps of ${line.qty_step}, starting at ${line.moq}. Change the quantity.`;
    case "insufficient_stock":
      return COPY.stock;
  }
}
