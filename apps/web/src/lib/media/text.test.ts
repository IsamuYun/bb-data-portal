import { describe, expect, it } from "vitest";
import React from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { pdfPlainText } from "./text";

describe("pdfPlainText", () => {
  it("reads every page of a PDF, whitespace collapsed", async () => {
    const page = (...lines: string[]) => React.createElement(Page, { size: "A4" }, ...lines.map((l, i) => React.createElement(Text, { key: i }, l)));
    const doc = React.createElement(
      Document,
      null,
      page("GENES TESTED: Beacon 787-Expanded Carrier Screening Panel", "(Without X-linked Disorders)"),
      page("This analysis was run using the Beacon 787-Expanded", "Carrier Screening Panel gene list."),
    );
    const text = await pdfPlainText(new Uint8Array(await renderToBuffer(doc)));
    expect(text).toContain("Beacon 787-Expanded Carrier Screening Panel (Without X-linked Disorders)");
    expect(text).toContain("This analysis was run using the Beacon 787-Expanded Carrier Screening Panel gene list.");
    expect(text).not.toMatch(/\s{2}|\n/);
  });
});
