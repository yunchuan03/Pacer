# Supabase 与公网部署指南

本指南介绍如何将 AItask 从「本地零配置模式」升级为「Supabase 云端 PostgreSQL + 单人口令门禁」的公网单人部署，随时随地（含手机 PWA）安全访问自己的任务工作台。

> 定位不变：**单用户个人工作台**。口令门禁不是多租户账号体系，只用于防止公网上的陌生人访问你的数据。

---

## 1. 架构总览

### 本地模式（默认，零配置）

```text
浏览器 ──► Next.js (localhost:3000) ──► FastAPI (localhost:8000) ──► SQLite (backend/ai_task_management.db)
```

- 无需数据库、无需口令：`AITASK_DATABASE_URL` 与 `AITASK_ACCESS_PASSCODE` 均留空即可；
- 首次启动自动建库、创建默认本地用户（ID=1）。

### 公网模式（Supabase + 单人口令）

```text
浏览器 / 手机 PWA
   │  HTTPS + X-Access-Passcode（解锁后自动携带）
   ▼
Next.js 前端（常驻 Node.js 服务或自建 Docker）
   │  服务端 Pi-Kernel：BACKEND_INTERNAL_URL + AITASK_ACCESS_PASSCODE
   ▼
FastAPI 后端（Render / Railway / Fly.io / 自建 Docker）
   │  AITASK_DATABASE_URL（sslmode=require）
   ▼
Supabase PostgreSQL（Session Pooler :5432 或直连）
```

关键开关只有两个：

| 环境变量 | 留空（本地） | 配置后（公网） |
| --- | --- | --- |
| `AITASK_DATABASE_URL` | 自动使用本地 SQLite | 连接 Supabase PostgreSQL |
| `AITASK_ACCESS_PASSCODE` | 门禁关闭，全接口放行 | 自动开启全接口口令校验 |

---

## 2. Supabase 数据库准备

1. 在 [supabase.com](https://supabase.com) 创建项目（免费档即可），记录数据库密码与项目区域。
2. 打开项目控制台顶部 **Connect** 面板，复制 Connection String。**强烈推荐 Session Pooler（端口 5432）或直连（Direct connection）**：

   ```text
   postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
   ```

   - Session Pooler 兼容 IPv4，适合 Render / Railway / Fly.io 等托管平台（Supabase 直连地址通常仅 IPv6）；
   - 不建议使用 Transaction Pooler（端口 6543）：事务级复用连接与 SQLAlchemy 会话级特性兼容性差。

3. 注意项：
   - **保留 `?sslmode=require`**，Supabase 强制 TLS；
   - **密码需 URL 编码**：含 `@`、`:`、`/`、`#`、`%` 等特殊字符时先转义（如 `@` → `%40`、`#` → `%23`），否则连接串解析错误；
   - 控制台若给出 `postgres://` 前缀（部分平台风格）也可直接使用，后端启动时会自动转换为 `postgresql://`。

4. **无需手动建表或创建 ENUM 类型**：
   - 后端所有模型枚举均采用 `native_enum=False`（普通 VARCHAR + 约束），与 SQLite / PostgreSQL 双方言兼容，不会在 PG 中创建原生 ENUM 类型；
   - 首次启动时 `initialize_database()` 自动建表、创建默认用户（ID=1）。PostgreSQL 默认不从环境变量复制 AI 密钥。若要将模型配置单独保存在运行 FastAPI 的设备上，设置 `AITASK_LOCAL_AI_CONFIG_PATH=data/pacer-models.db`。只有明确希望把环境变量中的 AI 配置初始化到云端时，才留空本机路径并设置 `AITASK_SEED_POSTGRES_AI_CONFIG=true`。
   - 非 SQLite 连接自动启用 `pool_pre_ping=True` 与 `pool_recycle=300`，可自动剔除被 Supabase 断开的空闲连接。
   - PostgreSQL 自举时会在 AItask 表上启用行级安全（RLS）。桌面端 FastAPI 使用 Connect 面板提供的表所有者连接串。只使用桌面端时可以关闭 Data API。使用 Android 直连同步时，按[手机同步配置](./Android打包与双端同步指南.md#手机同步配置)启用专用 `pacer_sync` 接口。[Supabase Data API 安全指南](https://supabase.com/docs/guides/database/secure-data)

自动建表会为新数据库初始化工作台。原有 SQLite 数据需要单独迁移。复制前暂停旧库写入，确认目标工作区为空，按依赖顺序保留原 ID 导入，校准 PostgreSQL 自增序列并核对数据。原库保留作快照，切换后不会继续接收云端写入。

### 桌面 Web 与离线 Android 共用云库

- 在 `backend/.env.local` 中设置 `AITASK_DATABASE_URL` 与 `AITASK_ACCESS_PASSCODE`，在 `nextjs-app/.env.local` 设置同一访问口令。后端按 `backend/.env`、`backend/.env.local`、进程环境变量的顺序覆盖配置。Docker Compose 从仓库根目录的 `.env` 读取变量。
- 可按 [Supabase 的 SSL 连接说明](https://supabase.com/docs/guides/database/connecting-to-postgres#ssl)下载数据库根证书。使用 `sslmode=verify-full` 时，同时设置 `sslrootcert` 指向证书文件。若证书放在 `backend/data/supabase-ca.pem`，源码启动使用本机绝对路径，Compose 使用挂载后的 `/app/data/supabase-ca.pem`。
- 安装[全部手机同步迁移并关联 Auth 账号](./Android打包与双端同步指南.md#手机同步配置)。Web 的工作区访问口令和 Android 的应用账号密码分别设置。只使用离线版 APK 时，无需将桌面后端开放到公网。
- 可先在一端新建一条测试灵感，在另一端刷新并编辑，再回到原端确认变化。核对任务状态、剩余分钟数、推迟时间及历史工时，检查待确认冲突。Android 的 AI 对话、模型密钥和未发送草稿留在设备上。

---

## 3. 后端环境变量配置与启动

以 `backend/.env.example` 为模板，公网部署重点配置以下四项：

```env
# ① Supabase PostgreSQL（Session Pooler 5432）
AITASK_DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require

# ② 单人口令：设置强口令即自动开启全接口校验（白名单 /、/health、/auth/passcode/* 除外）
AITASK_ACCESS_PASSCODE=your_strong_passcode_here

# ③ CORS：填前端正式域名，JSON 数组、带协议头、末尾不带斜杠
AITASK_CORS_ORIGINS=["https://your-app.vercel.app"]

# ④ 可选。若要让下方模型密钥和后续设置变更只写入本机，使用持久化的本机路径
AITASK_LOCAL_AI_CONFIG_PATH=data/pacer-models.db
AITASK_OPENAI_API_KEY=your_api_key_here
AITASK_OPENAI_API_BASE_URL=https://api.openai.com/v1
AITASK_OPENAI_MODEL=gpt-4o-mini
```

口令校验方式（二选一，前端解锁后自动携带）：

- `X-Access-Passcode: <口令>`
- `Authorization: Bearer <口令>`

### Render / Railway / Fly.io

1. 选择 `backend/` 目录构建（自带 Dockerfile，基于 `python:3.11-slim`）；
2. 在平台环境变量面板填入上述四项（无需 `.env` 文件）；
3. 启动命令保持镜像默认：

   ```bash
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```

   镜像默认读取平台注入的 `PORT`，缺省时使用 8000；
4. 健康检查路径可设为 `/health`（免口令，返回 `passcode_enabled` 状态）。

### 自建 Docker

```bash
cp backend/.env.example backend/.env
# 编辑 backend/.env 填入上述四项
docker build -t aitask-backend ./backend
docker network create aitask
docker run -d --name aitask-backend --network aitask -p 127.0.0.1:8000:8000 \
  --env-file ./backend/.env aitask-backend
```

> 如果启用了本机模型配置或使用挂载的根证书，保留 `./backend/data:/app/data` 数据卷。单独运行容器时给上述命令加上 `-v "$PWD/backend/data:/app/data"`。
> 用 Nginx 或 Caddy 为前端和后端分别提供 HTTPS。上面的容器端口只绑定到宿主机回环地址，供同机反向代理转发。

---

## 4. 前端环境变量配置与部署

以 `nextjs-app/.env.example` 为模板：

```env
# 浏览器访问后端的公网地址（HTTPS，末尾不带斜杠）
NEXT_PUBLIC_API_URL=https://your-backend.onrender.com

# Next.js 服务端访问后端的地址（Pi-Kernel SSE 接口 /api/pi/* 使用）
# 托管平台无内网时与 NEXT_PUBLIC_API_URL 相同即可；Docker 内网可用 http://backend:8000
BACKEND_INTERNAL_URL=https://your-backend.onrender.com

# 仅服务端环境变量（不带 NEXT_PUBLIC_ 前缀，不会打包进浏览器代码）
# 后端开启口令门禁时，配置与后端 AITASK_ACCESS_PASSCODE 完全一致的值
AITASK_ACCESS_PASSCODE=your_strong_passcode_here
```

三个变量的分工：

| 变量 | 使用方 | 作用 |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | 浏览器 | 所有业务 API 请求的基地址（构建时注入，改动后需重新构建） |
| `BACKEND_INTERNAL_URL` | Next.js 服务端 | Pi-Kernel 读取激活 AI 配置的后端地址，优先级高于 `NEXT_PUBLIC_API_URL`，兜底 `http://127.0.0.1:8000` |
| `AITASK_ACCESS_PASSCODE` | Next.js 服务端 | 校验所有 `/api/pi/*` 请求的访问口令，并用于 Pi-Kernel 访问后端；后端未开门禁时留空 |

### Vercel

Pi-Kernel 的会话保存在 Next.js 进程内，建立会话、发送消息和取消请求都依赖同一个进程。完整部署使用一个常驻 Next.js 实例。若把页面托管在 Vercel，需将 `/api/pi/*` 请求转发到同一常驻实例，并保留口令请求头和 SSE 流。修改 `NEXT_PUBLIC_*` 变量后需重新构建前端，并将前端正式域名加入后端 `AITASK_CORS_ORIGINS`。

### 自建 Docker

```bash
docker build --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
  -t aitask-frontend ./nextjs-app
docker run -d --name aitask-frontend --network aitask -p 127.0.0.1:3000:3000 \
  --env-file ./nextjs-app/.env.local \
  aitask-frontend
```

在 `nextjs-app/.env.local` 设置 `BACKEND_INTERNAL_URL=http://aitask-backend:8000`，并填入与后端一致的 `AITASK_ACCESS_PASSCODE`。这两个变量在运行时读取。浏览器 API 地址由 `--build-arg NEXT_PUBLIC_API_URL=...` 在构建时注入。

也可使用仓库根目录的 Compose。将后端环境变量和 `NEXT_PUBLIC_API_URL=https://api.example.com` 写入同一个本地环境文件，然后运行：

```bash
docker compose --env-file backend/.env up --build -d
```

Compose 将同一个口令传给两个服务，服务端内网地址为 `http://backend:8000`。留空数据库连接串时使用挂载的 SQLite 文件。

---

## 5. 公网访问验证清单

按顺序逐项验证（假设后端 `https://api.example.com`，前端 `https://app.example.com`）：

1. **健康检查**：

   ```bash
   curl https://api.example.com/health
   # → {"status":"ok","passcode_enabled":true}
   ```

2. **门禁状态**：

   ```bash
   curl https://api.example.com/auth/passcode/status
   # → {"enabled":true}   （本地未设口令时为 false）
   ```

3. **无口令访问被拦截**：

   ```bash
   curl -i https://api.example.com/projects/
   # → HTTP 401，body: {"detail":"访问口令无效或未提供","code":"PASSCODE_REQUIRED"}
   ```

4. **带口令解锁成功**：

   ```bash
   curl -i https://api.example.com/projects/ -H "X-Access-Passcode: your_strong_passcode_here"
   # → HTTP 200
   curl -X POST https://api.example.com/auth/passcode/verify \
     -H "Content-Type: application/json" -d '{"passcode":"your_strong_passcode_here"}'
   # → {"enabled":true,"valid":true}
   ```

5. **浏览器端**：打开前端域名，首次访问应弹出口令解锁页；输入口令后项目列表、日程、设置均正常加载，AI 需求澄清对话（Pi-Kernel SSE）可正常流式回复。
   同时确认未解锁时请求 `/api/pi/sessions` 返回 HTTP 401，解锁后能建立会话并收到 SSE 回复。
6. **PWA 添加到主屏幕**：手机浏览器（HTTPS 必需）打开前端 → 菜单「添加到主屏幕」→ 从主屏幕以独立窗口启动 PathWise，确认口令解锁与数据加载正常。

---

## 6. 常见问题排查

| 症状 | 原因与处理 |
| --- | --- |
| 启动报 `could not translate host name` / 连接超时 | 托管平台多为 IPv4-only，Supabase 直连地址仅 IPv6。改用 **Session Pooler（5432）** 连接串。 |
| 密码认证失败但密码确认无误 | 密码含特殊字符未 URL 编码（`@` → `%40` 等）；或误用了 Transaction Pooler 的用户名格式。核对 Connect 面板完整连接串。 |
| 运行一段时间后报 `SSL connection has been closed unexpectedly` / `server closed the connection` | 云端空闲断连。后端已内置 `pool_pre_ping` + `pool_recycle=300` 自动重连；若仍频繁出现，确认使用的是 Session Pooler 而非 Transaction Pooler（6543），并可下调 `AITASK_DB_POOL_SIZE`。 |
| 浏览器控制台 CORS 报错、请求被浏览器拦截 | 后端 `AITASK_CORS_ORIGINS` 未包含前端正式域名。必须为 JSON 数组、带 `https://` 协议头、末尾不带斜杠，如 `["https://your-app.vercel.app"]`；改动后重启后端。401 响应同样携带 CORS 头，前端才能识别并弹出解锁页。 |
| 前端所有请求 401、解锁页输入口令仍无效 | 前后端口令不一致（注意首尾空格会被剔除）；或浏览器缓存了旧口令，清除站点存储后重新解锁。 |
| AI 对话报「获取激活 AI 配置失败 (HTTP 401)」 | Pi-Kernel 服务端 401：Next.js 部署环境缺少 `AITASK_ACCESS_PASSCODE`，或与后端值不一致。该变量仅服务端读取，配置后需重启/重新部署前端。 |
| AI 对话报「未找到激活的 AI 配置」(404) | 先检查 `AITASK_LOCAL_AI_CONFIG_PATH` 和对应的数据卷。若希望密钥留在本机，先指定此路径再重启后端，随后在「设置 → AI 模型配置」中创建并激活配置。 |
| Pi-Kernel 请求打到了 127.0.0.1 导致失败 | 托管平台未配置 `BACKEND_INTERNAL_URL`，兜底值指向本机。将其设为后端公网地址（或 Docker 内网地址）。 |
| 改了 `NEXT_PUBLIC_API_URL` 但浏览器仍请求旧地址 | 该变量构建时内联，Vercel 需 Redeploy，Docker 需重新 build 镜像。 |
| PWA 无法安装 / 添加到主屏幕失败 | PWA 要求 HTTPS（localhost 除外）。确认前端通过 HTTPS 域名访问，`/manifest.json` 可正常加载。 |

---

## 安全提醒

- 口令请使用足够长度的随机字符串（建议 ≥ 16 位），前后端与 Next.js 服务端三处保持一致；
- 仓库根目录、后端、前端和手机工作台的本机环境文件均已被 `.gitignore` 忽略，切勿提交真实口令、数据库密码、含密钥的 SQLite 文件或 API Key；
- 更换口令后需同步更新后端、Next.js 服务端两处环境变量，并在浏览器端重新解锁。
