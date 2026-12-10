"use server";

import { revalidatePath } from "next/cache";
import { applyPackage } from "../package/apply";
import { buildPackage, lastPackageAt } from "../package/build";
import { deletePackage } from "../package/dir";
import { describeImport } from "../package/plan";
import { requireUser } from "../require-user";

export type PackageState = { error?: string; message?: string } | undefined;

const mb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** "生成数据包": records changed since the newest package here (`scope=last`), since a date, or everything (`scope=all`). */
export async function buildPackageAction(_prev: PackageState, formData: FormData): Promise<PackageState> {
  await requireUser();
  const scope = String(formData.get("scope") ?? "last");
  const date = String(formData.get("since") ?? "").trim();
  try {
    const since = scope === "all" ? null : scope === "date" ? new Date(date) : await lastPackageAt();
    if (scope === "date" && (!date || Number.isNaN(since!.getTime()))) return { error: "请选择起始日期" };
    const r = await buildPackage({ since });
    revalidatePath("/exports");
    const m = r.manifest;
    return {
      message:
        `已生成 ${r.name}：${m.records} 人（${Object.entries(m.bySource).map(([k, v]) => `${k} ${v}`).join("，")}），文件 ${Object.keys(m.files).length} 个，共 ${mb(m.bytes)}。` +
        (r.problems.length ? `有 ${r.problems.length} 个文件缺失已跳过。` : ""),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** "预览" / "导入" a package that is in the packages folder. */
export async function importPackageAction(_prev: PackageState, formData: FormData): Promise<PackageState> {
  await requireUser();
  const dryRun = formData.get("mode") !== "import";
  try {
    const s = await applyPackage(String(formData.get("name") ?? ""), { dryRun });
    if (!dryRun) for (const p of ["/records", "/exports", "/"]) revalidatePath(p);
    return { message: describeImport(s) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deletePackageAction(formData: FormData): Promise<void> {
  await requireUser();
  await deletePackage(String(formData.get("name") ?? ""));
  revalidatePath("/exports");
}
