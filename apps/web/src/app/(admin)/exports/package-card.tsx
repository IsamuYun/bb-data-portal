"use client";

import { useActionState, useState } from "react";
import { ConfirmForm } from "@/components/common/confirm-form";
import { NativeSelect } from "@/components/common/native-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { buildPackageAction, deletePackageAction, importPackageAction } from "@/lib/actions/packages";

export type PackageRow = { name: string; size: string; made: string; summary: string; imported: string | null; error: string | null };

function Row({ p }: { p: PackageRow }) {
  const [state, action, pending] = useActionState(importPackageAction, undefined);
  return (
    <li className="space-y-1.5 border-t pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs">{p.name}</span>
        <span className="text-xs text-muted-foreground">
          {p.size} · {p.made}
        </span>
      </div>
      <p className="text-sm">{p.error ? <span className="text-destructive">无法读取：{p.error}</span> : p.summary}</p>
      {p.imported ? <p className="text-xs text-muted-foreground">本系统已导入：{p.imported}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
      <form action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="name" value={p.name} />
        <Button size="sm" variant="outline" render={<a href={`/api/sync/package/${encodeURIComponent(p.name)}`} />}>
          下载
        </Button>
        <Button size="sm" variant="outline" type="submit" name="mode" value="preview" disabled={pending || !!p.error}>
          {pending ? "处理中…" : "预览导入"}
        </Button>
        <Button size="sm" type="submit" name="mode" value="import" disabled={pending || !!p.error}>
          导入到本系统
        </Button>
      </form>
        <ConfirmForm action={deletePackageAction} fields={{ name: p.name }} title={`删除 ${p.name}？`} description="只删除数据包文件，不影响已导入的数据。" confirmLabel="删除" triggerLabel="删除" triggerVariant="ghost" triggerSize="sm" />
      </div>
      {state?.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
      {state?.message ? <p className="text-sm">{state.message}</p> : null}
    </li>
  );
}

/** Incremental data packages: build one from this installation's changes, or import one copied into the folder. */
export function PackageCard({ rows, last }: { rows: PackageRow[]; last: string | null }) {
  const [state, action, pending] = useActionState(buildPackageAction, undefined);
  const [scope, setScope] = useState("last");
  return (
    <Card>
      <CardHeader>
        <CardTitle>增量数据包</CardTitle>
        <CardDescription>
          把本系统新采集或更新过的捐献者（记录数据、照片、各类报告、翻译、人工修正）打成一个文件，拿到另一台服务器导入。导入规则：按采集时间，新的覆盖旧的；人工修正和颜值评分只在对方为空时补入，不覆盖。两台机器之间直接同步用{" "}
          <code className="text-xs">scripts/sync-data.sh</code>，它会先比对对方已有的内容，只传缺少的部分。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form action={action} className="flex flex-wrap items-center gap-2">
          <NativeSelect name="scope" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="范围">
            <option value="last">{last ? `上次打包（${last}）之后的变化` : "全部记录（还没有打过包）"}</option>
            <option value="date">指定日期之后的变化</option>
            <option value="all">全部记录</option>
          </NativeSelect>
          {scope === "date" ? <Input name="since" type="date" className="w-44" aria-label="起始日期" required /> : null}
          <Button type="submit" disabled={pending}>
            {pending ? "生成中…（文件多时需要几分钟）" : "生成数据包"}
          </Button>
        </form>
        {state?.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
        {state?.message ? <p className="text-sm">{state.message}</p> : null}
        {rows.length ? (
          <ul className="space-y-3">
            {rows.map((p) => (
              <Row key={p.name} p={p} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">还没有数据包。</p>
        )}
      </CardContent>
    </Card>
  );
}
