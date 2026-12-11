import { formatDate, formatDateTime, formatMoney, formatQty, plural } from "./format";
import { lineTotalPaise, paiseToString, stepDown, stepUp, toPaise, validQuantity } from "./qty";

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


describe("validQuantity (D-20: moq + k x step)", () => {
  it("accepts only the minimum and whole steps above it", () => {
    expect(validQuantity(36, 12, 12)).toBe(true);
    expect(validQuantity(12, 12, 12)).toBe(true);
    expect(validQuantity(18, 12, 12)).toBe(false);
    expect(validQuantity(11, 12, 12)).toBe(false);
    expect(validQuantity(0, 12, 12)).toBe(false);
    expect(validQuantity(13, 10, 3)).toBe(true); // 10 + 1 x 3
    expect(validQuantity(14, 10, 3)).toBe(false);
    expect(validQuantity(12.5, 12, 1)).toBe(false);
  });
});

describe("stepUp and stepDown", () => {
  it("moves by the step and never goes below the minimum", () => {
    expect(stepUp(12, 12, 12)).toBe(24);
    expect(stepUp(13, 10, 3)).toBe(16);
    expect(stepDown(24, 12, 12)).toBe(12);
    expect(stepDown(12, 12, 12)).toBeNull();
    expect(stepDown(13, 10, 3)).toBe(10);
    expect(stepDown(10, 10, 3)).toBeNull();
  });

  it("stops at the largest quantity the server accepts", () => {
    expect(stepUp(1_000_000, 12, 1)).toBe(1_000_000);
    expect(stepUp(999_999, 12, 12)).toBe(999_999);
  });
});

describe("toPaise and paiseToString", () => {
  it("turns a money string into whole paise and back, with string work only", () => {
    expect(toPaise("100.00")).toBe(10000);
    expect(toPaise("95")).toBe(9500);
    expect(toPaise("0.5")).toBe(50);
    expect(toPaise("19.99")).toBe(1999);
    expect(toPaise("1.005")).toBe(101); // half up
    expect(paiseToString(240000)).toBe("2400.00");
    expect(paiseToString(5)).toBe("0.05");
    expect(paiseToString(0)).toBe("0.00");
  });
});

describe("lineTotalPaise (display only, integer paise, half up)", () => {
  it("24 x 100.00 at 5% is 240000 + 12000", () => {
    expect(lineTotalPaise(10000, 24, "5.00")).toEqual({ sub: 240000, gst: 12000, total: 252000 });
  });

  it("24 x 95.00 at 5% is 228000 + 11400", () => {
    expect(lineTotalPaise(9500, 24, "5.00")).toEqual({ sub: 228000, gst: 11400, total: 239400 });
  });

  it("the two lines together are 491400, shown as ₹4,914.00", () => {
    const tea = lineTotalPaise(toPaise("100.00"), 24, "5.00");
    const rice = lineTotalPaise(toPaise("95.00"), 24, "5.00");
    const together = tea.total + rice.total;
    expect(together).toBe(491400);
    expect(formatMoney(paiseToString(together))).toBe("₹4,914.00");
  });

  it("rounds half a paisa up and a smaller fraction down", () => {
    expect(lineTotalPaise(10, 1, "5.00").gst).toBe(1); // 0.5 paisa
    expect(lineTotalPaise(9, 1, "5.00").gst).toBe(0); // 0.45 paisa
    expect(lineTotalPaise(30, 1, "5.00").gst).toBe(2); // 1.5 paisa
    expect(lineTotalPaise(1000, 3, "2.50").gst).toBe(75);
    expect(lineTotalPaise(1000, 3, "0").gst).toBe(0);
  });
});
