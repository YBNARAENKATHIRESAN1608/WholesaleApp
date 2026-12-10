// Server cart for the member app (CART-01). The cart lives on the server. The only thing the app
// ever sends is a quantity; every price, GST and total comes back from the server as strings and
// replaces whatever the screen computed locally (SEC-04, D-05).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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

/** PUT the absolute quantity. The body is only {quantity}; the returned cart replaces the cached one. */
export function useSetQuantity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, quantity }: SetQuantityInput) =>
      apiJson<CartOut>(`/cart/items/${encodeURIComponent(productId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity }),
      }),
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
