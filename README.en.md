![Pacer app icon](./nextjs-app/android/app/src/main/res/mipmap-hdpi/ic_launcher_round.png)

# Pacer

A personal workspace for planning projects, scheduling tasks, and following task progress.

[简体中文](./README.md) · [Download Android APK](https://github.com/yunchuan03/Pacer/releases/latest) · [Getting started](#getting-started)

## Screenshots

| Daily schedule | Project detail |
| :---: | :---: |
| ![Focus view showing the current task, its actions, and the next appointment](./docs/images/android-focus.png) | ![Project detail showing phases, task progress, and scheduled work](./docs/images/android-project.png) |

The Android screenshots show a sample portfolio redesign project.

## Features

- **Ideas and projects.** Capture ideas, clarify a goal with AI, and expand project phases into tasks and dependencies as you go.
- Compare routes for today by milestone, projected finish, and impact on other deadlines. Follow one route to focus on the next step. The schedule adapts as progress changes and keeps fixed appointments in place. Your route applies to this device for today.
- Complete or defer the current item in the focus view. If a task needs more work, enter the remaining minutes to replan it. Original estimates and historical work logs are preserved.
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
