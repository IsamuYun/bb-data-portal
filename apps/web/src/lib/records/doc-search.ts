import { media, records, sql, type SQL } from "@bb/db";

/**
 * Search inside a record's report PDFs (`media.text`, see lib/media/text.ts), e.g. the lab panel
 * "Beacon 787-Expanded" or a gene name. Case-insensitive substring match; whitespace in the term matches any run of
 * whitespace in the report (stored text is collapsed to single spaces). Qualified by hand like the media subqueries
 * of the records page (Drizzle drops table qualifiers inside sql`` for single-table selects).
 */

/** Report fields in hit order (media field key → label shown next to a hit). */
export const TEXT_FIELD_LABEL: Record<string, string> = {
  gtsReport: "GTS 基因报告",
  geneticReport: "基因检测报告",
  medicalReport: "病史报告",
  profileReport: "详细资料",
  essayReport: "个人随笔",
};

/** Normalised search term: whitespace collapsed, at most 100 chars. */
export const docTerm = (raw: string) => raw.replace(/\s+/g, " ").trim().slice(0, 100);

/** ILIKE pattern for a literal substring (escapes %, _ and \). */
export const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const SNIPPET_BEFORE = 80;
const SNIPPET_LEN = 240;

/** The record has a report whose text contains the term. */
export function docWhere(term: string): SQL {
  return sql`exists (select 1 from ${media} m where m.record_id = ${records}.id and m.text ilike ${likePattern(term)})`;
}

export type DocHit = { mediaId: string; field: string | null; snippet: string };

/** Every matching report of the record (GTS report first) with the text around its first occurrence. */
export function docHitsSql(term: string): SQL<DocHit[] | null> {
  const fields = Object.keys(TEXT_FIELD_LABEL);
  const order = sql`array_position(array[${sql.join(
    fields.map((f) => sql`${f}`),
    sql`, `,
  )}]::text[], m.field_key)`;
  return sql<DocHit[] | null>`(select json_agg(json_build_object(
      'mediaId', m.id,
      'field', m.field_key,
      'snippet', substr(m.text, greatest(1, strpos(lower(m.text), lower(${term})) - ${SNIPPET_BEFORE}), ${SNIPPET_LEN})
    ) order by ${order} nulls last, m.position)
    from ${media} m where m.record_id = ${records}.id and m.text ilike ${likePattern(term)})`;
}

export const docFieldLabel = (field: string | null) => (field && TEXT_FIELD_LABEL[field]) || field || "PDF";
