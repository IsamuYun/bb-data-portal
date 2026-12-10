"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { latestBatchAction } from "@/lib/actions/sync";

export type LatestSourceRow = { source: string; name: string; from: string; last: string | null };

/** One task per source: 查询 (read-only) and 更新 (queue collections) for its latest batch of donors. */
function Row({ row }: { row: LatestSourceRow }) {
  const [state, action, pending] = useActionState(latestBatchAction, undefined);
  return (
    <div className="space-y-1.5">
      <form action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="source" value={row.source} />
        <span className="w-24 text-sm font-medium">{row.name}</span>
        <Button type="submit" name="mode" value="query" variant="outline" disabled={pending}>
          {pending ? "处理中…" : "查询最新批次"}
        </Button>
        <Button type="submit" name="mode" value="update" disabled={pending}>
          更新最新批次
        </Button>
        {row.from ? <span className="text-xs text-muted-foreground">来源：{row.from}</span> : null}
      </form>
      {state?.error ? <p className="whitespace-pre-line text-sm text-destructive">{state.error}</p> : null}
      {state?.message ? <p className="whitespace-pre-line text-sm">{state.message}</p> : null}
      {row.last ? <p className="text-xs text-muted-foreground">上次更新：{row.last}</p> : null}
    </div>
  );
}

export function LatestCard({ rows, everyHours }: { rows: LatestSourceRow[]; everyHours: number | null }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>最新批次捐献者</CardTitle>
        <CardDescription>
          “查询”读取官网最新一批新捐献者并与记录对比，不做任何改动。“更新”为这一批的每位捐献者排一个采集任务：没有记录的新采集，已有记录的重新采集并覆盖为最新资料；任务由已配对的浏览器插件执行（FairFax 需先在插件所在的 Chrome 里登录）。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {rows.length > 1 ? <Row row={{ source: "all", name: "全部来源", from: "", last: null }} /> : null}
        {rows.map((r) => (
          <Row key={r.source} row={r} />
        ))}
        <p className="text-xs text-muted-foreground">
          {everyHours
            ? `定期执行：已开启，每 ${everyHours} 小时自动“更新最新批次”一次（距上次更新满 ${everyHours} 小时才执行，手动更新也算）。`
            : "定期执行：未开启。在 .env 里设置 LATEST_BATCH_EVERY_HOURS（如 168 = 每周）并重启服务即可。"}
        </p>
      </CardContent>
    </Card>
  );
}
