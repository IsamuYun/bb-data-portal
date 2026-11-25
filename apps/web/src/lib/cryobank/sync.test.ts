import { describe, expect, it } from "vitest";
import { idKey, planSync, vialsFromCatalogue, type Catalogue, type ExistingRecord } from "./sync";

const donor = (donorNo: string, qty = 5, distributionType = "Individual") => ({
  donorNo,
  distributionType,
  vials: distributionType === "Individual" ? [{ description: "IUI", quantity: qty, unitPrice: 2397 }] : [],
});
const rec = (externalId: string, availability = "available"): ExistingRecord => ({ id: `r-${externalId}`, externalId, availability });

const cat: Catalogue = {
  individual: [donor("23193"), donor("22280"), donor("701"), donor("20608")],
  batch: [donor("22402", 0, "Batch"), donor("20608", 0, "Batch")],
};
const existing = [rec("20608"), rec("00701"), rec("17531"), rec("19069", "sold_out"), rec("22405", "delisted"), rec("18497", "unknown")];

describe("planSync", () => {
  it("splits the catalogue into new donors, stock updates and re-checks", () => {
    const p = planSync(cat, existing);
    expect(p.create.map((d) => d.donorNo)).toEqual(["23193", "22280"]);
    expect(p.stock.map((s) => s.record.externalId)).toEqual(["00701", "20608"]);
    expect(p.recheck.map((r) => r.externalId)).toEqual(["17531", "18497"]);
    expect(p.known.map((r) => r.externalId)).toEqual(["19069", "22405"]);
  });

  it("collects batch-only donors only when asked, without duplicating listed ones", () => {
    expect(planSync(cat, existing, { includeBatch: true }).create.map((d) => d.donorNo)).toEqual(["23193", "22280", "22402"]);
  });

  it("caps every list with limit (trial run)", () => {
    const p = planSync(cat, existing, { limit: 1 });
    expect([p.create.length, p.stock.length, p.recheck.length]).toEqual([1, 1, 1]);
  });
});

describe("vialsFromCatalogue", () => {
  it("maps catalogue vials to the profile page's purchaseVials shape", () => {
    expect(vialsFromCatalogue(donor("1", 4))).toEqual({ purchaseVials: [{ type: "IUI", price: "$2,397 per vial", available: "4" }], vialStock: "in_stock" });
    expect(vialsFromCatalogue(donor("1", 0)).vialStock).toBe("sold_out");
  });
});

it("idKey ignores leading zeros", () => {
  expect(idKey("00701")).toBe("701");
  expect(idKey("0")).toBe("0");
});
