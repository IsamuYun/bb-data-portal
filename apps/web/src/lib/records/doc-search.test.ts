import { describe, expect, it } from "vitest";
import { docFieldLabel, docTerm, likePattern } from "./doc-search";

describe("PDF full-text search helpers", () => {
  it("collapses whitespace in the term like the stored text", () => {
    expect(docTerm("  Beacon \n 787-Expanded ")).toBe("Beacon 787-Expanded");
  });
  it("matches the term literally (LIKE wildcards escaped)", () => {
    expect(likePattern("Beacon 787")).toBe("%Beacon 787%");
    expect(likePattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
  });
  it("labels the report a hit came from", () => {
    expect(docFieldLabel("gtsReport")).toBe("GTS 基因报告");
    expect(docFieldLabel("otherPdf")).toBe("otherPdf");
    expect(docFieldLabel(null)).toBe("PDF");
  });
});
