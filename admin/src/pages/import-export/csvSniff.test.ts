import { describe, expect, it } from "vitest";
import { readFirstLine, sniffDelimiter } from "./csvSniff";

describe("sniffDelimiter", () => {
  it("calls a line with commas a comma file", () => {
    expect(sniffDelimiter("sku,name,price")).toBe("comma");
  });

  it("calls a line with semicolons and no commas a semicolon file", () => {
    expect(sniffDelimiter("sku;name;price")).toBe("semicolon");
  });

  it("calls a line with tabs and no commas a tab file", () => {
    expect(sniffDelimiter("sku\tname\tprice")).toBe("tab");
  });

  it("trusts a comma even when a semicolon is also there", () => {
    expect(sniffDelimiter("sku,name;with semicolon")).toBe("comma");
  });

  it("leaves a line with no separator at all to the server", () => {
    expect(sniffDelimiter("sku")).toBe("comma");
  });
});

describe("readFirstLine", () => {
  it("returns only the first line", async () => {
    const file = new File(["sku,name\r\nA1,Atta\r\n"], "products.csv");
    expect(await readFirstLine(file)).toBe("sku,name");
  });

  it("strips a byte order mark", async () => {
    const file = new File(["﻿sku;name\nA1;Atta\n"], "products.csv");
    expect(await readFirstLine(file)).toBe("sku;name");
  });

  it("handles a file with a single line and no line break", async () => {
    expect(await readFirstLine(new File(["sku,name"], "products.csv"))).toBe("sku,name");
  });

  it("returns an empty string for an empty file", async () => {
    expect(await readFirstLine(new File([], "products.csv"))).toBe("");
  });

  it("reads at most the first 64 KB", async () => {
    const file = new File(["a".repeat(200 * 1024)], "products.csv");
    const line = await readFirstLine(file);
    expect(line.length).toBe(64 * 1024);
  });
});
