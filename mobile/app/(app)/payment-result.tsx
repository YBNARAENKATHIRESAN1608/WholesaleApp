// Deep link target: wholesale://payment-result?order={id}&result=success|dismissed|failed (D-03, UI-22).
// Anyone can open this address, so nothing here is believed: the order id must look like an order id,
// the result must be one of three words, and even then the link only brings the member back to the
// Payment screen with a hint. The Payment screen asks the server what really happened.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";

import { isOrderId } from "../../src/api/orders";
import { isPaymentResult } from "../../src/lib/payment";

export default function PaymentResultRoute() {
  const router = useRouter();
  const { order, result } = useLocalSearchParams<{ order?: string; result?: string }>();

  useEffect(() => {
    if (isOrderId(order) && isPaymentResult(result)) {
      // dismissTo returns to the Payment screen already in the stack; it never stacks a second one.
      router.dismissTo(`/payment/${order}?result=${result}`);
    } else {
      router.replace("/orders");
    }
  }, [order, result, router]);

  return null;
}
