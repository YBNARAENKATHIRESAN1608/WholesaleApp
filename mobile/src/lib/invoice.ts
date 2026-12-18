// Invoice download for the member app (INV-04, D-14). The member's own authenticated request fetches
// the PDF of one of their own orders (the server answers 404 for anyone else's, T-04-123), the bytes are
// written to the app's cache folder and handed to the system share/open sheet. Nothing is written
// outside the cache and nothing is logged.
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { ApiError, apiFetch } from "./api";
import { assertOnline } from "./online";

/** "INV/26-27/0001" becomes "Invoice-INV-26-27-0001.pdf": slashes and anything unsafe become dashes. */
export function invoiceFileName(invoiceNo: string): string {
  return `Invoice-${invoiceNo.replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`;
}

export const INVOICE_UNAVAILABLE_CODE = "sharing_unavailable";

/**
 * GET /orders/{id}/invoice with the member's session, save it as Invoice-<number>.pdf in the app cache and
 * open the system share sheet. Callers read `ApiError.status` and `.code`: offline (0), 404 not_found,
 * 409 business_details_missing, network_error (0) or 5xx.
 */
export async function downloadAndShareInvoice(orderId: string, invoiceNo: string): Promise<void> {
  assertOnline(); // refused before any request while offline
  const res = await apiFetch(`/orders/${encodeURIComponent(orderId)}/invoice`);
  if (!res.ok) throw new ApiError(res.status, `http_${res.status}`, "Request failed");
  const bytes = new Uint8Array(await res.arrayBuffer());

  const file = new File(Paths.cache, invoiceFileName(invoiceNo));
  file.create({ overwrite: true });
  await file.write(bytes); // SDK 58: File.write is asynchronous, share only after the PDF is fully written

  if (!(await Sharing.isAvailableAsync())) {
    throw new ApiError(0, INVOICE_UNAVAILABLE_CODE, "Sharing is not available on this phone.");
  }
  await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: invoiceNo });
}
