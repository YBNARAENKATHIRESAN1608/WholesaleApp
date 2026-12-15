import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AUDIT_LABELS, auditPhrase, ENTITY_TYPE_LABELS, entityTypeLabel, itemHref } from "./auditLabels";

// This file is admin/src/lib/: three levels up is the repository root. (The jsdom test
// environment gives import.meta.url an http address, so the folder name is used instead.)
const BACKEND_FILE = resolve(import.meta.dirname, "../../../backend/app/services/audit_actions.py");
const source = readFileSync(BACKEND_FILE, "utf8");

/** The quoted text inside one `NAME: ... = frozenset({ ... })` or `( ... )` block of audit_actions.py. */
function quotedIn(name: string, close: string): string[] {
  const start = source.indexOf(`${name}:`);
  expect(start, `${name} not found in audit_actions.py`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(close, start);
  const block = source.slice(start, end);
  return Array.from(block.matchAll(/"([^"\n]+)"/g), (match) => match[1]);
}

describe("audit_actions.py against the panel's phrases", () => {
  const codes = quotedIn("AUDIT_ACTIONS", "\n    }\n").filter((value) => /^[a-z_]+\.[a-z_]+$/.test(value));

  it("finds the backend codes", () => {
    expect(codes.length).toBeGreaterThanOrEqual(40);
  });

  it("has a phrase for every code the backend can write", () => {
    const missing = codes.filter((code) => !AUDIT_LABELS[code]);
    expect(missing).toEqual([]);
  });

  it("has no phrase for a code the backend does not have", () => {
    const extra = Object.keys(AUDIT_LABELS).filter((code) => !codes.includes(code));
    expect(extra).toEqual([]);
  });

  it("has a label for every item type the backend can write", () => {
    const types = quotedIn("AUDIT_ENTITY_TYPES", "\n)\n");
    expect(types.length).toBeGreaterThanOrEqual(10);
    expect(types.filter((type) => !ENTITY_TYPE_LABELS[type])).toEqual([]);
  });
});

describe("auditPhrase", () => {
  it("returns the code itself for an unknown code", () => {
    expect(auditPhrase("new.thing", {})).toBe("new.thing");
    expect(auditPhrase("made.up")).toBe("made.up");
    // Names that exist on every object are not phrases.
    expect(auditPhrase("constructor")).toBe("constructor");
  });

  it("reads an order status change as what happened", () => {
    expect(auditPhrase("order.status", { to: "confirmed" })).toBe("Confirmed order");
    expect(auditPhrase("order.status", { to: "packed" })).toBe("Packed order");
    expect(auditPhrase("order.status", { to: "dispatched" })).toBe("Dispatched order");
    expect(auditPhrase("order.status", { to: "delivered" })).toBe("Delivered order");
    expect(auditPhrase("order.status", { to: "cancelled" })).toBe("Cancelled order");
  });

  it("falls back to the plain phrase for an order status change it cannot read", () => {
    expect(auditPhrase("order.status", {})).toBe("Changed order status");
    expect(auditPhrase("order.status", { to: "mystery" })).toBe("Changed order status");
    expect(auditPhrase("order.status", { to: 5 })).toBe("Changed order status");
    expect(auditPhrase("order.status", null)).toBe("Changed order status");
  });

  it("gives the phrases the owner asked for", () => {
    expect(auditPhrase("payment.mark_paid")).toBe("Marked order paid");
    expect(auditPhrase("member.credit_on")).toBe("Switched credit on");
    expect(auditPhrase("banner.create")).toBe("Added banner");
  });
});

describe("entityTypeLabel and itemHref", () => {
  it("shows an unknown item type as it is", () => {
    expect(entityTypeLabel("profile")).toBe("Member");
    expect(entityTypeLabel("gadget")).toBe("gadget");
  });

  it("links an item only while it exists", () => {
    const entry = { entity_type: "order", entity_id: "o1", entity_exists: true };
    expect(itemHref(entry)).toBe("/orders/o1");
    expect(itemHref({ ...entry, entity_exists: false })).toBeNull();
    expect(itemHref({ ...entry, entity_id: null })).toBeNull();
  });

  it("points each item type at its screen", () => {
    const link = (entity_type: string) => itemHref({ entity_type, entity_id: "x1", entity_exists: true });
    expect(link("payment")).toBe("/orders/x1");
    expect(link("product")).toBe("/products/x1");
    expect(link("category")).toBe("/categories");
    expect(link("profile")).toBe("/members/x1");
    expect(link("account_request")).toBe("/requests/x1");
    expect(link("banner")).toBe("/promotions/banners/x1");
    expect(link("featured_product")).toBe("/promotions?tab=featured");
    expect(link("business_settings")).toBe("/settings");
    expect(link("invoice")).toBeNull();
    expect(link("gadget")).toBeNull();
  });
});
