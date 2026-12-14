import { describe, expect, it } from "vitest";
import type { FormPage, TextItem } from "@/lib/donor-profile/form";
import { familyDiagnosisNames, medicalLeftovers, numberedLines, shownGpa, zhDonorHistory, zhClause, zhFamily, zhHealth, zhRelation, zhRisk } from "@/lib/profile/zh";
import { parseChecklist, parseFamilyTable, parseHealth, parseRiskTopics } from "./parse";
import { parseMedicalHeader } from "./profile";

// Text as unpdf extracts it from cryobank Medical Profiles (CCB-FORM-0543), trimmed.
const TEXT = `Generate Life Sciences Proprietary document. Unauthorized use or distribution without prior Generate consent is prohibited.
MC# CCB-FORM-0543 REV: 01 Page 1 of 4
Donor 21383
Medical Profile
PERSONAL HEALTH HISTORY SUMMARY
CONSULTATION DATE DONOR’S YEAR OF BIRTH
08/21/2024 1997
Does the donor have any allergies? Yes
CURRENT AGE OR AGE AT DEATH (d.)
DONOR MOTHER FATHER MATERNAL
GRANDMOTHER
MATERNAL
GRANDFATHER
PATERNAL
GRANDMOTHER
PATERNAL
GRANDFATHER
27 54 63 d. 77 d. 83 99 d. 82
FAMILY MEMBER DIAGNOSIS HEALTH DETAILS
As part of the donor screening process, a donor applicant completes a family history screening form
Alcoholism/Drug abuse Heart attack prior to age 50`;

describe("medical profile parsing", () => {
  it("reads consultation date and year of birth", () => {
    expect(parseMedicalHeader(TEXT)).toEqual({ birthYear: "1997", medicalConsultDate: "2024-08-21" });
  });

  it("reads each health answer up to the next question", () => {
    const h = parseHealth(
      "Has the donor ever had surgery? Yes Procedures/indications and age(s), if applicable: Wisdom teeth removal at age 16 If applicable, was general anesthesia used? Yes Anesthesia-related complications, if applicable: None ALLERGIES Does the donor have any allergies? No If yes, please describe: N/A Does the donor have any food intolerances? No If yes, please describe (e.g. lactose, gluten): N/A GENETIC FAMILY HISTORY SUMMARY",
    );
    expect(h).toEqual({ surgery: "Yes", procedures: "Wisdom teeth removal at age 16", anesthesia: "Yes", anesthesiaComplications: "None", allergies: "No", allergyDetails: null, foodIntolerance: "No", foodDetails: null });
  });

  it("shows only the parents and the grandparents in the family history", () => {
    const row = (relation: string, diagnosis = "Asthma") => ({ relation, diagnosis, details: "" });
    const zh = zhFamily(
      [row("DONOR"), row("MOTHER"), row("FATHER (age 62)"), row("MATERNAL GRANDFATHER"), row("PATERNAL GRANDMOTHER (d. 85)"), row("BROTHER"), row("MATERNAL AUNT"), row("PATERNAL UNCLE"), row("PATERNAL MALE COUSIN (B. 1994)"), row("MATERNAL COUSIN, FEMALE", "None"), row("SON"), row("MATERNAL GREAT-GRANDMOTHER"), row("PATERNAL HALF-SISTER")],
      (d) => d,
      (p) => p,
    );
    expect(zh.map((f) => f.relation)).toEqual(["母亲", "父亲", "外祖父", "祖母"]);
    // The donor's own rows are worded for the personal health record instead.
    expect(zhDonorHistory([row("DONOR"), row("DONOR", "Eczema"), row("MOTHER")], (d) => d, (p) => p)).toBe("Asthma；Eczema。");
    expect(zhDonorHistory([row("DONOR", "None"), row("MOTHER")], (d) => d, (p) => p)).toBe("");
    expect(zhDonorHistory([row("DONOR", "None.")], (d) => d, (p) => p)).toBe("");
    expect(zhDonorHistory([{ relation: "DONOR", diagnosis: "", details: "DONOR None" }], (d) => d, (p) => p)).toBe("");
  });

  it("puts a numbered surgery list one item per line, in order, without mistaking a count for a marker", () => {
    expect(numberedLines("1) 20岁时右侧髋关节置换。2) 24岁时拔除智齿")).toBe("1) 20岁时右侧髋关节置换。\n2) 24岁时拔除智齿。");
    expect(numberedLines("1) 17岁时拔除智齿 (3)；2) 14岁时拔除前磨牙 (3)")).toBe("1) 17岁时拔除智齿 (3)。\n2) 14岁时拔除前磨牙 (3)。");
    expect(numberedLines("(1) 19岁阑尾切除 (2) 18岁拔除智齿")).toBe("(1) 19岁阑尾切除。\n(2) 18岁拔除智齿。");
    expect(numberedLines("1. 8岁疝修补，2. 23岁鼻中隔矫正，3. 2.5岁时住院")).toBe("1. 8岁疝修补。\n2. 23岁鼻中隔矫正。\n3. 2.5岁时住院。");
    expect(numberedLines("1) 花粉过敏；鼻塞。2）灰尘过敏")).toBe("1) 花粉过敏；鼻塞。\n2）灰尘过敏。");
    expect(numberedLines("1) 15岁时拔除智齿")).toBe("1) 15岁时拔除智齿");
    expect(numberedLines("20岁时拔除智齿 2 颗")).toBe("20岁时拔除智齿 2 颗");
    const h = zhHealth({ surgery: "Yes", procedures: "1) Appendectomy at age eight. 2) Wisdom teeth extraction", anesthesia: "Yes", anesthesiaComplications: "None" } as never, (p) => p);
    expect(h[0].text).toBe("1) Appendectomy at age eight。\n2) Wisdom teeth extraction。\n曾使用全身麻醉；无麻醉相关并发症。");
  });

  it("keeps a dot-numbered surgery list whole and reads a bare No as no anaesthesia complications", () => {
    const h = zhHealth({ surgery: "Yes", procedures: "1. Hernia repair at age 8, 2. Septum repair at age 23", anesthesia: "Yes", anesthesiaComplications: "No" } as never, (p) => p);
    expect(h[0].text).toBe("1) Hernia repair at age 8。\n2) Septum repair at age 23。\n曾使用全身麻醉；无麻醉相关并发症。");
  });

  it("puts numbered allergies and food intolerances one per line too", () => {
    const h = zhHealth({ allergies: "Yes", allergyDetails: "1) Sulfa causes hives; treats with avoidance. 2) Pollen causes runny nose.", foodIntolerance: "Yes", foodDetails: "Lactose" } as never, (p) => p);
    expect(h.find((x) => x.label === "过敏记录")?.text).toBe("1) Sulfa causes hives；treats with avoidance。\n2) Pollen causes runny nose。");
    expect(h.find((x) => x.label === "食物不耐受")?.text).toBe("Lactose。");
  });

  it("prints a GPA only at 3.5 or above on the 4-point scale", () => {
    expect(["3.5", "3.75", "4", "4.0+", "4.3"].map(shownGpa)).toEqual([true, true, true, true, true]);
    expect(["3.4", "3.0", "92", "87%", "7.4", "Pass", "89/100", "", undefined].map(shownGpa)).toEqual(Array(9).fill(false));
  });


  it("cuts the family table along its ruling lines, carrying a relative over to the next page", () => {
    const t = (x: number, y: number, str: string): TextItem => ({ str, x, y, w: str.length * 5, h: 9 });
    const rule = (x0: number, x1: number, y: number) => ({ x0, x1, y0: y, y1: y + 0.6 });
    const cells = (y: number) => [rule(72, 167, y), rule(168, 251, y), rule(252, 549, y)];
    const page1: FormPage = {
      items: [t(78, 326, "FAMILY MEMBER"), t(173, 326, "DIAGNOSIS"), t(257, 326, "HEALTH DETAILS (age at diagnosis, treatment, etc.)"),
        t(78, 297, "DONOR"), t(173, 297, "NONE"),
        t(78, 194, "MATERNAL"), t(78, 181, "GRANDFATHER"), t(173, 190, "Diabetes Type II"), t(257, 194, "Diagnosed in his 60s; treatment"), t(257, 187, "unknown."),
        t(173, 160, "Deceased"), t(257, 160, "Died in his 70-80s; cause unknown."),
        t(78, 120, "PATERNAL"), t(78, 110, "GRANDMOTHER"), t(173, 115, "Alzheimer’s"), t(173, 106, "Disease"), t(257, 112, "Diagnosed in her 70s; no treatment.")],
      paths: [...cells(318), ...cells(282), rule(168, 251, 172), rule(252, 549, 172), ...cells(148), ...cells(95)],
    };
    const page2: FormPage = {
      items: [t(37, 746, "Donor 19161"), t(173, 650, "Deceased"), t(257, 650, "Died in her 80s; cause of death unknown."), t(274, 394, "RISK ASSESSMENT")],
      paths: [...cells(678), ...cells(630), rule(72, 549, 410)],
    };
    const rows = parseFamilyTable([page1, page2]);
    expect(rows).toEqual([
      { relation: "DONOR", diagnosis: "NONE", details: "" },
      { relation: "MATERNAL GRANDFATHER", diagnosis: "Diabetes Type II", details: "Diagnosed in his 60s; treatment unknown." },
      { relation: "MATERNAL GRANDFATHER", diagnosis: "Deceased", details: "Died in his 70-80s; cause unknown." },
      { relation: "PATERNAL GRANDMOTHER", diagnosis: "Alzheimer’s Disease", details: "Diagnosed in her 70s; no treatment." },
      { relation: "PATERNAL GRANDMOTHER", diagnosis: "Deceased", details: "Died in her 80s; cause of death unknown." },
    ]);
    expect(familyDiagnosisNames(rows)).toEqual(["Diabetes Type II", "Alzheimer’s Disease"]);
    const zh = zhFamily(rows, (d) => ({ "Diabetes Type II": "2型糖尿病", "Alzheimer’s Disease": "阿尔茨海默病" })[d] ?? d, (p) => p);
    expect(zh).toEqual([
      { relation: "外祖父", text: "2型糖尿病：60多岁确诊；治疗情况不详；70至80多岁去世；死因不详。" },
      { relation: "祖母", text: "阿尔茨海默病：70多岁确诊；未治疗；80多岁去世；死因不详。" },
    ]);
  });

  it("puts the heading's age note in the text, and says nothing twice for a deceased relative", () => {
    const zh = zhFamily(
      [
        { relation: "MATERNAL GRANDFATHER (d. 85)", diagnosis: "Renal failure", details: "Diagnosed at age 84; Dialysis" },
        { relation: "MATERNAL GRANDFATHER (d. 85)", diagnosis: "Deceased", details: "Died at age 85; Kidney Disease - Dialysis" },
        { relation: "MATERNAL GRANDMOTHER (d. 84)", diagnosis: "Lung Cancer", details: "Diagnosed at age 84; Chemotherapy" },
        { relation: "MATERNAL GRANDMOTHER (d. 84)", diagnosis: "Deceased", details: "Died at age 84; Lung Cancer - Chemotherapy" },
        { relation: "PATERNAL GRANDFATHER (d. 90)", diagnosis: "Deceased", details: "Died at age 90; Heart attack" },
        // the source lists the death first: the text still goes illness, then death
        { relation: "MATERNAL AUNT (d. 70)", diagnosis: "Deceased", details: "Died at age 70; Stroke" },
        { relation: "MATERNAL AUNT (d. 70)", diagnosis: "Lung Cancer", details: "Diagnosed at age 64" },
        { relation: "PATERNAL GRANDMOTHER (d. 92)", diagnosis: "Deceased", details: "Died at age 92" },
        // an age that differs from the heading is information, not a repeat
        { relation: "PATERNAL UNCLE (d. age 62)", diagnosis: "Deceased", details: "Died at age 61; Stroke" },
        { relation: "MOTHER (age 60)", diagnosis: "Lung Cancer", details: "Diagnosed at age 55" },
        { relation: "FATHER (age 62)", diagnosis: "None", details: "" },
        // a fuller clause already gives the age at death
        { relation: "PATERNAL UNCLE (d. 50)", diagnosis: "Heart attack", details: "Diagnosed and fatal at age 50" },
        // a small bare number only tells two relatives apart
        { relation: "MATERNAL AUNT (2)", diagnosis: "None", details: "" },
      ],
      (d) => ({ "Renal failure": "肾衰竭", "Lung Cancer": "肺癌" })[d] ?? d,
      (p) => ({ Dialysis: "透析", Chemotherapy: "化疗", "Kidney Disease - Dialysis": "肾脏疾病 - 透析", "Heart attack": "心脏病发作", Stroke: "中风" })[p] ?? p,
    );
    expect(zh).toEqual([
      { relation: "外祖父", text: "肾衰竭：84岁确诊；透析；85岁去世；死因：肾脏疾病 - 透析。" },
      { relation: "外祖母", text: "肺癌：84岁确诊；化疗；84岁去世。" },
      { relation: "祖父", text: "90岁去世；死因：心脏病发作。" },
      { relation: "祖母", text: "92岁去世。" },
      { relation: "母亲", text: "现年60岁；肺癌：55岁确诊。" },
      { relation: "父亲", text: "现年62岁；未报告显著疾病。" },
    ]);
  });

  it("reads the older checklist form: ✓ columns become relatives, comments attach to the nearest row", () => {
    const t = (x: number, y: number, str: string, w = str.length * 4.5): TextItem => ({ str, x, y, w, h: 9 });
    const page: FormPage = {
      items: [
        // family-size table on page 1 uses the same labels; it must not be taken for the checklist header
        t(301, 460, "F"), t(343, 460, "MGM"), t(373, 460, "MGF"), t(401, 460, "PGM"), t(431, 460, "PGF"),
        t(72, 484, "Medical Problem"), t(181, 484, "You Mother Father ", 76), t(625, 484, "CCB Genetic Counselor Comments"), t(584, 491, "No"),
        t(272, 469, "F"), t(292, 469, "M"), t(309, 469, "MGM MGF PGM PGF Mat Pat Mat Pat", 175), t(503, 469, "F"), t(523, 469, "M"), t(545, 469, "F"), t(565, 469, "M"),
        t(44, 439, "a."), t(57, 439, "Arthritis"), t(585, 439, "✓"),
        t(44, 419, "b."), t(57, 419, "Cataracts"), t(341, 419, "✓"), t(603, 425, "Diagnosed at age 82; treated with surgery; no known"), t(603, 413, "contributing factors."),
        t(44, 399, "c."), t(57, 399, "Gall stones"), t(409, 399, "✓"), t(603, 399, "(b. 1967) diagnosed at age 45."),
        t(722, 21, "Medical History Page 11 of 12"),
      ],
      paths: [],
    };
    expect(parseChecklist([page])).toEqual([
      { relation: "MATERNAL GRANDFATHER", diagnosis: "Cataracts", details: "Diagnosed at age 82; treated with surgery; no known contributing factors." },
      { relation: "MATERNAL AUNT (b. 1967)", diagnosis: "Gall stones", details: "Diagnosed at age 45." },
    ]);
  });

  it("reads revision 0.0 of the checklist, whose header prints 'MotherFather' without a space", () => {
    const t = (x: number, y: number, str: string, w = str.length * 4.5): TextItem => ({ str, x, y, w, h: 9 });
    const page: FormPage = {
      items: [
        t(70, 405, "Medical Problem"), t(177, 405, "You MotherFather", 72), t(648, 405, "CCB Genetic Counselor Comments"), t(630, 412, "No"), t(627, 397, "one "),
        t(266, 390, "F"), t(291, 390, "M"), t(310, 390, "MGM MGF PGM PGF", 100), t(419, 390, "Mat"), t(446, 390, "Pat"), t(472, 390, "Mat"), t(499, 390, "Pat"), t(530, 390, "F"), t(555, 390, "M"), t(583, 390, "F"), t(608, 390, "M"),
        t(41, 360, "a."), t(55, 360, "Aneurysm"), t(630, 360, "✓"),
        t(42, 345, "b."), t(55, 345, "Gout"), t(233, 345, "✓"), t(649, 345, "Diagnosed in his 50s."),
        // wrapped name with the letter on the middle line; two comment blocks only 12.6pt apart
        t(55, 331, "Blocked arteries/bypass"), t(42, 325, "c."), t(55, 319, "surgery"), t(343, 325, "✓"), t(649, 331.6, "MGF had bypass"), t(649, 319.6, "surgery at 70."),
        t(41, 305, "d."), t(55, 305, "Stroke"), t(501, 305, "✓"), t(649, 307, "Uncle at 80."),
      ],
      paths: [],
    };
    expect(parseChecklist([page])).toEqual([
      { relation: "FATHER", diagnosis: "Gout", details: "Diagnosed in his 50s." },
      { relation: "MATERNAL GRANDFATHER", diagnosis: "Blocked arteries/bypass surgery", details: "MGF had bypass surgery at 70." },
      { relation: "PATERNAL UNCLE", diagnosis: "Stroke", details: "Uncle at 80." },
    ]);
  });

  it("picks the risk headings only", () => {
    const text = "reported, other than the risks specified below:\nDonor’s history of allergies\nAllergies are usually multifactorial conditions involving both familial and environmental factors. Based on the\nrisk; however, a specific risk is unknown (PMID: 25459575).\nFamily history of dyslexia\nLearning disorders, such as dyslexia, are common.\nProspective recipients are encouraged";
    expect(parseRiskTopics(text)).toEqual(["Donor’s history of allergies", "Family history of dyslexia"]);
    expect(parseRiskTopics("There is no evidence of an increased risk for any health problems.")).toEqual([]);
    expect(zhRisk([])).toEqual(["未发现高于一般人群的特定风险。"]);
  });
});

describe("Chinese wording rules", () => {
  it("translates the common clauses and leaves the rest to the dictionary", () => {
    expect(zhClause("Diagnosed at about age 72")).toBe("约72岁确诊");
    expect(zhClause("contributing factors may have included age.")).toBe("诱因可能包括年龄");
    expect(zhClause("treats with over the counter medication as needed")).toBe("按需使用非处方药");
    expect(zhClause("Died in his 50s due to an unknown cause")).toBe("50多岁去世，死因不详");
    expect(zhClause("Diagnosed in childhood, specific age is unknown")).toBe("童年时确诊，具体年龄不详");
    expect(zhClause("resolved within about 1 year")).toBe("约1年内痊愈");
    expect(zhClause("Wisdom teeth removal at age 16")).toBeNull();
    const h = { surgery: "Yes", procedures: "Wisdom teeth removal at age 16", anesthesia: "Yes", anesthesiaComplications: "None", allergies: "No", allergyDetails: null, foodIntolerance: "No", foodDetails: null };
    expect(medicalLeftovers(h, [])).toEqual(["Wisdom teeth removal at age 16"]);
    expect(zhHealth(h, (p) => (p === "Wisdom teeth removal at age 16" ? "16岁拔除智齿" : p))).toEqual([
      { label: "手术记录", text: "16岁拔除智齿；曾使用全身麻醉；无麻醉相关并发症。" },
      { label: "过敏记录", text: "无过敏史。" },
      { label: "食物不耐受", text: "无食物不耐受。" },
    ]);
  });

  it("names relatives with their notes", () => {
    expect(zhRelation("PATERNAL MALE COUSIN (B. 1994)")).toBe("父系男性表亲（1994年出生）");
    expect(zhRelation("MATERNAL UNCLE (d. 30s)")).toBe("舅舅（30多岁去世）");
    expect(zhRelation("MATERNAL AUNT (age 68)")).toBe("姨母（68岁）");
    expect(zhRelation("STEPFATHER")).toBe("STEPFATHER");
    expect(zhRelation("MALE MATERNAL FIRST COUSIN (age 27)")).toBe("母系男性表亲（27岁）");
    expect(zhRelation("MATERNAL COUSIN, FEMALE")).toBe("母系女性表亲");
    expect(zhRelation("PATERNAL UNCLE #2 (d. at age 70)")).toBe("叔伯（70岁去世）");
    expect(zhRelation("MATERNAL UNCLE, FULL (d. 64)")).toBe("舅舅（64岁去世）");
    // unknown wording keeps its English name, but the note is still read
    expect(zhRelation("PATERNAL HALF AUNT (age 42)")).toBe("PATERNAL HALF AUNT（42岁）");
  });
});
