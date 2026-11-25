# 服务器功能更新（只同步代码，不同步数据）

本机开发好的新功能发布到外网服务器时用本文。**只有代码会到服务器**，两边的数据各自独立：

| 会同步 | 不会同步（两边各自保留） |
|---|---|
| 仓库里的代码：后台、解析/翻译逻辑、插件源码（镜像内打包的插件 zip） | 数据库内容：记录、任务、设备、用户、字典、翻译缓存 |
| 数据库**表结构**：新迁移在服务器启动时自动执行（只改结构，数据原地保留） | `media` 卷（照片、报告 PDF）、`exports` 卷 |
| seed 里定义的默认配置：平台、Recipe 新版本、字典新词条（只补不删，见文末） | 服务器的 `.env`（密钥、域名、模型 key） |
| 解析规则：启动时会用新代码重新解析服务器**自己已有**的原始数据（如报告 / 基因检测字段），不会引入本机数据 | |

为什么本机数据不会被带过去：代码经 GitHub 传到服务器，`.env`、`data/`、`backups/` 都在 `.gitignore` 里，Docker 卷也不在仓库中；本机数据库只存在于本机 Docker 卷里。

相关脚本：

- `deploy/update.sh`：在服务器上运行。拉取代码 → 列出变更、新迁移 → 确认 → 导出一份数据库 → 构建新镜像（构建期间旧版本照常服务）→ 重启 web → 等待健康检查 → 记录历史。
- `scripts/push-update.sh`：在本机运行。确认 main 已提交并推送，然后通过 SSH 在服务器上执行 `deploy/update.sh`。

---

## 一、一次性准备

**服务器**（已按 [deploy-ubuntu-24.md](deploy-ubuntu-24.md) 部署好的前提下）：

```bash
ssh deploy@你的服务器
cd /opt/bb-data-portal
git pull                     # 第一次需要手动拉一次，把 deploy/update.sh 拉下来
deploy/update.sh --rebuild   # 代码已是最新，用 --rebuild 完成这一次的构建与重启
```

之后每次发布直接用下面第二节的步骤，不要再手动 `git pull`（脚本会自己拉取，并对比更新前后的变化）。

**本机**（可选，用于一条命令完成发布）：在项目根目录新建 `.deploy.local`（已加入 `.gitignore`）：

```bash
DEPLOY_HOST=deploy@你的服务器IP或域名
DEPLOY_DIR=/opt/bb-data-portal
```

并确认 `ssh deploy@你的服务器` 能免密登录。

---

## 二、每次发布

### 1. 本机：合并到 main 并推送

```bash
cd ~/Projects/React/bb-data-portal
pnpm typecheck && pnpm test           # 发布前自检
git checkout main
git merge --ff-only feat/你的分支
git push origin main
```

功能分支上有未提交的改动时，先 `git add` + `git commit`。

### 2. 更新服务器（两种方式任选其一）

**方式 A：本机一条命令**

```bash
scripts/push-update.sh        # 推送 main（如有未推送提交）→ SSH 到服务器执行 update.sh，确认后开始
scripts/push-update.sh -y     # 不再询问
```

**方式 B：登录服务器手动执行**

```bash
ssh deploy@你的服务器
cd /opt/bb-data-portal
deploy/update.sh
```

脚本会先显示：

```
→ changes 932dbd3 → d63257f
d63257f Update backup script
2311129 records: availability status, Purchase vials, ...

new database migrations (applied automatically on boot):
  packages/db/drizzle/0007_records_availability.sql
• the browser extension changed: re-download the zip from Settings and reload it in chrome://extensions
apply this update? [y/N]
```

看清本次的提交和迁移后输入 `y`。最后显示 `✓ live at <提交>` 表示完成。整个过程网站只在 web 容器重启时中断约 10–40 秒。

常用选项：

| 命令 | 作用 |
|---|---|
| `deploy/update.sh -r <分支/标签/提交>` | 更新到指定版本，而不是 origin/main |
| `deploy/update.sh --rebuild` | 代码没变也重新构建并重启（手动 `git pull` 过之后用） |
| `deploy/update.sh --status` | 当前线上提交 + 最近的更新历史（`.deploy/history.log`） |
| `deploy/update.sh --rollback` | 代码回到上一次成功更新前的版本（见第四节） |
| `SKIP_BACKUP=1 deploy/update.sh` | 跳过更新前的数据库导出（不建议） |

### 3. 更新后检查

```bash
docker compose ps                                      # web 为 healthy
docker compose logs --tail 80 web | grep -E "boot|seed|rror"
curl -s https://你的域名/api/health                     # {"ok":true}
```

- 打开后台，抽查本次新功能。
- 如果脚本提示插件有变化：后台 **设置** →“下载插件 zip” → 解压覆盖原目录 → `chrome://extensions` 点插件的“重新加载”。**不需要重新配对。**
- 如果提示 `.env.example` 或 compose 文件有变化：对照 `git diff <旧提交> <新提交> -- .env.example`，把新变量补进服务器 `.env`，再 `docker compose up -d`。
- 本次版本如有专项说明，见 `docs/upgrades/` 下对应日期的文档。

---

## 三、脚本做了哪些保护

- **服务器有本地改动就停下**：服务器上不应直接改仓库文件；有改动时脚本会列出并退出，不会覆盖。
- **磁盘少于 3 GB 就停下**：镜像构建需要空间，先执行 `docker image prune -f`。
- **更新前导出数据库**：`backups/pre-update/<时间>-<旧提交>.sql.gz`，保留最近 10 份（`KEEP_DUMPS` 可改）。只导出数据库，因为更新不会动照片和报告文件；完整备份仍由每天的 `deploy/backup-cron.sh` 负责。
- **先构建后切换**：构建失败时代码自动切回原版本，线上服务不受影响。
- **健康检查**：重启后最多等 300 秒（`HEALTH_TIMEOUT`），不健康就打印日志并提示回滚命令。

---

## 四、回滚

### 只回滚代码（大多数情况）

```bash
cd /opt/bb-data-portal
deploy/update.sh --rollback
```

本项目的迁移基本都是只新增字段 / 表，旧代码可以直接在新表结构上运行，数据不用动。回滚后注意：

- 如果新版本 seed 激活了新的 Recipe，到后台 **平台与 Recipe** 把对应平台的 Recipe 切回上一个版本。
- 回滚后再执行 `deploy/update.sh` 会重新更新到最新的 origin/main。

### 连数据库一起回到更新前（迁移出错、数据异常时）

⚠ 更新之后新采集、新编辑的数据会丢失。照片 / 报告文件不受影响。

```bash
cd /opt/bb-data-portal
ls -t backups/pre-update/ | head -3              # 找到本次更新前的导出，文件名里带旧提交号
DUMP=backups/pre-update/<文件名>.sql.gz
OLD=<文件名里的提交号>

docker compose stop web
docker compose exec -T postgres psql -U bb -d postgres -v ON_ERROR_STOP=1 \
  -c 'DROP DATABASE IF EXISTS bb;' -c 'CREATE DATABASE bb;'
gunzip -c "$DUMP" | docker compose exec -T postgres psql -U bb -d bb -v ON_ERROR_STOP=1 -q
git checkout --detach "$OLD"
docker compose up -d --build
```

（`.env` 里改过 `POSTGRES_USER` / `POSTGRES_DB` 的，把命令里的 `bb` 换成对应值。）

---

## 五、常见问题

**seed 会不会覆盖服务器上的数据？** 不会覆盖已有数据。启动时的 seed 只做：管理员不存在时创建；平台 / Recipe 缺失时补上，需要新字段时在**当前激活的 Recipe 基础上派生新版本**（保留后台手改内容）；字典只补新词条。日志里每次都出现 `seed: cryobank model-summary fields retired`，属正常。

**本机测试数据会被带过去吗？** 不会。见本文开头。反过来，服务器的数据也不会回到本机；想在本机复现线上问题，用 `scripts/backup.sh` 在服务器备份后，在本机 `scripts/restore.sh` 恢复（会替换本机数据）。

**构建很慢或失败（大陆机房）？** 见 deploy-ubuntu-24.md 9.3 的镜像源设置，或在本机构建后 `docker save bb-data-portal-web | ssh deploy@服务器 docker load`，再在服务器执行 `docker compose up -d web`。

**提示 `local main has diverged from origin/main`？** 服务器上有人在 main 上做了提交。确认那些提交不需要后：`git checkout main && git reset --hard origin/main`，再重新执行脚本。
