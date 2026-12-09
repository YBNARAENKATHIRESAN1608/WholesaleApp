import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../components/Button";
import { formatQty } from "../../lib/format";
import { getSettings, settingsKey } from "../settings/api";
import type { ProductDetailAdminOut, StockAdjustOut } from "./api";
import { AdjustStockDialog } from "./AdjustStockDialog";
import { StockBadge } from "./StockBadge";

/**
 * The stock count of one product (edit page only). It is read-only here: the product form never
 * edits stock, so every change goes through "Adjust stock" and leaves a record (STK-01, D-09).
 */
export function StockCard({
  product,
  onAdjusted,
}: {
  product: ProductDetailAdminOut;
  /** Called with the server's answer after a saved stock change. */
  onAdjusted?: (result: StockAdjustOut) => void;
}) {
  const [adjusting, setAdjusting] = useState(false);
  // The low stock level only feeds a helper line, so a failed load just leaves that line out.
  const settings = useQuery({ queryKey: settingsKey, queryFn: getSettings });

  return (
    <section className="card side-card" aria-labelledby="stock-card-title">
      <h2 id="stock-card-title">Stock</h2>
      <div className="stock-summary">
        <p className="stock-number">{formatQty(product.stock_qty)}</p>
        <div className="stock-summary-text">
          <p className="text-small text-muted">In stock now</p>
          <StockBadge status={product.stock_status} />
        </div>
      </div>
      {settings.data ? (
        <p className="text-small text-muted">Low stock at {formatQty(settings.data.low_stock_threshold)} or fewer.</p>
      ) : null}
      <p className="text-small text-muted">
        Shows as Out of stock when stock is below the minimum order quantity. For example, 5 in stock with a
        minimum order of 10 counts as out of stock.
      </p>
      <div className="side-card-actions">
        <Button variant="secondary" onClick={() => setAdjusting(true)}>
          Adjust stock
        </Button>
      </div>
      {adjusting ? (
        <AdjustStockDialog product={product} onClose={() => setAdjusting(false)} onAdjusted={onAdjusted} />
      ) : null}
    </section>
  );
}
