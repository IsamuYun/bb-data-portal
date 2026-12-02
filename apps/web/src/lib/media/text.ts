import { and, db, eq, isNull, media, sql } from "@bb/db";
import { pdfTextItems } from "@/lib/gts/extract";
import { readMediaFile } from "./store";

/**
 * Full text of the report PDFs (GTS / genetic / medical / profile reports), stored in `media.text` so the records
 * list can search inside them — e.g. the lab panel "Beacon 787-Expanded", which only the PDF names. Photo-set PDFs
 * are skipped: their text is captions, not report content.
 */
const SKIP_FIELDS = ["photoSetPdf", "adulthoodPhotos"];

/** Plain text of a PDF, pages in order, whitespace collapsed (so a search for "Beacon 787" matches across line breaks). */
export async function pdfPlainText(bytes: Uint8Array): Promise<string> {
  const pages = await pdfTextItems(bytes);
  return pages
    .map((items) => items.map((i) => i.str).join(" "))
    .join(" ")
    .replace(/\u0000/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const wantsText = (mime: string, field: string | null) => mime === "application/pdf" && !SKIP_FIELDS.includes(field ?? "");

/** Extract and store the text of one media row; returns it. Never throws: an unreadable PDF is stored as "" (not retried). */
export async function indexMediaText(mediaId: string, mime: string, field: string | null, bytes: Uint8Array): Promise<string | null> {
  if (!wantsText(mime, field)) return null;
  let text = "";
  try {
    text = await pdfPlainText(bytes);
  } catch {
    // Broken or encrypted PDF: searchable as empty.
  }
  await db().update(media).set({ text }).where(eq(media.id, mediaId));
  return text;
}

/** Boot step: extract the text of every report PDF stored before full-text search existed (or whose text was reset). */
export async function backfillMediaText(log: (m: string) => void = () => {}) {
  const d = db();
  const rows = await d
    .select({
      id: media.id,
      path: media.path,
      mime: media.mime,
      fieldKey: media.fieldKey,
    })
    .from(media)
    .where(
      and(
        eq(media.mime, "application/pdf"),
        isNull(media.text),
        sql`coalesce(${media.fieldKey}, '') not in (${sql.join(
          SKIP_FIELDS.map((f) => sql`${f}`),
          sql`, `,
        )})`,
      ),
    );
  if (!rows.length) return;
  let empty = 0;
  for (const r of rows) {
    const buf = await readMediaFile(r.path);
    if (!buf) continue; // File missing: stays null, retried next boot.
    if (!(await indexMediaText(r.id, r.mime, r.fieldKey, new Uint8Array(buf)))) empty++;
  }
  log(`media text: ${rows.length} 份 PDF 报告已提取全文（${empty} 份无文字层/无法读取，需 OCR 才能搜索）`);
}
