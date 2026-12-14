/**
 * The same Jewish / East Asian rules as the records filter (`facets.ts`, evaluated there in SQL), for one record in JS.
 * Keep the two in step: the SQL uses `\m`/`\M` word boundaries where these use `\b`.
 */
export type EthnicityTag = "jewish" | "eastAsian" | "eastAsianMixed";

const text = (v: unknown): string => (Array.isArray(v) ? v.map(text).join(", ") : typeof v === "string" ? v : "");

const EAST_ASIAN = /\b(chinese|taiwan|hong ?kong|japan|okinawa|korea)/i;
const EAST_ASIAN_ONLY = /\b((han|south|okinawan) )?(chinese|taiwanese|japanese|korean|hong ?kong\w*|asian)\b/gi;

/** Tags for the profile header: Jewish ancestry, and East Asian (Chinese/Japanese/Korean) origin, pure or mixed. */
export function ethnicityTags(data: Record<string, unknown>): EthnicityTag[] {
  const origin = text(data.ethnicOrigin);
  const tags: EthnicityTag[] = [];
  if (/^\s*yes/i.test(text(data.jewishAncestry)) || (/\bjew/i.test(origin) && !/non[- ]?jew/i.test(origin))) tags.push("jewish");
  const all = `${text(data.ancestry)} ${origin}`;
  if (EAST_ASIAN.test(all)) tags.push(/[a-z]/i.test(all.replace(EAST_ASIAN_ONLY, "")) ? "eastAsianMixed" : "eastAsian");
  return tags;
}

export const ETHNICITY_LABEL: Record<EthnicityTag, string> = { jewish: "犹太裔", eastAsian: "东亚裔", eastAsianMixed: "东亚混血" };
