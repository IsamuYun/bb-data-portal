import type { RecordManual } from "@bb/db";
import type { PackageMedia, PackageRecord, RemoteRecordState } from "./types";

/**
 * The rules of a data package, as pure functions (the database work is in build.ts / apply.ts).
 *
 * Sending — a donor goes into the package when the receiver would gain something:
 *   it has no such record; ours was collected later; we hold a file it lacks; we have a hand edit / looks score /
 *   translation where it has none.
 *
 * Receiving — "newer collection wins":
 *   no record            → create it with everything in the package
 *   package is newer     → replace the collected data; per media field in the package, replace that field's files
 *                          (fields the package does not mention are kept)
 *   otherwise            → keep the data; only fill media fields that are empty here
 *   hand edits, looks    → never overwritten: taken from the package only where this side has none
 */
export type LocalSummary = { capturedAt: string; sha: string[]; manualKeys: string[]; looks: boolean; langs: string[] };

/** Why the receiver would gain from this donor; empty = nothing to send. */
export function reasonsToSend(local: LocalSummary, remote: RemoteRecordState | undefined): string[] {
  if (!remote) return ["new"];
  const out: string[] = [];
  if (Date.parse(local.capturedAt) > Date.parse(remote.capturedAt)) out.push("newer");
  const has = new Set(remote.sha);
  if (local.sha.some((s) => !has.has(s))) out.push("files");
  if (local.manualKeys.some((k) => !remote.manualKeys.includes(k))) out.push("manual");
  if (local.looks && !remote.looks) out.push("looks");
  if (local.langs.some((l) => !remote.langs.includes(l))) out.push("translation");
  return out;
}

export type ExistingMedia = { id: string; sha256: string; fieldKey: string | null; position: number; path: string };
export type Existing = { capturedAt: string; manual: RecordManual; looks: number | null; media: ExistingMedia[] };

export type RecordPlan = {
  action: "create" | "overwrite" | "fill" | "none";
  /** Media rows to add (their files come from the package or from a file already stored here). */
  addMedia: PackageMedia[];
  /** Media rows to delete: files of a replaced field that the newer collection no longer has. */
  dropMedia: ExistingMedia[];
  /** Hand-edit keys to copy, and whether to copy the looks score. */
  manualKeys: string[];
  looks: boolean;
  /** Whether the package's translations describe the data this side will have afterwards. */
  translations: boolean;
};

const field = (k: string | null) => k ?? "";
const slot = (m: { sha256: string; fieldKey: string | null; position: number }) => `${field(m.fieldKey)}|${m.position}|${m.sha256}`;

export function planRecord(pkg: PackageRecord, existing: Existing | null): RecordPlan {
  if (!existing) {
    return { action: "create", addMedia: pkg.media, dropMedia: [], manualKeys: Object.keys(pkg.manual ?? {}), looks: pkg.looks != null, translations: true };
  }
  const newer = Date.parse(pkg.capturedAt) > Date.parse(existing.capturedAt);
  const have = new Set(existing.media.map(slot));
  const fieldsHere = new Set(existing.media.map((m) => field(m.fieldKey)));
  const fieldsInPkg = new Set(pkg.media.map((m) => field(m.fieldKey)));
  const wanted = new Set(pkg.media.map(slot));
  const addMedia = pkg.media.filter((m) => !have.has(slot(m)) && (newer || !fieldsHere.has(field(m.fieldKey))));
  const dropMedia = newer ? existing.media.filter((m) => fieldsInPkg.has(field(m.fieldKey)) && !wanted.has(slot(m))) : [];
  const manualKeys = Object.keys(pkg.manual ?? {}).filter((k) => !(k in (existing.manual ?? {})));
  const looks = pkg.looks != null && existing.looks == null;
  const touched = addMedia.length > 0 || dropMedia.length > 0 || manualKeys.length > 0 || looks;
  return { action: newer ? "overwrite" : touched ? "fill" : "none", addMedia, dropMedia, manualKeys, looks, translations: newer };
}

export type ImportSummary = {
  dryRun: boolean;
  records: number;
  created: number;
  overwritten: number;
  filled: number;
  unchanged: number;
  mediaAdded: number;
  mediaRemoved: number;
  manualFilled: number;
  looksFilled: number;
  translations: number;
  /** Per source: donor IDs created / overwritten (for the report; capped by the caller when shown). */
  createdIds: Record<string, string[]>;
  overwrittenIds: Record<string, string[]>;
  problems: string[];
};

export const emptySummary = (dryRun: boolean): ImportSummary => ({
  dryRun,
  records: 0,
  created: 0,
  overwritten: 0,
  filled: 0,
  unchanged: 0,
  mediaAdded: 0,
  mediaRemoved: 0,
  manualFilled: 0,
  looksFilled: 0,
  translations: 0,
  createdIds: {},
  overwrittenIds: {},
  problems: [],
});

export function describeImport(s: ImportSummary): string {
  return (
    `${s.dryRun ? "预览（未写入）" : "已导入"}：数据包 ${s.records} 人 → 新增 ${s.created} 人，覆盖为更新的采集 ${s.overwritten} 人，` +
    `仅补充 ${s.filled} 人，无变化 ${s.unchanged} 人；文件 +${s.mediaAdded} / -${s.mediaRemoved}；` +
    `补入人工修正 ${s.manualFilled} 项、颜值评分 ${s.looksFilled} 项、翻译 ${s.translations} 条。` +
    (s.problems.length ? `问题 ${s.problems.length} 个：${s.problems.slice(0, 5).join("；")}${s.problems.length > 5 ? " 等" : ""}` : "")
  );
}
