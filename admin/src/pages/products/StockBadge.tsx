import { Badge } from "../../components/Badge";
import type { StockStatus } from "./api";

/** In stock (green), Low stock (amber) or Out of stock (red): the words and icon carry the meaning, not colour alone. */
export function StockBadge({ status }: { status: StockStatus }) {
  if (status === "in_stock") return <Badge tone="success">In stock</Badge>;
  if (status === "low_stock") return <Badge tone="warning">Low stock</Badge>;
  return <Badge tone="danger">Out of stock</Badge>;
}
