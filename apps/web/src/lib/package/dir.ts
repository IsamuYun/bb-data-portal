import fs from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import { tarEntries } from "./tar";
import { PACKAGE_FORMAT, type PackageManifest } from "./types";
import type { ImportSummary } from "./plan";

/** Packages live in the exports volume: generated ones are written here, incoming ones are copied here to import. */
export const packagesDir = () => path.join(env.EXPORT_DIR, "packages");

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.tar\.gz$/;
/** Absolute path of a package by file name; throws on anything that is not a plain package name. */
export function packagePath(name: string): string {
  if (!NAME.test(name) || name.includes("..")) throw new Error("数据包文件名无效");
  return path.join(packagesDir(), name);
}

export async function readManifest(file: string): Promise<PackageManifest> {
  for await (const e of tarEntries(file)) {
    if (e.name !== "manifest.json") break;
    const m = JSON.parse((await e.read()).toString("utf8")) as PackageManifest;
    if (m.format !== PACKAGE_FORMAT) throw new Error(`数据包格式版本 ${m.format} 与本系统（${PACKAGE_FORMAT}）不一致，请先把两边更新到同一版本`);
    return m;
  }
  throw new Error("不是有效的数据包（缺少 manifest.json）");
}

export type ImportLog = { importedAt: string; summary: ImportSummary };
const logPath = (file: string) => `${file}.imported.json`;
export const writeImportLog = (file: string, log: ImportLog) => fs.writeFile(logPath(file), JSON.stringify(log));

export type PackageInfo = { name: string; size: number; mtime: Date; manifest: PackageManifest | null; error: string | null; imported: ImportLog | null };

/** Packages in the folder, newest first. An unreadable file is listed with its error rather than hidden. */
export async function listPackages(): Promise<PackageInfo[]> {
  const dir = packagesDir();
  // Created here too, so a package can be copied into the folder before anything was ever built on this side.
  await fs.mkdir(dir, { recursive: true });
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => NAME.test(n));
  const out: PackageInfo[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const st = await fs.stat(file).catch(() => null);
    if (!st) continue;
    let manifest: PackageManifest | null = null;
    let error: string | null = null;
    try {
      manifest = await readManifest(file);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const imported = await fs
      .readFile(logPath(file), "utf8")
      .then((t) => JSON.parse(t) as ImportLog)
      .catch(() => null);
    out.push({ name, size: st.size, mtime: st.mtime, manifest, error, imported });
  }
  return out.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
}

export async function deletePackage(name: string): Promise<void> {
  const file = packagePath(name);
  await fs.rm(file, { force: true });
  await fs.rm(logPath(file), { force: true });
}
