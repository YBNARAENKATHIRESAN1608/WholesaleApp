import { describe, expect, it } from "vitest";
import { sameVersion } from "./version";

describe("sameVersion", () => {
  it("matches the same instant written two ways", () => {
    expect(sameVersion("2026-12-09T11:00:00Z", "2026-12-09T11:00:00Z")).toBe(true);
    expect(sameVersion("2026-12-09T11:00:00.123456+00:00", "2026-12-09T16:30:00.123456+05:30")).toBe(true);
    expect(sameVersion("2026-12-09T11:00:00Z", "2026-12-09T11:00:00.000000+00:00")).toBe(true);
  });

  it("tells apart versions a microsecond apart, and missing ones", () => {
    expect(sameVersion("2026-12-09T11:00:00.123456Z", "2026-12-09T11:00:00.123457Z")).toBe(false);
    expect(sameVersion("2026-12-09T11:00:00Z", "2026-12-09T12:00:00Z")).toBe(false);
    expect(sameVersion(null, "2026-12-09T11:00:00Z")).toBe(false);
    expect(sameVersion("nonsense", "nonsense!")).toBe(false);
  });
});
