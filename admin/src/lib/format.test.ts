import { describe, expect, it } from "vitest";
import {
  formatDateTime,
  formatGst,
  formatMoney,
  formatQty,
  parseGstInput,
  parseMoneyInput,
} from "./format";

// ICU may put a narrow no-break space before am/pm; compare after normalising whitespace.
const plain = (text: string) => text.replace(/[  ]/g, " ");

describe("formatMoney", () => {
  it.each([
    ["1234.5", "₹1,234.50"],
    ["123456.5", "₹1,23,456.50"],
    ["0", "₹0.00"],
    ["99.99", "₹99.99"],
    ["10000000", "₹1,00,00,000.00"],
  ])("formats %s as %s", (input, expected) => {
    expect(plain(formatMoney(input))).toBe(expected);
  });

  it("returns an empty string for something that is not a number", () => {
    expect(formatMoney("")).toBe("");
    expect(formatMoney("abc")).toBe("");
  });
});

describe("formatQty", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1,000"],
    [120000, "1,20,000"],
  ])("formats %d as %s", (input, expected) => {
    expect(formatQty(input)).toBe(expected);
  });
});

describe("formatDateTime", () => {
  it("shows India time with a lower-case am/pm", () => {
    expect(plain(formatDateTime("2026-12-09T11:00:00Z"))).toBe("9 Dec 2026, 4:30 pm");
    expect(plain(formatDateTime("2026-12-09T03:05:00Z"))).toBe("9 Dec 2026, 8:35 am");
  });

  it("uses the Asia/Kolkata calendar day, not the UTC day", () => {
    // 20:00 UTC on 31 Dec is already 1:30 am on 1 Jan in India.
    expect(plain(formatDateTime("2026-12-31T20:00:00Z"))).toBe("1 Jan 2027, 1:30 am");
  });

  it("always writes the month as a three-letter name", () => {
    expect(plain(formatDateTime("2026-09-15T06:30:00Z"))).toBe("15 Sep 2026, 12:00 pm");
  });

  it("returns a dash for an invalid date", () => {
    expect(formatDateTime("not a date")).toBe("—");
  });
});

describe("parseMoneyInput", () => {
  it.each([
    ["₹1,234.50", "1234.50"],
    ["1234.5", "1234.50"],
    ["1234", "1234.00"],
    [" 12 ", "12.00"],
    ["₹ 1,23,456", "123456.00"],
    ["007.5", "7.50"],
    ["0.5", "0.50"],
    ["0", "0.00"],
  ])("normalises %j to %j", (input, expected) => {
    expect(parseMoneyInput(input)).toBe(expected);
  });

  it.each(["12.345", "abc", "", "-5", "12.", ".5", "1e5", "12345678901", "1,2,3.4.5"])(
    "rejects %j",
    (input) => {
      expect(parseMoneyInput(input)).toBeNull();
    },
  );
});

describe("formatGst", () => {
  it.each([
    ["18.00", "18%"],
    ["5.50", "5.5%"],
    ["12.25", "12.25%"],
    ["0.00", "0%"],
    ["28", "28%"],
    ["0", "0%"],
  ])("formats %s as %s", (input, expected) => {
    expect(formatGst(input)).toBe(expected);
  });

  it("returns an empty string for something that is not a rate", () => {
    expect(formatGst("")).toBe("");
    expect(formatGst("abc")).toBe("");
  });
});

describe("parseGstInput", () => {
  it.each([
    ["18", "18.00"],
    ["5", "5.00"],
    ["5.5", "5.50"],
    ["12.25", "12.25"],
    ["0", "0.00"],
    ["05", "5.00"],
    ["40", "40.00"],
    ["40.00", "40.00"],
    [" 18% ", "18.00"],
  ])("reads %s as %s", (input, expected) => {
    expect(parseGstInput(input)).toBe(expected);
  });

  it.each(["", "41", "40.01", "99", "100", "-1", "1.234", "abc", "1,5", ".5", "5."])(
    "rejects %j",
    (input) => {
      expect(parseGstInput(input)).toBeNull();
    },
  );
});
