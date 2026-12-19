# Android 打包与双端同步指南

本指南介绍如何打包 PathWise Android APK。默认安装包内置手机工作台，可离线使用。传入 `-ServerUrl` 时，安装包打开指定的移动网页版。

---

## 1. 手机工作台与移动网页版

默认安装包将项目、任务、日程和灵感写入手机。用户主动使用 AI 整理时，手机通过 HTTPS 直接请求已配置的模型服务。已关联工作区的手机在联网时自动同步已保存的数据。

使用 `-ServerUrl` 打包的移动网页版与桌面浏览器共用以下服务。

```text
Android App（Capacitor 壳）                 桌面端浏览器
   │ 加载云端 /m 入口                           │ 访问桌面端 /
   │ 原生状态栏 / 震动 / 切前台恢复同步          │ 切前台恢复同步
   └──────────────┬────────────────────────────┘
                  ▼
      Next.js 前端（Vercel / Docker）
        ├── /m/*       独立移动端界面（今日 / 灵感 / 项目 / 设置）
        ├── /*         桌面端三栏工作台
        └── /api/pi/*  服务端 Pi-Kernel 对话接口
                  ▼
      FastAPI 后端（Render / Railway / Docker）
        ├── /projects, /tasks, /schedules, /user-persona ...
        └── /sync/summary & /sync/states/*（对话与草稿云端同步 + 同步指纹）
                  ▼
      Supabase PostgreSQL（单一事实来源）
```

---

## 2. 双端同步覆盖范围

步调默认安装包绑定 Supabase 后，同步已保存的项目、阶段、任务、子任务、日程、习惯、偏好和灵感。手机的模型配置、AI 对话和未发送草稿保存在设备上。「同步与备份」也可以导出本机记录，或在空工作区中从 JSON 恢复。

下表适用于使用同一套云端服务的移动网页版与桌面网页版。

| 数据类型 | 同步方式 | 说明 |
| --- | --- | --- |
| 项目 / 阶段 / 任务 / 子任务 / 日程 / 剩余工作量 / 习惯 / 偏好 / AI 配置 / 长期画像 | 服务端直写 + 切前台指纹同步 | 切回 App 前台或恢复网络时自动比对 `GET /sync/summary` 的 `revision`，有变更即静默刷新 |
| AI 灵感梳理与需求澄清对话、未发送草稿、待立项表单 | 本地即时缓存 + 云端防抖同步 | 落库 `workspace_sync_states`，按时间戳 Last-Write-Wins 防弱网乱序覆盖；手机聊一半、电脑接着聊；立项完成后双端同步清理 |

### 手机同步配置

1. 让桌面端 FastAPI 使用同一个 Supabase PostgreSQL 数据库。新库先启动桌面后端一次，创建工作区表和默认用户。已有 SQLite 数据需要先迁移到该项目。
2. 按时间顺序执行[手机同步接口](../supabase/migrations/20261202000000_device_workspace.sql)、[历史工时](../supabase/migrations/20261203000000_event_work_log.sql)、[删除冲突保护](../supabase/migrations/20261217000000_protect_device_deletes.sql)和[任务剩余量与推迟时间](../supabase/migrations/20261219000000_task_planning_progress.sql)。已关联目标项目的 Supabase CLI 也可以用 `supabase db push` 一次应用待执行的迁移。旧版同步接口无法保存剩余分钟数和推迟时间，手机会保留本地改动并提示更新。选择的路线或手动微调的任务时长只在当前设备当天生效，固定后的日程参与同步。在项目设置中启用 Data API，步调专用项目只需在 Exposed schemas 中填写 `pacer_sync`。保留 `pacer_sync_private` 为私有 schema。
3. 在 Supabase 的 Authentication → Users 创建一个可用邮箱和密码登录的账号。使用 SQL Editor 将它关联到现有步调用户。下面示例使用默认工作区 `default_user`，请替换邮箱和用户名：

   ```sql
   insert into pacer_sync_private.workspace_accounts (auth_user_id, pacer_user_id)
   select a.id, p.id
   from auth.users a
   cross join public.users p
   where lower(a.email) = lower('your-email@example.com') and p.username = 'default_user';
   ```

4. 若手机已有数据，先在「设置 → 同步与备份」导出 JSON 备份。填入 Supabase Project URL、Publishable Key 和刚创建的应用账号邮箱及密码，选择「登录并连接」。确认状态显示「跨端已同步」。手动填写公开密钥时也可使用旧版 `anon` key。数据库连接串、数据库密码和服务端密钥只保留在服务端。

自用 APK 可在 `nextjs-app/mobile-app/.env.local` 填写以下两项，重新打包后登录页会预填地址与公开密钥。发布通用 APK 前移除这两项并重新构建。不要在此文件填写邮箱、登录密码、服务端密钥或 Web 访问口令。

```env
PACER_SUPABASE_URL=https://your-project-ref.supabase.co
PACER_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_public_key
```

联网后手机保存时自动推送，前台每 30 秒检查云端，也可点「立即同步」。Web 工作台在前台每 8 秒检查变更。出现「有修改待确认」时，先检查子任务、任务和阶段，再处理项目。若另一端新增了子项，先采用云端版本并确认新增内容，再决定是否重新删除整个项目。

已有旧版后端绑定可以继续同步。解除旧绑定后可选择连接 Supabase。本机记录会保留，首次连接会和目标工作区核对现有记录，冲突由用户选择保留本机还是云端。Supabase 绑定用于工作区数据。项目阶段的服务端 AI 和 APK 发布使用各自的服务。

以后可在 `mobile-app/deviceSyncProviders.js` 加入其他同步提供方。提供方负责身份验证和交换数据，手机端继续使用现有离线队列。`exchange(changes, signal)` 接收同一套记录变更，返回 `records`、`accepted` 和 `conflicts`。

---

## 3. 一键打包 Android APK

### 前置准备

安装 Android Studio（含 JBR 与 Android SDK），或配置 `JAVA_HOME` 与 `ANDROID_HOME`。如需绑定公网地址，先按 [Supabase 与公网部署指南](./Supabase与公网部署指南.md) 部署前后端。

### 方式 A：绑定云端固定地址打包

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-android.ps1 -ServerUrl "https://your-app.vercel.app/m"
```

### 方式 B：内置本机工作台（默认）

不传 `-ServerUrl` 时，APK 内置今日、项目、灵感和设置页面。启动时从手机读取数据，保存时直接写入手机。

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-android.ps1
```

首次使用 AI 时，在「设置 → 模型配置」填写 API 地址、模型 ID 和 API Key，再从「灵感 → AI 整理」发起请求。模型需兼容 OpenAI Chat Completions 并支持工具调用。API Key 使用 Android Keystore 加密保护。

如需通过调试安装导入已有记录，可在 `backend/` 运行 `python export_mobile_workspace.py 路径\workspace.json`。原生迁移插件会在启动时读取应用私有目录下的 `files/initial-workspace.json`，导入成功后清除该文件。

### 方式 C：局域网联调包（连接本机开发服务器）

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-android.ps1 -ServerUrl "http://192.168.1.100:3000/m"
```

> 使用 `http://` 地址时，`capacitor.config.js` 会自动开启 `cleartext: true` 允许局域网明文调试；正式公网包请务必使用 `https://`。

构建完成后，APK 输出在：

```text
nextjs-app/android/app/build/outputs/apk/debug/app-debug.apk
```

直接传到 Android 手机安装，或用 `adb install -r` 安装即可。

### 通过 GitHub Releases 更新离线安装包

Pacer 的离线安装包读取 `main` 分支上的 [android-update.json](../android-update.json)。从 GitHub Releases 首次下载并安装 1.2.2 或更新版本后，打开「设置 → 关于与更新 → 检查更新」。如果使用另一个公开版本清单地址，打包时传入 `-ReleaseManifestUrl`。

发布下一版时，递增 `VersionCode`，使用相同的应用 ID 和签名证书构建 APK。先把 APK 上传到 GitHub Releases，确认下载链接可用，再更新清单中的版本号、构建号、下载链接和更新说明。

---

## 4. 已集成的 Android 原生能力

全部封装在 [nativeBridge.js](../nextjs-app/services/nativeBridge.js) 中（在普通浏览器中自动零副作用降级）：

- **纸面状态栏**：启动自动设置浅色纸面底 `#FCFBF8` + 深色状态栏图标；
- **原生后台恢复同步**：监听 Capacitor `appStateChange`，从后台切回 App 立即触发 `useForegroundSync` 比对云端 `revision`；
- **Android 物理/手势返回键**：弹窗打开时先关弹窗，二级页执行返回，根页安全退出；
- **触觉反馈（Haptics）**：完成当前事项、提交速记或勾选任务时提供振动反馈。
- **本地提醒接口**：已预置 `scheduleLocalReminder` / `cancelLocalReminder` 封装（基于 `@capacitor/local-notifications`）。
