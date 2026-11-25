import { and, db, desc, eq, media, platforms, records, sql } from "@bb/db";
import { readMediaFile } from "@/lib/media/store";
import { applyGtsReport, GTS_FIELD } from "./apply";
import { GTS_PARSER_VERSION } from "./geneaware";

/**
 * Boot step: parse every stored Cryobank GTS report again whose fields came from an older parser version (v3 also
 * keeps POSITIVE rows that earlier versions dropped, so already-extracted reports are re-read too). Hand-curated
 * carriers (`manual`) always win over parsed ones; unchanged disease names keep their cached translation. Runs in the
 * background: a report takes well under a second.
 */
export async function rederiveCryobankGts(log: (m: string) => void = () => {}) {
  const d = db();
  const [p] = await d.select({ id: platforms.id }).from(platforms).where(eq(platforms.slug, "cryobank")).limit(1);
  if (!p) return;
  const rows = await d
    .select({ id: records.id })
    .from(records)
    .where(
      and(
        eq(records.platformId, p.id),
        sql`coalesce(${records.data}->>'gtsParserVersion', '') <> ${String(GTS_PARSER_VERSION)}`,
        sql`exists (select 1 from ${media} where ${media}.record_id = ${records}.id and ${media}.field_key = ${GTS_FIELD})`,
      ),
    );
  let extracted = 0;
  let positive = 0;
  for (const r of rows) {
    const [m] = await d
      .select({ path: media.path })
      .from(media)
      .where(and(eq(media.recordId, r.id), eq(media.fieldKey, GTS_FIELD)))
      .orderBy(desc(media.createdAt))
      .limit(1);
    const buf = m ? await readMediaFile(m.path) : null;
    if (!buf) continue;
    const f = await applyGtsReport(r.id, null, new Uint8Array(buf));
    if (f?.gtsCarriers) extracted++;
    if (f?.gtsCarriers?.some((c) => /POSITIVE/i.test(String((c as { result?: unknown }).result ?? "")))) positive++;
  }
  if (rows.length) log(`cryobank gts: ${rows.length} 份 GTS 报告按解析器 v${GTS_PARSER_VERSION} 重新解析，${extracted} 份提取到结果（其中 ${positive} 份含阳性 POSITIVE），其余需人工整理`);
}
