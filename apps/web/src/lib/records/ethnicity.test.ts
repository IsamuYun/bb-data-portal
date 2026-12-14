import { describe, expect, it } from "vitest";
import { ethnicityTags } from "./ethnicity";

describe("ethnicityTags", () => {
  it("tags Jewish ancestry from the answer or the parents' origin, not from a denial", () => {
    expect(ethnicityTags({ jewishAncestry: "Yes" })).toEqual(["jewish"]);
    expect(ethnicityTags({ ethnicOrigin: "Ukrainian (Jewish)/Polish (Jewish)" })).toEqual(["jewish"]);
    expect(ethnicityTags({ jewishAncestry: "No", ethnicOrigin: "German (non-Jewish)" })).toEqual([]);
  });

  it("separates pure East Asian origin from mixed", () => {
    expect(ethnicityTags({ ancestry: ["Chinese", "Korean"] })).toEqual(["eastAsian"]);
    expect(ethnicityTags({ ethnicOrigin: "Taiwanese/Japanese" })).toEqual(["eastAsian"]);
    expect(ethnicityTags({ ethnicOrigin: "Chinese/English-Welsh" })).toEqual(["eastAsianMixed"]);
    expect(ethnicityTags({ ancestry: ["Korean", "French"], jewishAncestry: "Yes" })).toEqual(["jewish", "eastAsianMixed"]);
    expect(ethnicityTags({ ancestry: ["Indian"], ethnicOrigin: "Asian" })).toEqual([]);
  });
});
