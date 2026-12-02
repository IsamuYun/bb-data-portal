# 2026-12-02 服务器升级：PDF 报告全文搜索

按 [update-code-only.md](../update-code-only.md) 执行：只更新代码，服务器数据原地保留。

## 本次变更

| 功能 | 说明 |
|---|---|
| PDF 报告全文搜索 | 记录列表新增“PDF 报告全文”搜索框：在捐献者的报告 PDF（GTS 基因报告、FairFax 基因检测报告、病史报告、详细资料、个人随笔）原文中查找，如 `Beacon 787`、`Custom Beacon`、`SMN1`。不区分大小写，换行和多余空格不影响匹配，`%` `_` 按普通字符匹配。可与来源、基因筛查、可用状态、身高等筛选同时使用 |
| 命中显示 | 每条命中的记录下方列出命中的报告和命中位置前后的原文，关键词高亮；点报告名在新标签页打开该 PDF |
| 报告文字提取 | 插件采集、手动上传 / 替换报告 PDF 时自动提取文字。服务器启动时在后台补提取已有报告（只做一次）。照片集 PDF 不提取 |

为什么需要：Beacon（Fulgent 公司）等非 GeneAware 报告的检测名称只写在 PDF 里，结构化字段中查不到。本机数据中 Beacon 出现在 56 份 Cryobank GTS 报告、18 份 FairFax 基因检测报告和 45 份 FairFax 病史报告里。

数据库迁移（启动时自动执行）：

- `0010_media_text`：`media` 新增 `text` 列（报告文字。null = 尚未提取，空字符串 = 无文字层或无法读取）。只加列，瞬间完成。
- `0011_media_text_trgm`：启用 PostgreSQL 扩展 `pg_trgm`，并在 `media.text` 上建 GIN 三元组索引，加速包含式搜索。`postgres:16-alpine` 镜像自带该扩展，无需另外安装。

## 升级

### 1. 本机：提交并推送

本次改动目前还在本机工作区，没有提交。先自检，再提交到 main 并推送：

```bash
cd ~/Projects/React/bb-data-portal
pnpm typecheck && pnpm test
git add apps/web packages/db docs/upgrades/2026-12-02-pdf-fulltext-search.md
git commit -m "records: full-text search of report PDFs"
git push origin main
```

**新增的迁移文件必须一起提交**：`packages/db/drizzle/0010_media_text.sql`、`0011_media_text_trgm.sql` 和 `meta/0010_snapshot.json`、`meta/0011_snapshot.json`。漏提交的话，服务器上不会有 `text` 列，记录页会报错。

### 2. 更新服务器（两种方式任选其一）

```bash
scripts/push-update.sh          # 方式 A：本机一条命令
```

```bash
ssh deploy@你的服务器            # 方式 B：登录服务器
cd /opt/bb-data-portal
deploy/update.sh
```

脚本列出的新迁移应为 `0010_media_text.sql` 和 `0011_media_text_trgm.sql`。确认后输入 `y`，最后显示 `✓ live at <提交>` 即完成。网站只在 web 容器重启时中断约 10–40 秒。

### 3. 等待后台补提取完成

重启后，服务器会在后台读取所有已有报告 PDF 的文字。本机约 2,400 份报告用了几分钟，服务器上耗时取决于报告数量和 CPU。这期间网站照常可用，只是还没提取到的报告暂时搜不到。完成后日志会出现一行：

```
[boot] media text: N 份 PDF 报告已提取全文（M 份无文字层/无法读取，需 OCR 才能搜索）
```

```bash
docker compose logs -f web | grep --line-buffered -E "media text|rror"
```

只在 `text` 为空（null）的报告上运行，所以以后重启不会重复提取。如果中途重启，会从没提取完的报告接着做。

## 验证

```bash
# 两项迁移与索引
docker compose exec postgres psql -U bb bb -c "\d media" | grep -E "text|trgm"

# 提取进度：已提取 / 报告 PDF 总数（补提取完成后两数相等），以及无文字层的份数
docker compose exec postgres psql -U bb bb -c "
  select count(*) filter (where text is not null) as extracted,
         count(*) filter (where text = '')         as no_text,
         count(*)                                   as total
  from media
  where mime = 'application/pdf' and coalesce(field_key, '') not in ('photoSetPdf', 'adulthoodPhotos');"

# 抽查：用到 Beacon 787 检测的捐献者数（本机数据为 14）
docker compose exec postgres psql -U bb bb -c "
  select count(distinct record_id) from media where text ilike '%Beacon 787%';"
```

页面：

1. **记录列表**：在“PDF 报告全文”中输入 `Beacon 787` 并点“筛选”。列表只剩用过该检测的捐献者，每条下方显示 “GTS 基因报告 …Beacon 787-Expanded Carrier Screening Panel…”，关键词高亮。
2. 点命中行里的报告名，在新标签页打开对应 PDF。
3. 再叠加一个筛选（如“可用状态：可购买”）后翻页，搜索词保留在翻页链接里。
4. 手动给某条记录上传一份报告 PDF，再搜索其中的一个词，应能立刻搜到。

## 注意

- **扫描件搜不到**：没有文字层的 PDF（本机 42 份，大多是 Cryobank 病史报告）提取结果为空，要支持需另外加 OCR。
- **空间**：报告文字约占数据库 30 MB，加上索引。升级前 `update.sh` 导出的数据库备份会相应变大。
- **常见词较慢**：像 `SMN1` 这样几乎每份报告都有的词，约 0.5–0.8 秒才出结果；具体检测名（如 `Beacon 787`）约 0.1–0.3 秒。

## 回滚

```bash
deploy/update.sh --rollback
```

两项迁移只新增列、索引和扩展，旧代码可以直接在新表结构上运行，数据不用动。回滚后记录页没有全文搜索框，`media.text` 列保留但不再更新。之后重新升级时，回滚期间新上传的报告 `text` 为空，启动时的补提取会自动补上。

**不要手动删除 `text` 列或索引**：迁移记录仍会标记为已执行，重新升级时不会再把它们加回来，记录页会报错。如果真要连表结构一起回到升级前，按 [update-code-only.md](../update-code-only.md) 第四节“连数据库一起回到更新前”，用升级前自动导出的备份恢复。
