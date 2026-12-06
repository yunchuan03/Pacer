<p align="center">
  <img src="nextjs-app/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png" width="84" alt="Pacer 应用图标">
</p>

<h1 align="center">Pacer · 步调</h1>

<p align="center">用于规划项目、安排日程和记录实际投入的个人工作台。</p>

<p align="center">
  <a href="README.en.md">English</a> ·
  <a href="https://github.com/yunchuan03/Pacer/releases/latest">下载 Android APK</a> ·
  <a href="#快速开始">快速开始</a>
</p>

## 产品预览

<p align="center">
  <img src="docs/images/android-today.webp" width="330" alt="日程页面显示专注计时、结束本段与完成任务，以及提前完成记录">
  <img src="docs/images/android-project.webp" width="330" alt="项目页面显示阶段、任务进度和关联日程">
</p>

截图来自 Android 工作台，使用示例项目「个人作品集改版」。

## 功能

- **灵感与项目**。随手记录想法，使用 AI 澄清目标，按需展开阶段、任务和依赖关系。
- **日程与续排**。按工作时间、休息时间和已有安排排程。长任务可分段推进，一键安排下一段。
- **专注与记录**。分别结束当前时段或完成任务。每段记录计划时长、扣除暂停后的实际投入，以及提前或超时的差值。
- **离线与同步**。Android 工作台可以离线管理项目和日程。需要跨设备使用时，可配置 Supabase 同步。

## 快速开始

### Android

从 [GitHub Releases](https://github.com/yunchuan03/Pacer/releases/latest) 下载并安装 APK。安装 1.2.2 或更新版本后，可在「设置 → 关于与更新」检查后续版本。

### 本地 Web

安装 Docker 后，在仓库根目录运行以下命令。

```bash
docker compose up --build
```

打开 [工作台](http://localhost:3000) 或 [API 文档](http://localhost:8000/docs)。后端首次启动会初始化 SQLite。需要使用 AI 规划时，在「设置 → AI 模型配置」填写模型信息。

<details>
<summary>从源码启动</summary>

建议使用 Python 3.11 和 Node.js 22。Windows 可以在仓库根目录使用以下命令。

```powershell
py -3.11 -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

macOS 或 Linux 可分别在两个终端启动后端和前端。

```bash
cd backend
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```

```bash
cd nextjs-app
npm ci
npm run dev
```

</details>

## 开发与部署

Web 使用 Next.js 和 React，Android 使用 Capacitor。FastAPI 提供业务接口，SQLAlchemy 支持 SQLite 和 PostgreSQL。

- [Android 打包、版本发布与双端同步](docs/Android打包与双端同步指南.md)
- [Supabase 与公网部署](docs/Supabase与公网部署指南.md)
- [测试与构建工作流](.github/workflows/quality.yml)

[MIT License](LICENSE)
