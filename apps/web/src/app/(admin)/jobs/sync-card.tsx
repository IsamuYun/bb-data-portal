"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { startCryobankSyncAction } from "@/lib/actions/sync";

export type LastSync = {
  status: string;
  startedAt: string;
  limit: number | null;
  summary: string | null;
  error: string | null;
  open: number;
};

/** "同步 Cryobank": read the public catalogue, queue new donors and re-checks, refresh vial stock. */
export function SyncCard({ last }: { last: LastSync | null }) {
  const [state, action, pending] = useActionState(startCryobankSyncAction, undefined);
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>同步 Cryobank</CardTitle>
        <CardDescription>
          读取 Cryobank 官网的公开捐献者目录并与记录对比：目录中的新捐献者建采集任务（记录列表标 New）；已不在目录中的记录排队复查（页面不存在 → 已下架，无库存 → 售罄）；仍在目录中的记录直接更新库存。数量上限用于试运行，每类最多处理这么多个，留空表示全部。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <form action={action} className="flex flex-wrap items-center gap-3">
          <Input name="limit" type="number" min={1} max={1000} placeholder="数量上限（留空=全部）" className="w-48" aria-label="数量上限" />
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" name="includeBatch" value="1" />
            包含仅批量（Batch）捐献者
          </label>
          <Button type="submit" disabled={pending}>
            {pending ? "同步中…（约 10–30 秒）" : "开始同步"}
          </Button>
        </form>
        {state?.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
        {state?.message ? <p className="text-sm">{state.message}</p> : null}
        {last ? (
          <p className="text-xs text-muted-foreground">
            上次同步：{last.startedAt}
            {last.limit != null ? `（试运行，上限 ${last.limit}）` : ""} ·{" "}
            {last.status === "done" ? last.summary : last.status === "failed" ? `失败：${last.error}` : "进行中"}
            {last.open > 0 ? ` · 还有 ${last.open} 个任务待采集` : ""}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
