"use server";

import { revalidatePath } from "next/cache";
import { runCryobankSync } from "../cryobank/sync";
import { requireUser } from "../require-user";

export type SyncState = { error?: string; message?: string } | undefined;

/**
 * "同步 Cryobank": compare the public catalogue with the records. `limit` (1–1000, empty = all) caps each kind of
 * change for a trial run; `includeBatch` also collects batch-only donors.
 */
export async function startCryobankSyncAction(_prev: SyncState, formData: FormData): Promise<SyncState> {
  const user = await requireUser();
  const raw = String(formData.get("limit") ?? "").trim();
  const limit = raw === "" ? null : Number(raw);
  if (limit != null && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) return { error: "数量上限应为 1–1000 的整数，留空表示全部" };
  try {
    const { stats: s } = await runCryobankSync({ limit, includeBatch: formData.get("includeBatch") === "1" }, user.id);
    revalidatePath("/jobs");
    revalidatePath("/records");
    revalidatePath("/");
    return {
      message:
        `目录 ${s.listed} 人（另有仅批量 ${s.batch} 人）。新增 ${s.newFound} 人，已建采集任务 ${s.newQueued} 个；` +
        `不在目录中 ${s.missingFound} 人，已排复查 ${s.missingQueued} 个（${s.missingKnown} 个已是不可用）；更新库存 ${s.stockUpdated} 条。` +
        (limit != null ? `（试运行：每类最多 ${limit} 个）` : ""),
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
