import { and, db, eq, inArray, media, platforms, records, recordTranslations, sql } from "@bb/db";
import { readMediaFile, removeMediaFile, sha256, writeMediaFile } from "@/lib/media/store";
import { packagePath, readManifest, writeImportLog } from "./dir";
import { emptySummary, planRecord, type Existing, type ImportSummary } from "./plan";
import { tarEntries } from "./tar";
import type { PackageMedia, PackageRecord } from "./types";

type Target = { recordId: string; slug: string; externalId: string; m: PackageMedia };

let busy = false;

/**
 * Import a package from the packages folder, or with `dryRun` only report what it would do. Rules: see plan.ts
 * ("newer collection wins"; hand edits and looks scores are only filled in, never overwritten).
 * A record and its translations are written in one transaction; a media row is inserted only once its file is stored.
 */
export async function applyPackage(name: string, opts: { dryRun: boolean }): Promise<ImportSummary> {
  const file = packagePath(name);
  const manifest = await readManifest(file);
  if (!opts.dryRun) {
    if (busy) throw new Error("已有一个数据包正在导入，请稍后再试");
    busy = true;
  }
  try {
    const d = db();
    const s = emptySummary(opts.dryRun);
    const platformId = new Map((await d.select({ id: platforms.id, slug: platforms.slug }).from(platforms)).map((p) => [p.slug, p.id]));
    // Files already stored here, by content: a package need not carry them.
    const stored = new Map<string, string>();
    for (const m of await d.select({ sha256: media.sha256, path: media.path }).from(media)) if (!stored.has(m.sha256)) stored.set(m.sha256, m.path);
    const pending = new Map<string, Target[]>();
    const note = (map: Record<string, string[]>, slug: string, id: string) => (map[slug] = [...(map[slug] ?? []), id]);

    const addRow = async (t: Target, buf: Buffer) => {
      const rel = await writeMediaFile({ slug: t.slug, externalId: t.externalId, field: t.m.fieldKey ?? "file", position: t.m.position, sha: t.m.sha256, mime: t.m.mime, fileName: t.m.fileName, buf });
      await d.insert(media).values({
        recordId: t.recordId,
        kind: t.m.kind,
        path: rel,
        sha256: t.m.sha256,
        mime: t.m.mime,
        size: buf.length,
        width: t.m.width,
        height: t.m.height,
        originalUrl: t.m.originalUrl,
        fieldKey: t.m.fieldKey,
        position: t.m.position,
        text: t.m.text,
      });
      if (!stored.has(t.m.sha256)) stored.set(t.m.sha256, rel);
    };

    const one = async (pkg: PackageRecord) => {
      s.records++;
      const pid = platformId.get(pkg.slug);
      if (!pid) return void s.problems.push(`${pkg.slug} ${pkg.externalId}：本系统没有数据源 ${pkg.slug}，已跳过`);
      const [row] = await d
        .select({ id: records.id, capturedAt: records.capturedAt, manual: records.manual, looks: records.looks })
        .from(records)
        .where(and(eq(records.platformId, pid), eq(records.externalId, pkg.externalId)))
        .limit(1);
      const existing: Existing | null = row
        ? {
            capturedAt: row.capturedAt.toISOString(),
            manual: row.manual,
            looks: row.looks,
            media: await d.select({ id: media.id, sha256: media.sha256, fieldKey: media.fieldKey, position: media.position, path: media.path }).from(media).where(eq(media.recordId, row.id)),
          }
        : null;
      const plan = planRecord(pkg, existing);

      // A file is available when the package carries it or this side already stores the same bytes.
      const available = plan.addMedia.filter((m) => m.sha256 in manifest.files || stored.has(m.sha256));
      for (const m of plan.addMedia) if (!available.includes(m)) s.problems.push(`${pkg.slug} ${pkg.externalId}：数据包里没有文件 ${m.fieldKey ?? "file"}-${m.position}（${m.sha256.slice(0, 12)}）`);
      if (plan.action === "create") {
        s.created++;
        note(s.createdIds, pkg.slug, pkg.externalId);
      } else if (plan.action === "overwrite") {
        s.overwritten++;
        note(s.overwrittenIds, pkg.slug, pkg.externalId);
      } else if (plan.action === "fill") s.filled++;
      else s.unchanged++;
      s.mediaAdded += available.length;
      s.mediaRemoved += plan.dropMedia.length;
      s.manualFilled += plan.manualKeys.length;
      s.looksFilled += plan.looks ? 1 : 0;
      if (plan.translations) s.translations += pkg.translations.length;
      if (opts.dryRun || plan.action === "none") return;

      const manualPatch = Object.fromEntries(plan.manualKeys.map((k) => [k, (pkg.manual as Record<string, unknown>)[k]]));
      const recordId = await d.transaction(async (tx) => {
        let id: string;
        if (!row) {
          [{ id }] = await tx
            .insert(records)
            .values({
              platformId: pid,
              externalId: pkg.externalId,
              data: pkg.data,
              manual: pkg.manual ?? {},
              looks: pkg.looks,
              delistedAt: pkg.delistedAt ? new Date(pkg.delistedAt) : null,
              sourceUrl: pkg.sourceUrl,
              capturedAt: new Date(pkg.capturedAt),
              listing: pkg.listing,
            })
            .returning({ id: records.id });
        } else {
          id = row.id;
          await tx
            .update(records)
            .set({
              ...(plan.action === "overwrite"
                ? { data: pkg.data, sourceUrl: pkg.sourceUrl, capturedAt: new Date(pkg.capturedAt), delistedAt: pkg.delistedAt ? new Date(pkg.delistedAt) : null, listing: pkg.listing, version: sql`${records.version} + 1` }
                : {}),
              ...(plan.manualKeys.length ? { manual: sql`${records.manual} || ${JSON.stringify(manualPatch)}::jsonb` } : {}),
              ...(plan.looks ? { looks: pkg.looks } : {}),
              updatedAt: new Date(),
            })
            .where(eq(records.id, id));
          if (plan.dropMedia.length) await tx.delete(media).where(inArray(media.id, plan.dropMedia.map((m) => m.id)));
        }
        if (plan.translations) {
          for (const t of pkg.translations) {
            const v = { sourceHash: t.sourceHash, data: t.data, model: t.model, pending: t.pending };
            await tx.insert(recordTranslations).values({ recordId: id, lang: t.lang, ...v }).onConflictDoUpdate({ target: [recordTranslations.recordId, recordTranslations.lang], set: v });
          }
        }
        return id;
      });
      for (const m of plan.dropMedia) await removeMediaFile(m.path);
      for (const m of available) {
        const t: Target = { recordId, slug: pkg.slug, externalId: pkg.externalId, m };
        // Bytes carried by the package arrive later in the stream; otherwise copy the file this side already stores.
        if (m.sha256 in manifest.files) {
          pending.set(m.sha256, [...(pending.get(m.sha256) ?? []), t]);
          continue;
        }
        const here = await readMediaFile(stored.get(m.sha256)!);
        if (here) await addRow(t, here);
        else {
          s.mediaAdded--;
          s.problems.push(`${pkg.slug} ${pkg.externalId}：本系统登记的文件已丢失（${m.sha256.slice(0, 12)}）`);
        }
      }
    };

    for await (const e of tarEntries(file)) {
      if (/^records-\d+\.jsonl$/.test(e.name)) {
        for (const line of (await e.read()).toString("utf8").split("\n")) if (line.trim()) await one(JSON.parse(line) as PackageRecord);
      } else if (e.name.startsWith("media/") && !opts.dryRun) {
        const sha = e.name.slice("media/".length);
        const targets = pending.get(sha);
        if (!targets) continue;
        const buf = await e.read();
        pending.delete(sha);
        if (sha256(buf) !== sha) {
          s.mediaAdded -= targets.length;
          s.problems.push(`文件 ${sha.slice(0, 12)} 校验失败（数据包损坏），已跳过`);
          continue;
        }
        for (const t of targets) await addRow(t, buf);
      }
    }
    for (const [sha, targets] of pending) {
      s.mediaAdded -= targets.length;
      s.problems.push(`文件 ${sha.slice(0, 12)} 在清单里但数据包中没有（${targets.map((t) => `${t.slug} ${t.externalId}`).join("、")}）`);
    }
    if (!opts.dryRun) await writeImportLog(file, { importedAt: new Date().toISOString(), summary: s });
    return s;
  } finally {
    if (!opts.dryRun) busy = false;
  }
}
