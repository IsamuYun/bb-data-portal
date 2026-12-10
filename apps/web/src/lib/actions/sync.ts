"use server";

import { revalidatePath } from "next/cache";
import { runCryobankSync } from "../cryobank/sync";
import { describeLatest, isLatestSource, LATEST_NAME, LATEST_SOURCES, queryLatest, updateLatest, type LatestSource } from "../latest/batch";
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

/**
 * "最新批次": `mode=query` reads the source's newest donors and compares them with the records (no writes);
 * `mode=update` queues a collection for each of them (first collection or re-collection), done by a paired extension.
 * `source=all` runs it for every source in one go.
 */
export async function latestBatchAction(_prev: SyncState, formData: FormData): Promise<SyncState> {
  const user = await requireUser();
  const source = String(formData.get("source") ?? "");
  const update = formData.get("mode") === "update";
  const one = async (s: LatestSource): Promise<string> => {
    if (!update) return describeLatest(await queryLatest(s));
    const r = await updateLatest(s, user.id);
    return `${describeLatest(r)}已排队：新采集 ${r.newQueued} 个，更新已有记录 ${r.refreshQueued} 个。` + (r.problems.length ? `未能排队：${r.problems.join("；")}` : "");
  };
  const done = () => {
    if (!update) return;
    revalidatePath("/jobs");
    revalidatePath("/records");
    revalidatePath("/");
  };
  // "all" = one click for every source; one source failing does not stop the other.
  if (source === "all") {
    const lines: string[] = [];
    const errors: string[] = [];
    for (const s of LATEST_SOURCES) {
      try {
        lines.push(await one(s));
      } catch (e) {
        errors.push(`${LATEST_NAME[s]}：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    done();
    return { message: lines.join("\n") || undefined, error: errors.join("\n") || undefined };
  }
  if (!isLatestSource(source)) return { error: "未知的数据源" };
  try {
    const message = await one(source);
    done();
    return { message };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
