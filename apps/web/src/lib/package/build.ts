import fs from "node:fs/promises";
import path from "node:path";
import { db, eq, inArray, media, platforms, records, recordTranslations, sql } from "@bb/db";
import { env } from "@/lib/env";
import { listPackages, packagesDir } from "./dir";
import { reasonsToSend } from "./plan";
import { tarWriter } from "./tar";
import { PACKAGE_FORMAT, recordKey, type PackageManifest, type PackageMedia, type PackageRecord, type RemoteState } from "./types";

const iso = (d: Date | string) => new Date(d).toISOString();
const BATCH = 100;

type Row = { id: string; slug: string; externalId: string; capturedAt: Date; manual: Record<string, unknown>; looks: number | null };

async function summaries() {
  const d = db();
  const rows: Row[] = await d
    .select({ id: records.id, slug: platforms.slug, externalId: records.externalId, capturedAt: records.capturedAt, manual: records.manual, looks: records.looks })
    .from(records)
    .innerJoin(platforms, eq(platforms.id, records.platformId));
  const sha = new Map<string, string[]>();
  for (const m of await d.select({ recordId: media.recordId, sha256: media.sha256 }).from(media)) sha.set(m.recordId, [...(sha.get(m.recordId) ?? []), m.sha256]);
  const langs = new Map<string, string[]>();
  for (const t of await d.select({ recordId: recordTranslations.recordId, lang: recordTranslations.lang }).from(recordTranslations))
    langs.set(t.recordId, [...(langs.get(t.recordId) ?? []), t.lang]);
  return rows.map((r) => ({
    ...r,
    summary: { capturedAt: iso(r.capturedAt), sha: sha.get(r.id) ?? [], manualKeys: Object.keys(r.manual ?? {}), looks: r.looks != null, langs: langs.get(r.id) ?? [] },
  }));
}

/** What this installation holds, for another one to diff against (`GET /api/sync/package/state`). */
export async function localState(): Promise<RemoteState> {
  const out: RemoteState = { format: PACKAGE_FORMAT, generatedAt: new Date().toISOString(), records: {} };
  for (const r of await summaries()) out.records[recordKey(r.slug, r.externalId)] = r.summary;
  return out;
}

export type BuildOptions = { remote?: RemoteState | null; /** Without `remote`: records changed after this time; null = everything. */ since?: Date | null };
export type BuildResult = { name: string; manifest: PackageManifest; problems: string[] };

/** When the newest package in the folder was made: the default "since" of the next one. */
export async function lastPackageAt(): Promise<Date | null> {
  const made = (await listPackages()).map((p) => p.manifest?.createdAt).filter((x): x is string => !!x).sort();
  return made.length ? new Date(made[made.length - 1]) : null;
}

/** Record IDs changed after `since`: the record itself (collection, edit, stock), a new file, or a new translation. */
async function changedSince(since: Date): Promise<Set<string>> {
  const d = db();
  const t = since.toISOString();
  const rows = await d.execute<{ id: string }>(sql`
    select r.id from ${records} r
    where r.updated_at > ${t}::timestamptz or r.captured_at > ${t}::timestamptz
       or exists (select 1 from ${media} m where m.record_id = r.id and m.created_at > ${t}::timestamptz)
       or exists (select 1 from ${recordTranslations} x where x.record_id = r.id and x.created_at > ${t}::timestamptz)`);
  return new Set([...rows].map((r) => r.id));
}

/** Build a package in the packages folder. Throws when there is nothing to send. */
export async function buildPackage(opts: BuildOptions = {}): Promise<BuildResult> {
  const d = db();
  const all = await summaries();
  let chosen: typeof all;
  if (opts.remote) {
    if (opts.remote.format !== PACKAGE_FORMAT) throw new Error("对方的系统版本与本机不一致，请先把两边更新到同一版本");
    chosen = all.filter((r) => reasonsToSend(r.summary, opts.remote!.records[recordKey(r.slug, r.externalId)]).length > 0);
  } else if (opts.since) {
    const ids = await changedSince(opts.since);
    chosen = all.filter((r) => ids.has(r.id));
  } else chosen = all;
  if (!chosen.length) throw new Error(opts.remote ? "对方已经拥有本机的全部数据，没有需要同步的内容" : "这段时间内没有变化的记录");
  chosen.sort((a, b) => a.slug.localeCompare(b.slug) || a.externalId.localeCompare(b.externalId));

  // Files the receiver already holds (under any donor) are not sent again: it copies its own.
  const remoteSha = new Set(opts.remote ? Object.values(opts.remote.records).flatMap((r) => r.sha) : []);
  const problems: string[] = [];
  const lines: string[][] = [];
  const files = new Map<string, { abs: string; size: number }>();
  for (let i = 0; i < chosen.length; i += BATCH) {
    const part = chosen.slice(i, i + BATCH);
    const ids = part.map((r) => r.id);
    const [recs, ms, trs] = await Promise.all([
      d.select().from(records).where(inArray(records.id, ids)),
      d.select().from(media).where(inArray(media.recordId, ids)).orderBy(media.fieldKey, media.position),
      d.select().from(recordTranslations).where(inArray(recordTranslations.recordId, ids)),
    ]);
    const chunk: string[] = [];
    for (const r of part) {
      const rec = recs.find((x) => x.id === r.id)!;
      const mine: PackageMedia[] = [];
      for (const m of ms.filter((x) => x.recordId === r.id)) {
        if (!remoteSha.has(m.sha256) && !files.has(m.sha256)) {
          const abs = path.join(env.MEDIA_DIR, m.path);
          const st = await fs.stat(abs).catch(() => null);
          if (!st) {
            problems.push(`${r.slug} ${r.externalId}：文件缺失，已跳过（${m.path}）`);
            continue;
          }
          files.set(m.sha256, { abs, size: st.size });
        }
        mine.push({ sha256: m.sha256, kind: m.kind, mime: m.mime, size: m.size, width: m.width, height: m.height, originalUrl: m.originalUrl, fieldKey: m.fieldKey, position: m.position, text: m.text, fileName: path.basename(m.path) });
      }
      const out: PackageRecord = {
        slug: r.slug,
        externalId: r.externalId,
        data: rec.data,
        manual: rec.manual,
        looks: rec.looks,
        delistedAt: rec.delistedAt ? iso(rec.delistedAt) : null,
        sourceUrl: rec.sourceUrl,
        capturedAt: iso(rec.capturedAt),
        listing: rec.listing,
        media: mine,
        translations: trs.filter((t) => t.recordId === r.id).map((t) => ({ lang: t.lang, sourceHash: t.sourceHash, data: t.data, model: t.model, pending: t.pending })),
      };
      chunk.push(JSON.stringify(out));
    }
    lines.push(chunk);
  }

  const bySource: Record<string, number> = {};
  for (const r of chosen) bySource[r.slug] = (bySource[r.slug] ?? 0) + 1;
  const createdAt = new Date();
  const manifest: PackageManifest = {
    format: PACKAGE_FORMAT,
    createdAt: createdAt.toISOString(),
    basis: opts.remote ? { kind: "remote" } : { kind: "since", since: opts.since ? opts.since.toISOString() : null },
    records: chosen.length,
    bySource,
    files: Object.fromEntries([...files].map(([sha, f]) => [sha, f.size])),
    bytes: [...files.values()].reduce((s, f) => s + f.size, 0),
  };

  const dir = packagesDir();
  await fs.mkdir(dir, { recursive: true });
  const stamp = createdAt.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const name = `bb-data-${stamp}.tar.gz`;
  const tmp = path.join(dir, `.${name}.part`);
  try {
    const tar = tarWriter(tmp);
    await tar.add("manifest.json", Buffer.from(JSON.stringify(manifest)));
    for (let i = 0; i < lines.length; i++) await tar.add(`records-${String(i + 1).padStart(4, "0")}.jsonl`, Buffer.from(lines[i].join("\n") + "\n"));
    for (const [sha, f] of files) await tar.add(`media/${sha}`, await fs.readFile(f.abs));
    await tar.close();
    await fs.rename(tmp, path.join(dir, name));
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
  return { name, manifest, problems };
}
