import type { AdminOrderOut, AdminOrderRow } from "../pages/orders/api";

/** Shared order fixtures for the admin Orders tests. */
export function row(overrides: Partial<AdminOrderRow> = {}): AdminOrderRow {
  return {
    id: "o1",
    order_no: "ORD/26-27/00001",
    status: "placed",
    payment_method: "online",
    payment_status: "pending",
    total: "4914.00",
    item_count: 2,
    placed_at: "2026-12-09T11:00:00Z",
    member_id: "m1",
    username: "ramesh",
    business_name: "Ramesh Traders",
    ...overrides,
  };
}

export function order(overrides: Partial<AdminOrderOut> = {}): AdminOrderOut {
  return {
    id: "o1",
    order_no: "ORD/26-27/00001",
    status: "placed",
    payment_method: "online",
    payment_status: "pending",
    subtotal: "4680.00",
    gst_total: "234.00",
    total: "4914.00",
    delivery_address: "12 Market Road\nChennai 600001",
    notes: null,
    item_count: 2,
    placed_at: "2026-12-09T11:00:00Z",
    confirmed_at: null,
    packed_at: null,
    dispatched_at: null,
    delivered_at: null,
    cancelled_at: null,
    items: [
      {
        sku: "RICE-5",
        product_name: "Basmati rice 5 kg",
        unit: "bag",
        unit_price: "1560.00",
        quantity: 3,
        gst_rate: "5.00",
        line_subtotal: "4680.00",
        line_gst: "234.00",
        line_total: "4914.00",
      },
    ],
    member: {
      id: "m1",
      username: "ramesh",
      business_name: "Ramesh Traders",
      contact_name: "Ramesh Kumar",
      phone: "9876543210",
      gstin: "33ABCDE1234F1Z7",
    },
    allowed_next: ["confirmed", "cancelled"],
    ...overrides,
  };
}
