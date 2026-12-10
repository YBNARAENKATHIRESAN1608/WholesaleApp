import { formatDate, formatDateTime, formatMoney, formatQty, plural } from "./format";

describe("formatMoney (UI-06)", () => {
  it("groups in lakhs and always shows two decimals", () => {
    expect(formatMoney("123456.5")).toBe("₹1,23,456.50");
    expect(formatMoney("4914.00")).toBe("₹4,914.00");
    expect(formatMoney("100")).toBe("₹100.00");
    expect(formatMoney("0")).toBe("₹0.00");
    expect(formatMoney("12345678.9")).toBe("₹1,23,45,678.90");
    expect(formatMoney("999")).toBe("₹999.00");
    expect(formatMoney("1000")).toBe("₹1,000.00");
  });

  it("rounds a third decimal half up and gives an empty string for text that is not money", () => {
    expect(formatMoney("1.005")).toBe("₹1.01");
    expect(formatMoney("1.004")).toBe("₹1.00");
    expect(formatMoney("99.999")).toBe("₹100.00");
    expect(formatMoney("")).toBe("");
    expect(formatMoney("abc")).toBe("");
    expect(formatMoney("1e5")).toBe("");
  });

  it("does not use the engine's number formatter", () => {
    const original = Intl.NumberFormat;
    // @ts-expect-error replacing a built-in for this check only
    Intl.NumberFormat = () => {
      throw new Error("Intl.NumberFormat must not be used");
    };
    try {
      expect(formatMoney("123456.5")).toBe("₹1,23,456.50");
      expect(formatQty(120000)).toBe("1,20,000");
    } finally {
      Intl.NumberFormat = original;
    }
  });
});

describe("formatQty, plural", () => {
  it("groups quantities in lakhs", () => {
    expect(formatQty(12)).toBe("12");
    expect(formatQty(120000)).toBe("1,20,000");
  });

  it("uses the singular only for exactly one", () => {
    expect(plural(1, "item")).toBe("1 item");
    expect(plural(2, "item")).toBe("2 items");
    expect(plural(0, "item")).toBe("0 items");
    expect(plural(1, "sub-category", "sub-categories")).toBe("1 sub-category");
    expect(plural(3, "sub-category", "sub-categories")).toBe("3 sub-categories");
    expect(plural(134, "product")).toBe("134 products");
  });
});

describe("formatDateTime and formatDate (fixed +05:30)", () => {
  it("shows India time from a UTC timestamp", () => {
    expect(formatDateTime("2026-12-09T11:00:00Z")).toBe("9 Dec 2026, 4:30 pm");
    expect(formatDate("2026-12-09T11:00:00Z")).toBe("9 Dec 2026");
  });

  it("rolls the date forward after 18:30 UTC and shows midnight and noon as 12", () => {
    expect(formatDateTime("2026-12-09T19:00:00Z")).toBe("10 Dec 2026, 12:30 am");
    expect(formatDateTime("2026-12-09T06:30:00Z")).toBe("9 Dec 2026, 12:00 pm");
  });

  it("gives a dash for an invalid date", () => {
    expect(formatDateTime("not a date")).toBe("—");
    expect(formatDate("")).toBe("—");
  });
});
