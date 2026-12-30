import { describe, expect, it } from "vitest";
import { allowsDownload, parseReport, statusLabel } from "./status";

describe("status rules", () => {
  it("offers download only for the two PASS statuses", () => {
    expect(allowsDownload("PASS")).toBe(true);
    expect(allowsDownload("PASS_WITH_WARNINGS")).toBe(true);
    expect(allowsDownload("FAIL")).toBe(false);
    expect(allowsDownload("ERROR")).toBe(false);
    expect(allowsDownload(null)).toBe(false);
  });

  it("never uses the words anonymous or safe", () => {
    for (const s of ["PASS", "PASS_WITH_WARNINGS", "FAIL", "ERROR", null] as const) {
      expect(statusLabel(s).toLowerCase()).not.toMatch(/anonymous|\bsafe\b/);
    }
  });

  it("turns malformed engine output into ERROR", () => {
    expect(parseReport("not json", "a.jpg", 3).status).toBe("ERROR");
    expect(parseReport('{"file_type":"jpeg"}', "a.jpg", 3).status).toBe("ERROR");
    expect(parseReport("null", "a.jpg", 3).status).toBe("ERROR");
  });

  it("accepts a well-formed report", () => {
    const json = JSON.stringify({
      file_name: "a.pdf", file_type: "pdf", size: 9, before: [], after: [],
      status: null, warnings: [], errors: [],
    });
    expect(parseReport(json, "a.pdf", 9).file_type).toBe("pdf");
  });
});
