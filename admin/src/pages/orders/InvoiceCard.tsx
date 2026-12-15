import { useState } from "react";
import { Link } from "react-router";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { useToast } from "../../components/Toast";
import { ApiError } from "../../lib/api";
import { formatDateTime, formatMoney } from "../../lib/format";
import { downloadInvoice, type AdminOrderOut } from "./api";
import "./orders-payments.css";

const NO_INVOICE = "No invoice yet. It is created when the order is paid or, for credit orders, when you confirm it.";
const DOWNLOAD_FAILED = "We could not prepare the invoice. Check your internet connection and try again.";

/** "9 Dec 2026, 4:30 pm" becomes "9 Dec 2026": an invoice carries a date, not a time of day. */
function invoiceDate(iso: string): string {
  const full = formatDateTime(iso);
  return full.split(",")[0] ?? full;
}

/**
 * The Invoice card (UI-SPEC B6, INV-04): no invoice yet, an invoice that cannot be printed until the
 * business details are complete (D-13), or an invoice the owner can download. The PDF is held in
 * memory only and the temporary address is released right after the click (T-04-95).
 */
export function InvoiceCard({ order }: { order: AdminOrderOut }) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The download answered "business details missing": the card switches to the Settings message.
  const [detailsMissing, setDetailsMissing] = useState(false);
  const { invoice } = order;

  async function download() {
    if (!invoice || pending) return;
    setFailure(null);
    setPending(true);
    try {
      await downloadInvoice(order.id, invoice.number);
      toast.success("Invoice downloaded.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.code === "business_details_missing") {
        setDetailsMissing(true);
      } else {
        setFailure(DOWNLOAD_FAILED);
      }
    } finally {
      setPending(false);
    }
  }

  let content;
  if (!invoice) {
    content = <p className="text-small text-muted">{NO_INVOICE}</p>;
  } else if (!invoice.printable || detailsMissing) {
    content = (
      <Callout tone="warning" role="note">
        <p>
          {`Add your business details in Settings to print this invoice. The invoice number ${invoice.number} is already reserved for this order.`}
        </p>
        <div className="callout-actions">
          <Link to="/settings" className="button button-secondary">
            Open Settings
          </Link>
        </div>
      </Callout>
    );
  } else {
    content = (
      <>
        <dl className="order-facts">
          <div>
            <dt className="text-small text-muted">Invoice number</dt>
            <dd className="order-wrap">{invoice.number}</dd>
          </div>
          <div>
            <dt className="text-small text-muted">Invoice date</dt>
            <dd>{invoiceDate(invoice.date)}</dd>
          </div>
          <div>
            <dt className="text-small text-muted">Total</dt>
            <dd>{formatMoney(invoice.total)}</dd>
          </div>
        </dl>
        {failure ? (
          <Callout tone="danger" role="alert">
            {failure}
          </Callout>
        ) : null}
        <div className="payment-actions">
          <Button variant="secondary" icon="download" pending={pending} pendingLabel="Preparing…" onClick={() => void download()}>
            Download invoice
          </Button>
        </div>
      </>
    );
  }

  return (
    <section className="card order-card order-invoice">
      <h2 className="order-card-title">Invoice</h2>
      {content}
    </section>
  );
}
