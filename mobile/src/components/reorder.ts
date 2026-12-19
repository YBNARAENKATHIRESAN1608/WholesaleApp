// One reorder at a time (ORD-04), shared by the order details screen and every row of My orders:
// call the server, show what was added (and what was not, or came in smaller), then open the Cart.
import { useRef } from "react";

import { reorderToast, useReorder } from "../api/orders";
import { errorMessage } from "../lib/api";
import { useToast } from "./Toast";

export function useReorderAction(openCart: () => void) {
  const toast = useToast();
  const mutation = useReorder();
  const inFlight = useRef(false);
  const openCartRef = useRef(openCart);
  openCartRef.current = openCart; // always the latest, so the callbacks never use a stale router

  const reorderOrder = (orderId: string) => {
    if (inFlight.current) return; // one tap, one request
    inFlight.current = true;
    mutation.mutate(orderId, {
      onSuccess: (result) => {
        const { message, tone } = reorderToast(result);
        toast.show(message, { tone });
        openCartRef.current();
      },
      onError: (error) => toast.show(errorMessage(error), { tone: "error" }),
      onSettled: () => {
        inFlight.current = false;
      },
    });
  };

  return { reorderOrder, pendingId: mutation.isPending ? (mutation.variables ?? null) : null };
}
