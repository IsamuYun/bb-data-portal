import type { Questionnaire } from "@/lib/donor-profile/questionnaire";
import type { FamilyRow, HealthRecord } from "@/lib/medical/parse";

/**
 * Chinese wording for the parsed Medical Profile and questionnaire, by rules instead of a model. The forms use a
 * small, repetitive vocabulary ("Diagnosed in his 60s; treatment unknown; no known contributing factors."), so most
 * clauses are translated here. Clauses no rule covers are collected (`medicalLeftovers`) into the `medicalPhrases`
 * field, which the dictionary translates (and learns, so each phrase is paid for at most once).
 */

export type Translate = (en: string) => string;

/** Drop trailing sentence punctuation so pieces can be joined with "；" and closed with one "。". */
export const tidy = (s: string) => s.trim().replace(/[\s。.;；!！,，、:：]+$/u, "");

/** House wording for terms the machine translation renders differently (Human Factors → 人体工学, not 人因). */
// Only before 工程/心理/学/设计, so a sentence like "某人因病去世" is left alone.
const PREFERRED_TERMS: [RegExp, string][] = [
  [/人因(?=工程|心理|学|设计)/g, "人体工学"],
  // Production Assistant: the trade's own name for the same entry-level role, not a higher rank.
  [/^制作助理[（(]活动[)）]$/g, "活动制作执行"],
  [/^制作助理$/g, "制作执行"],
];
export const preferTerms = (s: string) => PREFERRED_TERMS.reduce((out, [re, to]) => out.replace(re, to), s);

// Also a pointer into the source report ("见第12页"): it says nothing to a reader who does not hold that report.
const UNKNOWN = /未知|不详|未披露|未提供|不清楚|不明(?!显)|不确定|见第\s*\d+\s*页|\bunknown\b|\bnot known\b|\bunsure\b|\bsee page\b/i;
/** A label whose statement was dropped says nothing on its own ("死因：不详" → gone), unlike a diagnosis name. */
const BARE_LABEL = /^(死因|诱因|促成因素|治疗|治疗情况|麻醉并发症|原因)$/;

/**
 * The profile never prints that something is unknown: such statements are removed and the rest of the sentence stays.
 * "肺癌：确诊年龄不详；化疗；死因不详。" → "肺癌：化疗。"; "未知类型的皮肤癌" → "皮肤癌"; "因自然/未知原因去世" → "因自然原因去世".
 * A text left with nothing comes back empty.
 */
export function dropUnknowns(text: string): string {
  const line = (l: string) => {
    const cleaned = l
      .replace(/[（(][^（()）]*(?:未知|不详|不明(?!显)|不清楚|不确定|unknown)[^（()）]*[)）]/gi, "")
      .replace(/未知类型的|类型(?:未知|不详|不明)的?/g, "")
      .replace(/\/(?:未知|不明)|(?:未知|不明)\//g, "")
      .replace(/因(?:未知|不明)原因/g, "");
    const kept = cleaned
      .split(/[；;]/)
      .map((clause) => {
        const at = clause.search(/[：:]/);
        const head = at > 0 ? clause.slice(0, at).trim() : "";
        const body = (at > 0 ? clause.slice(at + 1) : clause)
          .split(/[，,]/)
          .map((part) => part.trim())
          .filter((part) => part && !UNKNOWN.test(part))
          .join("，");
        if (head && UNKNOWN.test(head)) return body;
        if (!head) return body;
        return body ? `${head}：${body}` : BARE_LABEL.test(head) ? "" : head;
      })
      .map((c) => tidy(c))
      .filter(Boolean);
    return kept.length ? `${kept.join("；")}${/[。.]\s*$/.test(l) ? "。" : ""}` : "";
  };
  return text.split("\n").map(line).filter(Boolean).join("\n");
}

/** How a numbered list writes item `n`: "2)" / "2）", "(2)" / "（2）", or "2." / "2、". A list keeps to one style throughout. */
const MARKERS: ((n: number) => string)[] = [(n) => `(?<![\\d(（.])${n}[)）]`, (n) => `[(（]${n}[)）]`, (n) => `(?<![\\d.])${n}[.、](?!\\d)`];

/** Where item `n` starts in `text` at or after `from`, in the given style; -1 if absent. */
function markerAt(text: string, style: (n: number) => string, n: number, from: number): number {
  const re = new RegExp(style(n), "g");
  re.lastIndex = from;
  return re.exec(text)?.index ?? -1;
}

/**
 * A numbered list written as one run ("1) …。2) …") with each item on its own line, every line closed with "。".
 * Only a text that opens with item 1 and goes on to item 2 counts; items are found in order and in the style of
 * item 1, so a count inside an item ("拔除智齿 (3)") is not taken for a marker. Anything else is returned unchanged.
 */
export function numberedLines(text: string): string {
  const style = MARKERS.find((m) => markerAt(text, m, 1, 0) === 0);
  if (!style) return text;
  const starts = [0];
  for (let n = 2; ; n++) {
    const at = markerAt(text, style, n, starts[starts.length - 1] + 1);
    if (at < 0) break;
    starts.push(at);
  }
  if (starts.length < 2) return text;
  return starts.map((at, i) => `${tidy(text.slice(at, starts[i + 1]))}。`).join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// Medical clauses

const decade = (n: string) => `${n}多岁`;
const ageRange = (s: string) => s.replace(/^(\d0)-(\d0)$/, "$1至$2").replace(/^(\d0)$/, "$1");
const ERA: Record<string, string> = { childhood: "童年时", adolescence: "青少年时期", adulthood: "成年后", infancy: "婴儿期", "early childhood": "幼年时" };
const CAUSE: Record<string, string> = {
  age: "年龄",
  smoking: "吸烟",
  alcohol: "饮酒",
  alcoholism: "酗酒",
  "alcoholism and smoking": "酗酒和吸烟",
  diet: "饮食",
  "poor diet": "饮食不良",
  obesity: "肥胖",
  diabetes: "糖尿病",
  genetics: "遗传因素",
  "family history": "家族史",
  "covid-19 infection": "新冠感染",
  stress: "压力",
  "lifestyle factors": "生活方式",
};
const TREATMENT: Record<string, string> = {
  medication: "药物治疗",
  "prescription medication": "处方药治疗",
  "over the counter medication": "非处方药治疗",
  "over the counter medication as needed": "按需使用非处方药",
  "medication as needed": "按需用药",
  surgery: "手术治疗",
  "surgery and chemotherapy": "手术及化疗",
  "surgery, chemotherapy, and radiation": "手术、化疗及放疗",
  "chemotherapy and radiation": "化疗及放疗",
  chemotherapy: "化疗",
  radiation: "放疗",
  mastectomy: "乳房切除术",
  insulin: "胰岛素治疗",
  therapy: "心理治疗",
  counseling: "心理咨询",
  "therapy and medication": "心理治疗及药物治疗",
  "supportive care": "支持性治疗",
  hospitalization: "住院治疗",
  "physical therapy": "物理治疗",
  "lifestyle changes": "调整生活方式",
  "diet and exercise": "饮食与运动调节",
  "hearing aids": "佩戴助听器",
  glasses: "佩戴眼镜",
  "an inhaler": "吸入剂治疗",
  inhaler: "吸入剂治疗",
};

const RULES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^none$/, () => "无"],
  [/^(not treated|no treatment|untreated|treatment none|no treatment needed|no treatment required)$/, () => "未治疗"],
  [/^refused treatment$/, () => "拒绝治疗"],
  [/^(treatment unknown|unknown treatment|treatment is unknown)$/, () => "治疗情况不详"],
  [/^treated$/, () => "已治疗"],
  [/^treat(?:ed|s) with (.+)$/, (m) => TREATMENT[m[1]] ?? ""],
  [/^no known contributing factors?$/, () => "无已知诱因"],
  [/^(contributing factors unknown|unknown contributing factors|contributing factors are unknown)$/, () => "诱因不详"],
  [/^contributing factors? (may )?(?:have )?(?:include[sd]?|(?:may )?be|was|were) (.+)$/, (m) => (CAUSE[m[2]] ? `诱因${m[1] ? "可能" : ""}包括${CAUSE[m[2]]}` : "")],
  [/^contributing factors? (.+)$/, (m) => (CAUSE[m[1]] ? `诱因为${CAUSE[m[1]]}` : "")],
  [/^no known prior medical conditions$/, () => "无已知既往病史"],
  [/^(cause unknown|cause of death unknown|unknown cause|cause of death is unknown)$/, () => "死因不详"],
  [/^diagnosed (?:in (?:his|her|their) )?(?:early |mid-?|late )?(\d0)s$/, (m) => `${decade(m[1])}确诊`],
  [/^diagnosed (?:in (?:his|her|their) )?(\d0-\d0)s$/, (m) => `${ageRange(m[1])}多岁确诊`],
  [/^diagnosed at (?:about |around |approximately |roughly )?age (\d+)$/, (m) => `${/about|around|approx|roughly/.test(m[0]) ? "约" : ""}${m[1]}岁确诊`],
  [/^diagnosed at age (\d+) or (\d+)$/, (m) => `${m[1]}或${m[2]}岁确诊`],
  [/^diagnosed (?:at )?(?:an )?unknown age$/, () => "确诊年龄不详"],
  [/^diagnosed at birth$/, () => "出生时确诊"],
  [/^diagnosed at or (?:soon )?after birth$/, () => "出生时或出生后不久确诊"],
  [/^diagnosed (?:in|during) (childhood|adolescence|adulthood|infancy|early childhood)$/, (m) => `${ERA[m[1]]}确诊`],
  [/^diagnosed between (\d+)-(\d+) years old$/, (m) => `${m[1]}至${m[2]}岁确诊`],
  [/^diagnosed (\d+)-(\d+) years old$/, (m) => `${m[1]}至${m[2]}岁确诊`],
  [/^diagnosed and fatal in (?:his|her|their) (\d0)s$/, (m) => `${decade(m[1])}确诊并因此去世`],
  [/^diagnosed and fatal at age (\d+)$/, (m) => `${m[1]}岁确诊并因此去世`],
  [/^onset (?:at|in) (?:about |around )?age (\d+)$/, (m) => `${/about|around/.test(m[0]) ? "约" : ""}${m[1]}岁发病`],
  [/^onset in (?:his|her|their) (\d0)s$/, (m) => `${decade(m[1])}发病`],
  [/^died (?:in (?:his|her|their) )?(\d0(?:-\d0)?)s$/, (m) => `${ageRange(m[1])}多岁去世`],
  [/^died at (?:about )?age (\d+)$/, (m) => `${m[1]}岁去世`],
  [/^died (?:in (?:his|her|their) )?(\d0)s (?:due to|of) (?:an )?unknown (?:cause|causes)$/, (m) => `${decade(m[1])}去世，死因不详`],
  [/^died at age (\d+) (?:due to|of) (?:an )?unknown (?:cause|causes)$/, (m) => `${m[1]}岁去世，死因不详`],
  [/^died due to natural causes at age (\d+)$/, (m) => `${m[1]}岁自然死亡`],
  [/^specific cause of death is unknown$/, () => "具体死因不详"],
  [/^complications fatal at age (\d+)$/, (m) => `${m[1]}岁时因并发症去世`],
  [/^onset was (?:about |around )?age (\d+)$/, (m) => `${/about|around/.test(m[0]) ? "约" : ""}${m[1]}岁发病`],
  [/^diagnosed in (childhood|adolescence|adulthood), specific age is unknown$/, (m) => `${ERA[m[1]]}确诊，具体年龄不详`],
  [/^died due to natural causes at age (\d+), specific cause of death is unknown$/, (m) => `${m[1]}岁自然死亡，具体死因不详`],
  [/^died in a (?:motor vehicle|car) accident (?:in (?:his|her|their) (\d0)s|at age (\d+))$/, (m) => `${m[1] ? decade(m[1]) : `${m[2]}岁`}时死于交通事故`],
  [/^(?:he|she|they) (?:is|are) believed to be alive$/, () => "据信仍在世"],
  [/^treated, but details are unknown(?: to the donor)?$/, () => "接受过治疗，详情不详"],
  [/^resolved within (?:about )?(\d+) (year|month|week)s?$/, (m) => `约${m[1]}${{ year: "年", month: "个月", week: "周" }[m[2]]}内痊愈`],
  [/^resolved (?:by|in) (?:the )?end of (childhood|adolescence)$/, (m) => `${m[1] === "childhood" ? "童年" : "青春期"}结束前痊愈`],
  [/^resolved in (childhood|adolescence)$/, (m) => `${m[1] === "childhood" ? "童年" : "青春期"}时痊愈`],
  [/^(?:resolved|now resolved|symptoms resolved)$/, () => "已痊愈"],
  [/^no recurrences?$/, () => "无复发"],
  [/^no symptoms since$/, () => "此后无症状"],
  [/^no long-term issues$/, () => "无长期影响"],
  [/^(?:well[- ]controlled|controlled with medication)$/, () => "控制良好"],
  [/^(?:ongoing|currently ongoing)$/, () => "目前仍在持续"],
  [/^(?:currently healthy|healthy)$/, () => "目前健康"],
];

/** Chinese for one clause, or null when no rule covers it. */
export function zhClause(en: string): string | null {
  const s = en
    .trim()
    .replace(/[.;,]+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (!s) return "";
  for (const [re, fn] of RULES) {
    const m = s.match(re);
    if (m) {
      const out = fn(m);
      if (out) return out;
    }
  }
  return null;
}

/** "a; b. C" → ["a", "b", "C"] (semicolons and sentence ends). */
export function splitClauses(text: string): string[] {
  return text
    .split(/;\s*|\.\s+(?=[A-Z])/)
    .map((c) => c.trim().replace(/\.$/, ""))
    .filter(Boolean);
}

/** Translate free medical text clause by clause; `phrase` covers what the rules do not. */
export function zhMedicalText(text: string, phrase: Translate): string {
  const parts = splitClauses(text).map((c) => tidy(zhClause(c) ?? phrase(c)));
  return parts.filter(Boolean).join("；");
}

// ---------------------------------------------------------------------------------------------------------------
// Relatives

/** Age at death as a heading note: "d. 85", "d. age 85", "d. at 85". */
const DEATH_NOTE = /^d\.?\s*(?:at\s+)?(?:age\s*)?(\d+)$/i;

const RELATIVE: [RegExp, string][] = [
  [/^DONOR$/, "本人"],
  [/^MOTHER$/, "母亲"],
  [/^FATHER$/, "父亲"],
  [/^(?:FULL )?SISTERS?$/, "姐妹"],
  [/^(?:FULL )?BROTHERS?$/, "兄弟"],
  [/^MATERNAL HALF[- ]SISTERS?$/, "同母异父姐妹"],
  [/^PATERNAL HALF[- ]SISTERS?$/, "同父异母姐妹"],
  [/^MATERNAL HALF[- ]BROTHERS?$/, "同母异父兄弟"],
  [/^PATERNAL HALF[- ]BROTHERS?$/, "同父异母兄弟"],
  [/^HALF[- ]SISTERS?$/, "同父异母或同母异父姐妹"],
  [/^HALF[- ]BROTHERS?$/, "同父异母或同母异父兄弟"],
  [/^SONS?$/, "儿子"],
  [/^DAUGHTERS?$/, "女儿"],
  [/^CHILDREN$/, "子女"],
  [/^NIECES?$/, "侄女/外甥女"],
  [/^NEPHEWS?$/, "侄子/外甥"],
  [/^MATERNAL GRANDMOTHER$/, "外祖母"],
  [/^MATERNAL GRANDFATHER$/, "外祖父"],
  [/^PATERNAL GRANDMOTHER$/, "祖母"],
  [/^PATERNAL GRANDFATHER$/, "祖父"],
  [/^MATERNAL GREAT[- ]GRANDMOTHER$/, "外曾祖母"],
  [/^MATERNAL GREAT[- ]GRANDFATHER$/, "外曾祖父"],
  [/^PATERNAL GREAT[- ]GRANDMOTHER$/, "曾祖母"],
  [/^PATERNAL GREAT[- ]GRANDFATHER$/, "曾祖父"],
  [/^MATERNAL AUNTS?$/, "姨母"],
  [/^MATERNAL UNCLES?$/, "舅舅"],
  [/^PATERNAL AUNTS?$/, "姑母"],
  [/^PATERNAL UNCLES?$/, "叔伯"],
  // Cousins come in every word order: "MATERNAL MALE FIRST COUSIN", "FEMALE PATERNAL FIRST COUSIN", "MATERNAL COUSIN, MALE".
  [/^(?=.*\b(?:MATERNAL|PATERNAL)\b)(?:(?:MATERNAL|PATERNAL|MALE|FEMALE|FIRST)[- ])+COUSINS?(?:,? (?:MALE|FEMALE))?$/, ""],
];

/**
 * A relative heading split in two: "PATERNAL MALE COUSIN (B. 1994)" → 父系男性表亲 + 1994年出生. Unknown relation wording
 * stays English, and an unknown note is kept as written.
 */
export function zhRelative(en: string): { name: string; note: string } {
  const m = en.trim().match(/^(.*?)\s*(?:\(([^)]*)\))?$/);
  const raw = (m?.[1] ?? en).trim();
  // "PATERNAL UNCLE #2", "MATERNAL AUNT, FULL", "FULL PATERNAL UNCLE 1": the index and "full" add nothing to the heading.
  const base = raw
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/,$/, "")
    .replace(/^FULL (?=MATERNAL|PATERNAL)|, FULL$/, "")
    .replace(/ #?\d+$/, "");
  const note = m?.[2]?.trim() ?? "";
  let zh = "";
  for (const [re, out] of RELATIVE) {
    const r = base.match(re);
    if (!r) continue;
    if (out) zh = out;
    else {
      const side = /MATERNAL/.test(base) ? "母系" : "父系";
      const sex = /FEMALE/.test(base) ? "女性" : /MALE/.test(base) ? "男性" : "";
      zh = `${side}${sex}表亲`;
    }
    break;
  }
  const n =
    note.match(/^b\.?\s*(\d{4})$/i)?.[1] ? `${note.match(/(\d{4})/)![1]}年出生`
    : note.match(/^d\.?\s*(?:in (?:his|her|their) )?(\d+)s$/i) ? `${note.match(/(\d+)/)![1]}多岁去世`
    : note.match(DEATH_NOTE) ? `${note.match(DEATH_NOTE)![1]}岁去世`
    : note.match(/^age\s*(\d+)$|^(\d+)\s*(?:years old|yo)$/i) ? `${note.match(/(\d+)/)![1]}岁`
    : /^deceased$/i.test(note) ? "已故"
    : note;
  return { name: zh || raw, note: n };
}

/** The heading on one line: 父系男性表亲（1994年出生）. */
export function zhRelation(en: string): string {
  const { name, note } = zhRelative(en);
  return note ? `${name}（${note}）` : name;
}

// ---------------------------------------------------------------------------------------------------------------
// Medical summary rows

const YES = /^yes\b/i;
const NO = /^no\b/i;

export type HealthItem = { label: string; text: string };
export type FamilyItem = { relation: string; text: string };

/** "1. Hernia repair, 2. …" → "1) Hernia repair, 2) …": the clause splitter would take the dots for full stops. */
const undot = (raw: string) => (/^\s*1\.\s/.test(raw) ? raw.replace(/(^|[\s,;])(\d{1,2})\.(?=\s+\S)/g, "$1$2)") : raw);

export function zhHealth(h: HealthRecord, phrase: Translate): HealthItem[] {
  const out: HealthItem[] = [];
  if (h.surgery) {
    if (NO.test(h.surgery)) out.push({ label: "手术记录", text: "无手术史。" });
    else {
      const procedures = h.procedures ? zhMedicalText(undot(h.procedures), phrase) : "有手术史";
      const bits: string[] = [];
      if (h.anesthesia && YES.test(h.anesthesia)) bits.push("曾使用全身麻醉");
      if (h.anesthesiaComplications && /^(none|no)\b/i.test(h.anesthesiaComplications)) bits.push("无麻醉相关并发症");
      else if (h.anesthesiaComplications) bits.push(`麻醉并发症：${zhMedicalText(h.anesthesiaComplications, phrase)}`);
      // Numbered procedures go one per line, with the anaesthesia remarks (about all of them) on a line of their own.
      const lines = numberedLines(procedures);
      const text = lines.includes("\n") ? [lines, ...(bits.length ? [`${bits.join("；")}。`] : [])].join("\n") : `${[procedures, ...bits].join("；")}。`;
      out.push({ label: "手术记录", text });
    }
  }
  // Numbered allergies / intolerances go one per line, like the procedures.
  const listed = (details: string) => {
    const zh = zhMedicalText(undot(details), phrase);
    const lines = numberedLines(zh);
    return lines.includes("\n") ? lines : `${zh}。`;
  };
  if (h.allergies) out.push({ label: "过敏记录", text: NO.test(h.allergies) ? "无过敏史。" : listed(h.allergyDetails ?? "有过敏史") });
  if (h.foodIntolerance) out.push({ label: "食物不耐受", text: NO.test(h.foodIntolerance) ? "无食物不耐受。" : listed(h.foodDetails ?? "有食物不耐受") });
  return out;
}

const SHOWN_RELATIVES = new Set(["父亲", "母亲", "祖父", "祖母", "外祖父", "外祖母"]);
const DONOR = new Set(["本人"]);
const NO_DIAGNOSIS = /^(none|no known (health )?(issues|conditions))\.?$/i;
const DECEASED = /^deceased$/i;
const NOTHING_REPORTED = "未报告显著疾病";

const DIED_AT = /^died at (?:age )?(\d+)$/i;
const same = (s: string) => s.trim().toLowerCase();

/**
 * One line per relative, under a heading that is only the relation (外祖父): the heading's note — current age, age at
 * death, year of birth — goes into the text instead, in order of time: an age or birth year opens it, a death follows
 * the illnesses: "肾衰竭：84岁确诊；透析；85岁去世；死因：肾脏疾病 - 透析。"
 *
 * FairFax gives a deceased relative a heading with the age ("(d. 85)") plus a "Deceased" row that says it again
 * ("Died at age 85; Lung Cancer - Chemotherapy"), often after rows for the same illness. Nothing is said twice: that
 * age clause is dropped (or the note is, when a fuller clause gives the age: "Died at age 22 due to sepsis"), and so is
 * a cause of death made up only of the relative's own diagnoses and treatments.
 * Whatever is left of that row is the cause of death.
 */
export function zhFamily(rows: FamilyRow[], diagnosis: Translate, phrase: Translate, shown: Set<string> = SHOWN_RELATIVES): FamilyItem[] {
  const byRelative = new Map<string, FamilyRow[]>();
  // Only the parents and the four grandparents are shown: siblings, aunts, uncles, cousins, children and everyone
  // further out are left off the page, with or without a diagnosis. The donor's own rows go to the personal health
  // record instead (`zhDonorHistory`), so the two sections do not repeat each other.
  for (const r of rows) if (shown.has(zhRelative(r.relation).name)) byRelative.set(r.relation, [...(byRelative.get(r.relation) ?? []), r]);
  return [...byRelative.entries()].map(([relation, rs]) => {
    const { name, note } = zhRelative(relation);
    const deathAge = note.match(/^(\d+)岁去世$/)?.[1];
    const isDeceased = (r: FamilyRow) => DECEASED.test(r.diagnosis.trim()) || !r.diagnosis;
    const said = new Set(rs.filter((r) => !isDeceased(r)).flatMap((r) => [r.diagnosis, ...splitClauses(r.details ?? "")].map(same)));
    // In order of time: illnesses first, the death last, whatever order the source lists the rows in.
    const ordered = [...rs.filter((r) => !isDeceased(r)), ...rs.filter(isDeceased)];
    const parts = ordered.map((r) => {
      if (NO_DIAGNOSIS.test(r.diagnosis.trim()) && !r.details) return NOTHING_REPORTED;
      const all = splitClauses(r.details ?? "");
      const clauses = deathAge ? all.filter((c) => c.match(DIED_AT)?.[1] !== deathAge) : all;
      const inNote = clauses.length < all.length;
      if (isDeceased(r)) {
        if (!inNote) return zhMedicalText(clauses.join("; "), phrase) || (/去世|已故/.test(note) ? "" : "已故");
        const cause = clauses.filter((c) => !c.split(/\s+-\s+/).every((piece) => said.has(same(piece))));
        return cause.length ? `死因：${zhMedicalText(cause.join("; "), phrase)}` : "";
      }
      const details = zhMedicalText(clauses.join("; "), phrase);
      const dx = diagnosis(r.diagnosis);
      return details ? `${dx}：${details}` : dx;
    });
    // "Died at age 22 due to sepsis", "Diagnosed and fatal at age 50": the text itself gives the age at death.
    const told = deathAge && rs.some((r) => splitClauses(r.details ?? "").some((c) => !DIED_AT.test(c) && new RegExp(`\\b(?:died|fatal)\\b.*\\b${deathAge}\\b`, "i").test(c)));
    // A bare number is an age when plausible ("PATERNAL AUNT (58)"), otherwise an index telling two aunts apart: dropped.
    const lead = told ? "" : /^\d+岁$/.test(note) ? `现年${note}` : /^\d+$/.test(note) ? (Number(note) > 12 ? `现年${note}岁` : "") : note;
    // The death note goes after the illnesses, just before the cause of death; age and birth year open the text.
    const died = /去世|已故/.test(lead);
    const before = ordered.map((r, k) => (isDeceased(r) ? "" : parts[k]));
    const after = ordered.map((r, k) => (isDeceased(r) ? parts[k] : ""));
    const text = [died ? "" : lead, ...before, died ? lead : "", ...after].filter(Boolean).join("；");
    return { relation: name, text: `${text || "已故"}。` };
  });
}

/** Whether a family line says nothing but "未报告显著疾病", after an optional age note. */
/**
 * The donor's own diagnoses from the family table, as one line for the personal health record ("哮喘：童年时确诊；…").
 * Empty when the table has no donor row or it reports nothing.
 */
export function zhDonorHistory(rows: FamilyRow[], diagnosis: Translate, phrase: Translate): string {
  // A row that only says "DONOR None" (in either language) reports nothing either.
  const empty = (t: string) => nothingReported(t) || /^(?:捐献者|donor)?\s*(?:无|none)[。.]?$/i.test(t.trim());
  const texts = zhFamily(rows, diagnosis, phrase, DONOR).map((f) => f.text).filter((t) => !empty(t));
  return texts.join("");
}

export const nothingReported = (text: string) => new RegExp(`^(?:[^；：]*；)?${NOTHING_REPORTED}。$`).test(text);

export function zhRisk(topics: string[]): string[] {
  if (!topics.length) return ["未发现高于一般人群的特定风险。"];
  return [`子代在以下方面的风险可能高于一般人群：${topics.join("；")}（具体风险无法准确量化）。`];
}

/** Clauses of the medical texts that no rule covers, in first-seen order (the `medicalPhrases` field). */
export function medicalLeftovers(h: HealthRecord | null, rows: FamilyRow[]): string[] {
  const out: string[] = [];
  const add = (text: string | null | undefined) => {
    if (!text) return;
    for (const c of splitClauses(text)) if (zhClause(c) === null && !out.includes(c)) out.push(c);
  };
  if (h) {
    if (h.surgery && !NO.test(h.surgery)) add(h.procedures);
    if (h.anesthesiaComplications && !/^none\b/i.test(h.anesthesiaComplications)) add(h.anesthesiaComplications);
    if (h.allergies && !NO.test(h.allergies)) add(h.allergyDetails);
    if (h.foodIntolerance && !NO.test(h.foodIntolerance)) add(h.foodDetails);
  }
  for (const r of rows) add(r.details);
  return out;
}

/** Diagnosis names to translate (the `familyDiagnoses` field); "None" / "Deceased" are worded by the rules. */
export function familyDiagnosisNames(rows: FamilyRow[]): string[] {
  return [...new Set(rows.map((r) => r.diagnosis.trim()).filter((d) => d && !NO_DIAGNOSIS.test(d) && !DECEASED.test(d)))];
}

// ---------------------------------------------------------------------------------------------------------------
// Questionnaire

const DEGREE: Record<string, string> = {
  "B.A.": "文学学士（B.A.）",
  "B.S.": "理学学士（B.S.）",
  "M.A.": "文学硕士（M.A.）",
  "M.S.": "理学硕士（M.S.）",
  "Ph.D.": "博士（Ph.D.）",
  "M.D.": "医学博士（M.D.）",
  "J.D.": "法律博士（J.D.）",
  "D.D.S.": "牙医博士（D.D.S.）",
};
const DEGREE_RANK = ["M.D.", "Ph.D.", "J.D.", "D.D.S.", "M.S.", "M.A.", "B.S.", "B.A."];
export const MECHANICAL: Record<string, string> = {
  "I can barely replace a light bulb": "动手能力一般",
  "Auto repair": "汽车维修",
  Carpentry: "木工",
  Plumbing: "水管维修",
  "Model building": "模型制作",
  "Building computers": "组装电脑",
  Electrical: "电工",
  "I can fix ANYTHING": "动手能力很强",
};
export const MATH: Record<string, string> = { Basic: "基础", Good: "良好", Excellent: "优秀（微积分水平）", Einstein: "顶尖（线性代数、高等统计水平）" };
export const ATHLETIC: Record<string, string> = {
  "I can walk and chew gum at the same time": "运动一般",
  Yes: "有运动基础（高中/俱乐部运动）",
  Very: "运动能力很强（高中队长/明星球员/州级荣誉）",
  Extremely: "运动能力出众（大学/职业运动员）",
};
export const SPORTS: Record<string, string> = {
  "Baseball / Softball": "棒球/垒球",
  Basketball: "篮球",
  Golf: "高尔夫",
  Football: "橄榄球",
  Soccer: "足球",
  Swimming: "游泳",
  Running: "跑步",
  "Weight Training": "力量训练",
  Hockey: "冰球",
  Triathlons: "铁人三项",
  Tennis: "网球",
  Racquetball: "壁球",
  Volleyball: "排球",
  Skiing: "滑雪",
  "Snow Boarding": "单板滑雪",
  Surfing: "冲浪",
  "Skate Boarding": "滑板",
  Wrestling: "摔跤",
  "Ping Pong": "乒乓球",
};
export const LANGUAGES: Record<string, string> = {
  English: "英语",
  Arabic: "阿拉伯语",
  Farsi: "波斯语",
  French: "法语",
  German: "德语",
  Greek: "希腊语",
  Hebrew: "希伯来语",
  Hindi: "印地语",
  Italian: "意大利语",
  Japanese: "日语",
  Korean: "韩语",
  Mandarin: "中文（普通话）",
  Portuguese: "葡萄牙语",
  Polish: "波兰语",
  Russian: "俄语",
  Spanish: "西班牙语",
  Tagalog: "他加禄语",
  Vietnamese: "越南语",
};
const map = (table: Record<string, string>, xs: string[]) => xs.map((x) => table[x] ?? x);
const NONE = /^(none|n\/a|no)\.?$/i;
/**
 * A GPA is printed only when it is 3.5 or above on the 4-point scale (a weighted GPA runs to 5). Lower ones, and answers
 * on another scale or in words ("87%", "92", "7.4", "Pass"), are left off the page.
 */
export function shownGpa(gpa: string | null | undefined): boolean {
  const m = (gpa ?? "").trim().match(/^(\d+(?:\.\d+)?)\+?$/);
  return !!m && Number(m[1]) >= 3.5 && Number(m[1]) <= 5;
}

/** Questionnaire answers with free text already in Chinese where a translation exists (`t` falls back to English). */
export type QuestionnaireView = Partial<Questionnaire>;

export function zhEducation(q: QuestionnaireView, raw: (k: keyof Questionnaire) => string, fallbackDegree: string): { label: string; value: string }[] {
  const t = (k: keyof Questionnaire) => preferTerms(tidy(raw(k)));
  const degrees = [...(q.degrees ?? [])].sort((a, b) => DEGREE_RANK.indexOf(a) - DEGREE_RANK.indexOf(b));
  const degreeText = degrees.length ? map(DEGREE, degrees).join("、") : fallbackDegree;
  const study = [
    degreeText,
    t("majors") && `专业：${t("majors")}`,
    t("gradFocus") && `研究生方向：${t("gradFocus")}`,
    t("otherDegrees") && t("otherDegrees"),
  ].filter(Boolean);
  const occupation = [
    // Current occupation only: past jobs (`pastJobs`) are deliberately left out of the profile.
    q.fullTimeStudent === "Yes" ? "全日制学生" : t("occupation"),
    q.military === "Yes" && "有服役经历",
  ].filter(Boolean);
  // The GPA has a row of its own; honours and awards follow in the next.
  const gpa = [shownGpa(q.hsGpa) && `高中 ${q.hsGpa}`, shownGpa(q.collegeGpa) && `大学 ${q.collegeGpa}`, shownGpa(q.gradGpa) && `研究生 ${q.gradGpa}`].filter(Boolean);
  const grades = [
    q.honors && !NONE.test(q.honors) && t("honors"),
    q.academicAwards && !NONE.test(q.academicAwards) && t("academicAwards"),
  ].filter(Boolean);
  const skills = [
    [...map(MECHANICAL, q.mechanicalSkills ?? []), t("mechanicalOther")].filter(Boolean).join("、"),
    q.mathSkills && `数学${MATH[q.mathSkills] ?? q.mathSkills}`,
    q.languages?.length && `语言：${[...map(LANGUAGES, q.languages), t("languagesOther")].filter(Boolean).join("、")}`,
    (q.sportsPlayed?.length || q.sportsOther) && `运动：${[...map(SPORTS, (q.sportsPlayed ?? []).slice(0, 6)), t("sportsOther")].filter(Boolean).join("、")}`,
    q.athleticAwards && !NONE.test(q.athleticAwards) && t("athleticAwards"),
  ].filter(Boolean);
  return [
    { label: "学历 / 专业", value: study.join("；") },
    // Both banks withhold the school's name, so there is no 学校 row: a minor is shown under its own label.
    { label: "辅修", value: t("minors") },
    { label: "职业", value: occupation.join("；") },
    { label: "GPA", value: gpa.join("；") },
    { label: "学业荣誉", value: grades.join("；") },
    { label: "技能 / 运动", value: skills.join("；") },
  ];
}

/** Shorten a translated answer to its first sentences within `max` characters. */
export function brief(s: string, max = 48): string {
  const t = tidy(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("；"), cut.lastIndexOf("！"));
  if (at >= 12) return tidy(cut.slice(0, at));
  const comma = cut.lastIndexOf("，");
  return `${cut.slice(0, comma >= 12 ? comma : max)}…`;
}

/** "兴趣与个人亮点" paragraphs after the site blurb. */
export function zhInterests(q: QuestionnaireView, t: (k: keyof Questionnaire) => string): string[] {
  const join = (xs: (string | false | null | undefined)[]) => {
    const parts = xs.filter(Boolean) as string[];
    return parts.length ? `${parts.join("；")}。` : "";
  };
  return [
    join([q.hobbies && `兴趣爱好：${brief(t("hobbies"))}`, q.creativity && `创意表达：${brief(t("creativity"))}`]),
    join([
      q.favoriteSport && `最喜欢的运动：${brief(t("favoriteSport"), 24)}`,
      q.favoriteFoods && `喜欢的食物：${brief(t("favoriteFoods"), 30)}`,
      q.favoriteAnimal && `最喜欢的动物：${brief(t("favoriteAnimal"), 24)}`,
      q.travelWish && `向往的旅行地：${brief(t("travelWish"), 36)}`,
      q.oneThing && `想让大家知道：${brief(t("oneThing"), 36)}`,
    ]),
  ].filter(Boolean);
}
