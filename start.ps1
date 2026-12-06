<#
.SYNOPSIS
    AItask 一键启动脚本（唯一入口）。

.DESCRIPTION
    本脚本合并了原先前端/后端分散的多个脚本，统一用 -Action 区分意图：

      dev      开发模式（默认）：uvicorn --reload + next dev，前台运行，Ctrl+C 停止
      release  生产模式：确保已构建后后台启动两个服务，并做健康检查
      build    只构建前端生产包
      check    只做环境自检（Python/依赖/node_modules/端口），不启动
      stop     停止本项目相关的 python/node 进程

    依赖解析统一交给 scripts/resolve-python.ps1（按 AITASK_PYTHON /
    AITASK_CONDA_ENV 等优先级挑选，并核对 requirements.txt 的锁定版本）。

.PARAMETER Action
    dev / release / build / check / stop，默认 dev。

.PARAMETER Only
    all / backend / frontend，默认 all。

.PARAMETER InstallDeps
    把 backend\requirements.txt 安装进解析出的 Python 环境。
    默认只做校验，不改动环境（解析出的往往是日常在用的 conda 环境）。

.PARAMETER SkipBuild
    release 模式下，即使缺少 .next 构建产物也不自动构建。

.EXAMPLE
    .\start.ps1
    开发模式，前后端一起启动。

.EXAMPLE
    .\start.ps1 -Action release
    生产模式。

.EXAMPLE
    .\start.ps1 -Action check
    环境自检。

.EXAMPLE
    .\start.ps1 -Only backend -Action dev
    只启动后端（开发模式）。
#>
param(
    [ValidateSet('dev', 'release', 'build', 'check', 'stop')]
    [string]$Action = 'dev',

    [ValidateSet('all', 'backend', 'frontend')]
    [string]$Only = 'all',

    [switch]$InstallDeps,

    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------- 常量与路径

$projectRoot   = $PSScriptRoot
$backendPath   = Join-Path $projectRoot 'backend'
$frontendPath  = Join-Path $projectRoot 'nextjs-app'
$resolveScript = Join-Path $projectRoot 'scripts\resolve-python.ps1'
$roundRobin    = { param($m) Write-Host "`n$m" -ForegroundColor Cyan }

$backendHost      = '0.0.0.0'
$backendPort      = 8000
$frontendPreferredPort = 3000
$frontendMaxPort       = 3010
$frontendPortFile      = Join-Path $frontendPath '.release-port'
$nextCli               = Join-Path $frontendPath 'node_modules\next\dist\bin\next'

$backendLogFile    = Join-Path $backendPath 'release-backend.out.log'
$backendErrFile    = Join-Path $backendPath 'release-backend.err.log'
$frontendLogFile   = Join-Path $frontendPath 'release-frontend.out.log'
$frontendErrFile   = Join-Path $frontendPath 'release-frontend.err.log'

# requirements.txt 中用 == 锁定的关键依赖
$PinnedDeps = [ordered]@{
    'fastapi'           = '0.104.1'
    'sqlalchemy'        = '2.0.23'
    'alembic'           = '1.13.1'
    'pydantic-settings' = '2.0.3'
}

# ---------------------------------------------------------------- 基础工具

function Resolve-ProjectPython {
    param([string]$Mode = 'Runtime')

    if (-not (Test-Path -LiteralPath $resolveScript)) {
        throw "缺少依赖解析脚本: $resolveScript"
    }

    $exe = & powershell -NoProfile -ExecutionPolicy Bypass -File $resolveScript -ProjectRoot $projectRoot -Mode $Mode
    $exe = ($exe | Select-Object -First 1)
    if (-not $exe) {
        throw '未能解析出后端 Python 解释器。'
    }
    return $exe
}

function Get-AvailablePort {
    param([int]$StartPort, [int]$EndPort)

    for ($candidate = $StartPort; $candidate -le $EndPort; $candidate++) {
        $busy = Get-NetTCPConnection -LocalPort $candidate -State Listen -ErrorAction SilentlyContinue
        if (-not $busy) { return $candidate }
    }
    throw "未找到可用端口，检查范围: $StartPort-$EndPort"
}

function Get-PortOwner {
    param([int]$Port)

    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $conn) { return $null }

    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($conn.OwningProcess)" -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $proc) { return "PID=$($conn.OwningProcess)" }
    return "PID=$($proc.ProcessId) $($proc.Name)`n      $($proc.CommandLine)"
}

function Test-Endpoint {
    param([string]$Url, [hashtable]$Headers = @{}, [int]$TimeoutSec = 5)

    try {
        $response = Invoke-WebRequest -Uri $Url -Headers $Headers -UseBasicParsing -TimeoutSec $TimeoutSec
        return $response.StatusCode -ge 200 -and $response.StatusCode -lt 400
    }
    catch {
        return $false
    }
}

function Wait-Endpoint {
    param([string]$Url, [hashtable]$Headers = @{}, [int]$Retries = 25, [int]$SleepSeconds = 1)

    for ($attempt = 1; $attempt -le $Retries; $attempt++) {
        if (Test-Endpoint -Url $Url -Headers $Headers) { return $true }
        Start-Sleep -Seconds $SleepSeconds
    }
    return $false
}

function Show-LogTail {
    param([string]$Path, [string]$Label, [int]$Tail = 30)

    if (Test-Path -LiteralPath $Path) {
        Write-Host "$Label tail:" -ForegroundColor Yellow
        Get-Content -LiteralPath $Path -Tail $Tail
    }
}

# ---------------------------------------------------------------- 依赖校验

function Test-BackendDeps {
    param([string]$PythonExe)

    $probe = @'
import sys
from importlib import metadata
expected = {
    'fastapi': '0.104.1',
    'sqlalchemy': '2.0.23',
    'alembic': '1.13.1',
    'pydantic-settings': '2.0.3',
}
bad = []
for name, want in expected.items():
    try:
        have = metadata.version(name)
    except Exception:
        bad.append(name + '=missing(need ' + want + ')')
        continue
    if have != want:
        bad.append(name + '=' + have + '(need ' + want + ')')
if bad:
    sys.stdout.write('[WARN] deps differ from requirements.txt:\n')
    for item in bad:
        sys.stdout.write('       - ' + item + '\n')
    sys.stdout.write('       re-run with -InstallDeps to fix\n')
else:
    sys.stdout.write('[OK] backend deps match requirements.txt\n')
'@

    # 走临时文件而不是管道：Windows 管道二次转码会让中文/符号乱码
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("aitask-depcheck-" + [guid]::NewGuid().ToString('N') + ".py")
    try {
        Set-Content -LiteralPath $tmp -Value $probe -Encoding UTF8
        & $PythonExe $tmp
    }
    finally {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-InstallDeps {
    param([string]$PythonExe)

    $requirements = Join-Path $backendPath 'requirements.txt'
    if (-not (Test-Path -LiteralPath $requirements)) {
        Write-Host "[WARN] 未找到 $requirements，跳过依赖安装。" -ForegroundColor Yellow
        return
    }

    Write-Host "安装后端依赖到: $PythonExe" -ForegroundColor Yellow
    Write-Host '（已显式指定 -InstallDeps，会修改该环境）' -ForegroundColor DarkYellow
    Push-Location $backendPath
    try {
        & $PythonExe -m pip install -r $requirements
    }
    finally {
        Pop-Location
    }
}

# ---------------------------------------------------------------- 进程管理

function Get-ProjectProcesses {
    $processes = @()
    $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)

    # 本仓库后端端口上的监听进程也算「我们的」，
    # 因为旧脚本起的 uvicorn 命令行里只有 conda 路径、不含仓库路径。
    $portOwnerPid = $null
    $conn = Get-NetTCPConnection -LocalPort $backendPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { $portOwnerPid = $conn.OwningProcess }

    $matchedPids = New-Object System.Collections.Generic.HashSet[int]

    foreach ($process in $all) {
        $cmd = $process.CommandLine
        if (-not $cmd) { continue }

        $touchesRepo = $cmd -like "*$projectRoot*"
        $ownsOurPort = $portOwnerPid -and ($process.ProcessId -eq $portOwnerPid)

        $isBackend  = $process.Name -match '^python(\.exe)?$' -and $cmd -like '*uvicorn*' -and ($touchesRepo -or $ownsOurPort)
        $isFrontend = ($process.Name -match '^node(\.exe)?$' -or $process.Name -match '^cmd(\.exe)?$') `
                      -and ($cmd -like '*next*' -or $cmd -like '*npm*') -and $touchesRepo

        if ($isBackend -or $isFrontend) {
            $processes += $process
            $null = $matchedPids.Add([int]$process.ProcessId)
        }
    }

    # uvicorn --reload 用 multiprocessing spawn 起 worker，其命令行是
    # "-c from multiprocessing.spawn import spawn_main; ..."，不含 uvicorn 关键字，
    # 因此要沿父进程链把它们一并收进来。
    $changed = $true
    while ($changed) {
        $changed = $false
        foreach ($process in $all) {
            if ($matchedPids.Contains([int]$process.ProcessId)) { continue }
            if (-not ($process.Name -match '^python(\.exe)?$')) { continue }
            if ($matchedPids.Contains([int]$process.ParentProcessId)) {
                $processes += $process
                $null = $matchedPids.Add([int]$process.ProcessId)
                $changed = $true
            }
        }
    }

    return $processes
}

function Stop-ProjectProcesses {
    param([switch]$Quiet)

    $targets = @(Get-ProjectProcesses)
    if ($targets.Count -eq 0) {
        if (-not $Quiet) { Write-Host '[INFO] 没有发现本项目的运行中进程。' }
        return
    }

    # 先杀子进程，再杀父进程
    $ordered = @($targets | Sort-Object { [int]$_.ProcessId } -Descending)
    foreach ($process in $ordered) {
        try {
            Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
            if (-not $Quiet) {
                Write-Host ("[STOP] PID={0} {1}" -f $process.ProcessId, $process.Name)
            }
        }
        catch {
            if (-not $Quiet) {
                Write-Host ("[SKIP] PID={0} : {1}" -f $process.ProcessId, $_.Exception.Message)
            }
        }
    }

    # 兜底：再扫一轮父子链与端口，防止 reloader 在循环期间又拉起新 worker
    for ($round = 1; $round -le 3; $round++) {
        Start-Sleep -Milliseconds 500
        $leftover = @(Get-ProjectProcesses)
        if ($leftover.Count -eq 0) { break }
        foreach ($process in $leftover) {
            try {
                Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
                if (-not $Quiet) {
                    Write-Host ("[STOP] PID={0} {1} (扫尾)" -f $process.ProcessId, $process.Name)
                }
            }
            catch {
                break
            }
        }
    }
}

# ---------------------------------------------------------------- 各动作实现

function Invoke-CheckAction {
    & $roundRobin '== 环境自检 =='

    Write-Host "项目根目录: $projectRoot"
    Write-Host ''

    Write-Host '[1] 解析后端 Python...' -ForegroundColor Yellow
    $pythonExe = Resolve-ProjectPython -Mode 'Test'
    Write-Host "    $pythonExe"
    & $pythonExe --version

    Write-Host ''
    Write-Host '[2] 核对后端依赖...' -ForegroundColor Yellow
    Test-BackendDeps -PythonExe $pythonExe

    Write-Host ''
    Write-Host '[3] 检查前端...' -ForegroundColor Yellow
    $nodeModules = Join-Path $frontendPath 'node_modules'
    if (Test-Path -LiteralPath $nodeModules) {
        Write-Host '    [OK] node_modules 存在'
    } else {
        Write-Host '    [WARN] node_modules 缺失，请先运行: .\start.ps1 -Action build' -ForegroundColor Yellow
    }
    if (Test-Path -LiteralPath $nextCli) {
        Write-Host '    [OK] Next CLI 存在'
    } else {
        Write-Host '    [WARN] 未找到 Next CLI' -ForegroundColor Yellow
    }
    if (Test-Path -LiteralPath (Join-Path $frontendPath '.next')) {
        Write-Host '    [OK] 生产构建产物 .next 存在'
    } else {
        Write-Host '    [INFO] 尚无生产构建产物（release 模式会自动构建）'
    }

    Write-Host ''
    Write-Host '[4] 端口占用...' -ForegroundColor Yellow
    $ports = @(3000..3010) + @($backendPort)
    $busy = @(Get-NetTCPConnection -LocalPort $ports -State Listen -ErrorAction SilentlyContinue)
    if ($busy.Count -eq 0) {
        Write-Host '    相关端口均空闲'
    } else {
        $busy | Select-Object LocalPort, OwningProcess, State | Sort-Object LocalPort | Format-Table -AutoSize | Out-String | Write-Host
        $owner = Get-PortOwner -Port $backendPort
        if ($owner) {
            Write-Host "    后端端口 $backendPort 被占用:" -ForegroundColor Red
            Write-Host "      $owner" -ForegroundColor DarkYellow
            Write-Host '    如需释放: .\start.ps1 -Action stop' -ForegroundColor Yellow
        }
    }

    Write-Host ''
    Write-Host '[5] 运行中的本项目进程...' -ForegroundColor Yellow
    $running = @(Get-ProjectProcesses)
    if ($running.Count -eq 0) {
        Write-Host '    无'
    } else {
        $running | ForEach-Object { Write-Host ("    PID={0} {1}" -f $_.ProcessId, $_.Name) }
    }

    Write-Host ''
    Write-Host '自检完成。' -ForegroundColor Green
}

function Invoke-BuildAction {
    & $roundRobin '== 构建 =='

    if (-not (Test-Path -LiteralPath $frontendPath)) {
        throw "前端目录不存在: $frontendPath"
    }

    $pythonExe = Resolve-ProjectPython -Mode 'Build'
    Write-Host "后端 Python: $pythonExe"
    & $pythonExe --version

    if ($InstallDeps) {
        Write-Host ''
        Invoke-InstallDeps -PythonExe $pythonExe
    } else {
        Write-Host ''
        Test-BackendDeps -PythonExe $pythonExe
    }

    Push-Location $frontendPath
    try {
        Write-Host ''
        Write-Host '安装前端依赖...' -ForegroundColor Yellow
        npm install
        if ($LASTEXITCODE -ne 0) { throw 'npm install 失败。' }

        Write-Host ''
        Write-Host '构建前端生产包...' -ForegroundColor Yellow
        npm run build
        if ($LASTEXITCODE -ne 0) { throw 'npm run build 失败。' }
    }
    finally {
        Pop-Location
    }

    Write-Host ''
    Write-Host '构建完成。' -ForegroundColor Green
    Write-Host '启动: .\start.ps1 -Action release'
}

function Assert-BackendPortFree {
    $owner = Get-PortOwner -Port $backendPort
    if ($owner) {
        Write-Host "后端端口 $backendPort 已被占用，无法启动。" -ForegroundColor Red
        Write-Host "      $owner" -ForegroundColor DarkYellow
        Write-Host '请先执行: .\start.ps1 -Action stop' -ForegroundColor Yellow
        exit 1
    }
}

function Start-BackendDev {
    param([string]$PythonExe)

    Assert-BackendPortFree
    Write-Host "使用 Python: $PythonExe"
    Write-Host "监听地址: http://${backendHost}:$backendPort （--reload）"

    Push-Location $backendPath
    try {
        $process = Start-Process -FilePath $PythonExe `
            -ArgumentList @('-m', 'uvicorn', 'app.main:app', '--reload', '--host', $backendHost, '--port', "$backendPort") `
            -NoNewWindow -PassThru
        return $process
    }
    finally {
        Pop-Location
    }
}

function Start-FrontendDev {
    Push-Location $frontendPath
    try {
        if (-not (Test-Path -LiteralPath (Join-Path $frontendPath 'node_modules'))) {
            Write-Host '未检测到 node_modules，正在安装...' -ForegroundColor Yellow
            npm install
            if ($LASTEXITCODE -ne 0) { throw 'npm install 失败。' }
        }
        Write-Host "监听地址: http://localhost:$frontendPreferredPort （next dev）"
        npm run dev
    }
    finally {
        Pop-Location
    }
}

function Invoke-DevAction {
    & $roundRobin '== 开发模式 =='

    $backendProcess = $null
    try {
        if ($Only -in @('all', 'backend')) {
            $pythonExe = Resolve-ProjectPython -Mode 'Runtime'
            $backendProcess = Start-BackendDev -PythonExe $pythonExe
            Write-Host ''
        }

        if ($Only -in @('all', 'frontend')) {
            Start-FrontendDev
        }
        elseif ($backendProcess) {
            Write-Host '[INFO] 仅启动了后端，按 Ctrl+C 停止。'
            Wait-Process -Id $backendProcess.Id
        }
    }
    finally {
        if ($backendProcess -and -not $backendProcess.HasExited) {
            Write-Host ''
            Write-Host '正在停止后端...' -ForegroundColor Yellow
            try { Stop-Process -Id $backendProcess.Id -Force -ErrorAction SilentlyContinue } catch { }
        }
    }
}

function Invoke-ReleaseAction {
    & $roundRobin '== 生产模式 =='

    if ($Only -eq 'all') {
        $buildIdFile = Join-Path $frontendPath '.next\BUILD_ID'
        if (-not (Test-Path -LiteralPath $buildIdFile)) {
            if ($SkipBuild) {
                throw '缺少前端生产构建产物，且已指定 -SkipBuild。'
            }
            Write-Host '[INFO] 未发现前端构建产物，先执行构建...' -ForegroundColor Yellow
            Invoke-BuildAction
        } else {
            Write-Host '[INFO] 已有前端构建产物，跳过构建。'
        }
    }

    Write-Host '[INFO] 清理旧的 dev/release 进程...'
    Stop-ProjectProcesses -Quiet

    foreach ($log in @($frontendPortFile, $backendLogFile, $backendErrFile, $frontendLogFile, $frontendErrFile)) {
        Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue
    }

    $started = @{}

    if ($Only -in @('all', 'backend')) {
        $pythonExe = Resolve-ProjectPython -Mode 'Runtime'
        Assert-BackendPortFree

        Write-Host '[1] 启动后端...'
        $started.backend = Start-Process -FilePath $pythonExe `
            -ArgumentList @('-m', 'uvicorn', 'app.main:app', '--host', $backendHost, '--port', "$backendPort") `
            -WorkingDirectory $backendPath `
            -RedirectStandardOutput $backendLogFile `
            -RedirectStandardError $backendErrFile `
            -WindowStyle Hidden -PassThru

        Write-Host '[INFO] 等待后端健康检查...'
        $ready = Wait-Endpoint -Url "http://127.0.0.1:$backendPort/projects/" -Headers @{ 'X-User-Id' = '1' }
        if (-not $ready) {
            if ($started.backend -and $started.backend.HasExited) {
                Write-Host "[WARN] 后端进程已退出，退出码: $($started.backend.ExitCode)" -ForegroundColor Yellow
            }
            Show-LogTail -Path $backendLogFile -Label 'Backend stdout'
            Show-LogTail -Path $backendErrFile -Label 'Backend stderr'
            throw '后端启动未通过探活检查。'
        }
        Write-Host '    [OK] 后端就绪'
    }

    if ($Only -in @('all', 'frontend')) {
        if (-not (Test-Path -LiteralPath $nextCli)) {
            throw "未找到 Next CLI: $nextCli（请先执行 -Action build）"
        }

        Write-Host '[2] 启动前端...'
        $frontendPort = Get-AvailablePort -StartPort $frontendPreferredPort -EndPort $frontendMaxPort
        if ($frontendPort -ne $frontendPreferredPort) {
            Write-Host "端口 $frontendPreferredPort 已被占用，切换到 $frontendPort" -ForegroundColor Yellow
        }
        Set-Content -LiteralPath $frontendPortFile -Value $frontendPort -Encoding ascii

        $started.frontend = Start-Process -FilePath 'node' `
            -ArgumentList @($nextCli, 'start', '--hostname', $backendHost, '--port', "$frontendPort") `
            -WorkingDirectory $frontendPath `
            -RedirectStandardOutput $frontendLogFile `
            -RedirectStandardError $frontendErrFile `
            -WindowStyle Hidden -PassThru

        Write-Host "[INFO] 等待前端健康检查 (http://127.0.0.1:$frontendPort)..."
        $ready = Wait-Endpoint -Url "http://127.0.0.1:$frontendPort"
        if (-not $ready) {
            if ($started.frontend -and $started.frontend.HasExited) {
                Write-Host "[WARN] 前端进程已退出，退出码: $($started.frontend.ExitCode)" -ForegroundColor Yellow
            }
            Show-LogTail -Path $frontendLogFile -Label 'Frontend stdout'
            Show-LogTail -Path $frontendErrFile -Label 'Frontend stderr'
            throw '前端启动未通过探活检查。'
        }
        Write-Host '    [OK] 前端就绪'
    }

    Write-Host ''
    Write-Host '启动成功。' -ForegroundColor Green
    if ($started.frontend) {
        $port = (Get-Content -LiteralPath $frontendPortFile | Select-Object -First 1).Trim()
        Write-Host "前端: http://localhost:$port"
    }
    if ($started.backend) {
        Write-Host "后端: http://localhost:$backendPort"
        Write-Host "后端日志: $backendLogFile"
        Write-Host "后端错误: $backendErrFile"
    }
    if ($started.frontend) {
        Write-Host "前端日志: $frontendLogFile"
        Write-Host "前端错误: $frontendErrFile"
    }
    Write-Host ''
    Write-Host '停止所有服务: .\start.ps1 -Action stop'
}

# ---------------------------------------------------------------- 主流程

switch ($Action) {
    'check'   { Invoke-CheckAction }
    'build'   { Invoke-BuildAction }
    'stop'    { & $roundRobin '== 停止本项目进程 =='; Stop-ProjectProcesses }
    'dev'     { Invoke-DevAction }
    'release' { Invoke-ReleaseAction }
}
