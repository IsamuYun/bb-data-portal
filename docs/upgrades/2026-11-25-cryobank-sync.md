# 2026-11-25 服务器升级：Cryobank 目录同步、GTS 阳性结果、插件多环境

按 [update-code-only.md](../update-code-only.md) 执行：只更新代码，服务器数据原地保留。

## 本次变更

| 功能 | 说明 |
|---|---|
| 同步 Cryobank | 任务页新增“同步 Cryobank”卡片：服务器直接读取 Cryobank 公开目录接口（无需插件、无需登录），与现有记录比对：新捐献者排队采集（优先级 800，低于手动 900）；仍在售的记录直接写入目录里的库存 / 价格；目录里消失、但还未标为售罄或已下架的记录先标为“目录缺失”，再排队重新采集以确认状态。可设“数量上限”试跑，可勾选是否包含 Batch-only 捐献者 |
| 新捐献者标记 | 记录列表中最近一次同步发现的新捐献者显示 `New` 标记；记录新增“首次发现时间” |
| 可用状态 | 目录中缺失（`listing.status = missing`）的捐献者计为“不可用·售罄” |
| GTS 阳性结果 | 基因报告中的 POSITIVE 行（纯合 / 半合子 / 同一基因两个变异）现在会保留，并在资料 HTML / PDF 中置顶、警示显示，附说明文字。启动时自动用新解析器重读已有报告，手工整理的携带者结果优先 |
| 资料 PDF | 家族史很长时增加一档更紧凑的排版，避免溢出 |
| 插件多环境 | 插件可同时保存多个配对（如本地与线上），在弹窗或选项页一键切换，无需重新配对；**原有配对自动迁移为一个环境** |

数据库迁移：

- `0008_cryobank_sync`：新表 `sync_runs`；`records` 新增 `first_seen_at`（按历史采集时间回填）与 `listing`（jsonb）。
- `0009_availability_missing`：重建 `records.availability` 生成列，加入“目录缺失 → 售罄”规则。记录多时这一步要重写整张表，约几秒到几十秒。

## 升级

这是第一次使用 `deploy/update.sh`，服务器上还没有这个脚本，所以本次这样做：

```bash
ssh deploy@你的服务器
cd /opt/bb-data-portal
git log --oneline -1          # 记下当前提交，回滚用：deploy/update.sh --rollback 这次无历史可用
git pull                      # 拉到 35c9605 或更新
deploy/update.sh --rebuild    # 导出数据库 → 构建 → 重启 → 健康检查
```

以后的发布直接 `scripts/push-update.sh`（本机）或 `deploy/update.sh`（服务器）。

## 验证

```bash
docker compose exec postgres psql -U bb bb -c "\d sync_runs"
docker compose exec postgres psql -U bb bb -c "select availability, count(*) from records group by 1 order by 1;"
docker compose logs --tail 100 web | grep -iE "boot|gts|rederive|rror"
```

页面：

1. **任务页 → 同步 Cryobank**：数量上限填 `5` 试跑一次，卡片显示新增 / 消失 / 更新的统计，新捐献者出现在任务队列里。
2. **记录列表**：新同步到的捐献者带 `New` 标记；“可用状态”筛选正常。
3. 打开一个 GTS 报告里有 POSITIVE 结果的记录，导出资料 PDF：阳性项排在携带者列表最前，带警示说明。
4. **插件**：设置页下载新 zip → 覆盖解压 → `chrome://extensions` 重新加载。选项页“已保存的配对”中应能看到原来的服务器；可以再添加本地环境，并在弹窗中切换。

## 回滚

本次的回滚：`deploy/update.sh -r <升级前记下的提交>`（本次是首次使用脚本，历史里没有可回退的记录，所以 `--rollback` 不适用）。两项迁移只新增表 / 列，旧代码可以直接运行；旧代码不认识的 `listing` 缺失规则仍会体现在生成列上（缺失的记录显示为售罄），不影响使用。插件新版本与旧服务器兼容，无需回退。
