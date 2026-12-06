<p align="center">
  <img src="nextjs-app/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png" width="84" alt="Pacer app icon">
</p>

<h1 align="center">Pacer</h1>

<p align="center">A personal workspace for planning projects, scheduling tasks, and tracking time spent.</p>

<p align="center">
  <a href="README.md">简体中文</a> ·
  <a href="https://github.com/yunchuan03/Pacer/releases/latest">Download Android APK</a> ·
  <a href="#getting-started">Getting started</a>
</p>

## Screenshots

<p align="center">
  <img src="docs/images/android-today.webp" width="330" alt="Daily schedule showing the focus timer, session and task actions, and a session finished early">
  <img src="docs/images/android-project.webp" width="330" alt="Project detail showing phases, task progress, and scheduled work">
</p>

The Android screenshots show a sample portfolio redesign project.

## Features

- **Ideas and projects.** Capture ideas, clarify a goal with AI, and expand project phases into tasks and dependencies as you go.
- **Scheduling and follow-up sessions.** Plan around working hours, breaks, and existing events. Split long tasks across sessions and schedule the next session in one tap.
- **Focus and time logs.** End a session or complete the whole task. Each log compares the planned duration with time spent, excluding pauses, and shows how early or late you finished.
- **Offline and sync.** Manage projects and schedules offline on Android. Configure Supabase to sync across devices.

## Getting started

### Android

Download and install the APK from [GitHub Releases](https://github.com/yunchuan03/Pacer/releases/latest). Starting with version 1.2.2, open **Settings → About & Updates** to check for future releases. The app interface is in Simplified Chinese.

### Local web app

With Docker installed, run the following from the repository root.

```bash
docker compose up --build
```

Open the [workspace](http://localhost:3000) or the [API docs](http://localhost:8000/docs). The backend initializes SQLite on first launch. To enable AI planning, configure a model under **Settings → AI Model Configuration**.

<details>
<summary>Run from source</summary>

Python 3.11 and Node.js 22 are recommended. On Windows, run the following from the repository root.

```powershell
py -3.11 -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

On macOS or Linux, start the backend and frontend in separate terminals.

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

## Development and deployment

The web app uses Next.js and React. Android uses Capacitor. FastAPI serves the application endpoints, and SQLAlchemy supports SQLite and PostgreSQL.

- [Android builds, releases, and device sync](docs/Android打包与双端同步指南.md) (Chinese)
- [Supabase and public deployment](docs/Supabase与公网部署指南.md) (Chinese)
- [Test and build workflow](.github/workflows/quality.yml)

[MIT License](LICENSE)
