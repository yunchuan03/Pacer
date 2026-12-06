<#
.SYNOPSIS
    为后端解析可用的 Python 解释器。

.DESCRIPTION
    本仓库后端依赖固定在 backend\requirements.txt（fastapi==0.104.1 / sqlalchemy==2.0.23 等），
    而机器上往往存在多个 conda 环境。若只按「能 import fastapi」来判断，
    `conda env list` 里排在前面的无关环境（版本不匹配、甚至缺少 pytest-mock）会被误选中。

    因此这里的挑选顺序是「越明确越优先」，并且默认验证版本是否满足 requirements 的锁定：

      1. -PythonPath 显式指定
      2. 环境变量 AITASK_PYTHON
      3. 本地虚拟环境 backend\.venv / .venv
      4. 指定名字的 conda 环境（-CondaEnv 或 AITASK_CONDA_ENV，默认 open_llm_vtuber）
      5. 当前已激活的 conda 环境 $env:CONDA_PREFIX
      6. 其余所有 conda 环境
      7. PATH 上的 python

    注意：本脚本通过 **stdout 返回解释器路径**，所有诊断信息一律写到 stderr，
    以免污染调用方的 `$pythonExe = & ... -File` 取值。

.PARAMETER ProjectRoot
    仓库根目录。

.PARAMETER Mode
    Runtime（默认）：需要 fastapi / uvicorn / sqlalchemy
    Test           ：Runtime + pytest / pytest_mock
    Build          ：Runtime + pip

.PARAMETER PythonPath
    直接指定解释器，跳过自动探测。

.PARAMETER CondaEnv
    优先使用的 conda 环境名，默认读 AITASK_CONDA_ENV，再默认 open_llm_vtuber。

.PARAMETER AllowMissingPackages
    找不到满足依赖的解释器时，退化为「只要 python 能跑就行」。
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectRoot,

    [ValidateSet('Runtime', 'Test', 'Build')]
    [string]$Mode = 'Runtime',

    [string]$PythonPath,

    [string]$CondaEnv,

    [switch]$AllowMissingPackages
)

$ErrorActionPreference = 'Stop'

$DEFAULT_CONDA_ENV = 'open_llm_vtuber'

$REQUIRED_MODULES = @{
    Runtime = @('fastapi', 'uvicorn', 'sqlalchemy')
    Test    = @('fastapi', 'uvicorn', 'sqlalchemy', 'pytest', 'pytest_mock')
    Build   = @('fastapi', 'uvicorn', 'sqlalchemy', 'pip')
}

# requirements.txt 里用 == 锁定的包；版本不符的环境排到后面
$PINNED = @{
    'fastapi'            = '0.104.1'
    'sqlalchemy'         = '2.0.23'
    'alembic'            = '1.13.1'
    'pydantic-settings'  = '2.0.3'
}

function Write-Diag {
    param([string]$Message)
    # 必须写 stderr：stdout 是返回通道
    [Console]::Error.WriteLine($Message)
}

function Invoke-CondaQuiet {
    <#
        调用 conda 并吞掉它的 stderr。
        conda 会把 FutureWarning 写到 stderr，而 $ErrorActionPreference='Stop'
        会把原生命令的 stderr 当成 ErrorRecord 直接抛出，必须局部降级处理。
    #>
    param([string[]]$Arguments)

    $condaCmd = Get-Command conda -ErrorAction SilentlyContinue
    if (-not $condaCmd) {
        return $null
    }

    $previous = $ErrorActionPreference
    $previousWarnings = $env:PYTHONWARNINGS
    $ErrorActionPreference = 'Continue'
    $env:PYTHONWARNINGS = 'ignore'
    try {
        $output = & $condaCmd.Source @Arguments 2>$null | Out-String
        return $output
    }
    catch {
        return $null
    }
    finally {
        $ErrorActionPreference = $previous
        $env:PYTHONWARNINGS = $previousWarnings
    }
}

function Test-PythonRuns {
    param([string]$Exe)

    if (-not $Exe -or -not (Test-Path -LiteralPath $Exe)) {
        return $false
    }

    & $Exe -c 'import sys' *> $null
    return $LASTEXITCODE -eq 0
}

function Get-PythonVerdict {
    <#
        返回一个对象：
          Modules : 必需模块是否齐全
          Versions: 锁定版本是否全部吻合
          Detail  : 人类可读的说明（仅用于 stderr）
    #>
    param(
        [string]$Exe,
        [string[]]$Modules
    )

    if (-not (Test-PythonRuns -Exe $Exe)) {
        return [pscustomobject]@{ Modules = $false; Versions = $false; Detail = 'not runnable' }
    }

    $moduleList = ($Modules | ForEach-Object { "'$_'" }) -join ','
    $probe = @"
import importlib, sys
missing = []
for name in [$moduleList]:
    try:
        importlib.import_module(name)
    except Exception:
        missing.append(name)
print('MISSING:' + ','.join(missing))
"@

    $moduleOut = (& $Exe -c $probe 2>&1 | Out-String)
    $missingLine = ($moduleOut -split "`r?`n" | Where-Object { $_ -like 'MISSING:*' } | Select-Object -First 1)
    $missing = if ($missingLine) { $missingLine.Substring(8).Trim() } else { 'probe-failed' }

    if ($missing) {
        return [pscustomobject]@{
            Modules  = $false
            Versions = $false
            Detail   = "missing modules: $missing"
        }
    }

    # 版本核对
    $pinPairs = ($PINNED.GetEnumerator() | ForEach-Object { "'$($_.Key)':'$($_.Value)'" }) -join ','
    $pinProbe = @"
import sys
from importlib import metadata
expected = {$pinPairs}
bad = []
for name, want in expected.items():
    try:
        have = metadata.version(name)
    except Exception:
        bad.append(name + '=absent(want ' + want + ')')
        continue
    if have != want:
        bad.append(name + '=' + have + '(want ' + want + ')')
print('MISMATCH:' + ';'.join(bad))
"@

    $pinOut = (& $Exe -c $pinProbe 2>&1 | Out-String)
    $mismatchLine = ($pinOut -split "`r?`n" | Where-Object { $_ -like 'MISMATCH:*' } | Select-Object -First 1)
    $mismatch = if ($mismatchLine) { $mismatchLine.Substring(9).Trim() } else { '' }

    return [pscustomobject]@{
        Modules  = $true
        Versions = -not $mismatch
        Detail   = if ($mismatch) { "version mismatch: $mismatch" } else { 'ok' }
    }
}

function Find-CondaEnvPython {
    <#
        按环境名定位其 python.exe。用 conda info --base 拼路径，
        避免依赖 `conda run`（它会把子进程输出混进来）。
    #>
    param([string]$Name)

    if (-not $Name) {
        return @()
    }

    $condaCmd = Get-Command conda -ErrorAction SilentlyContinue
    if (-not $condaCmd) {
        return @()
    }

    $found = New-Object System.Collections.Generic.List[string]
    $envListJson = Invoke-CondaQuiet -Arguments @('env', 'list', '--json')
    if (-not $envListJson) {
        return @()
    }
    try {
        $envs = ($envListJson | ConvertFrom-Json).envs
    }
    catch {
        return @()
    }

    foreach ($dir in $envs) {
        $leaf = Split-Path -Leaf $dir
        # base 环境的叶子名是 anaconda3，它的真实环境名是 base
        $isBase = $leaf -match '^(anaconda3|miniconda3|miniforge3)$'
        $matches = ($leaf -ieq $Name) -or ($isBase -and $Name -ieq 'base')
        if ($matches) {
            $found.Add((Join-Path $dir 'python.exe'))
        }
    }

    return $found
}

# ---------------------------------------------------------------- 候选列表

$candidates = New-Object System.Collections.Generic.List[string]

if ($PythonPath) {
    $candidates.Add($PythonPath)
}

if ($env:AITASK_PYTHON) {
    $candidates.Add($env:AITASK_PYTHON)
}

$candidates.Add((Join-Path $ProjectRoot 'backend\.venv\Scripts\python.exe'))
$candidates.Add((Join-Path $ProjectRoot '.venv\Scripts\python.exe'))

$preferredCondaEnv = if ($CondaEnv) { $CondaEnv } elseif ($env:AITASK_CONDA_ENV) { $env:AITASK_CONDA_ENV } else { $DEFAULT_CONDA_ENV }
foreach ($exe in (Find-CondaEnvPython -Name $preferredCondaEnv)) {
    $candidates.Add($exe)
}

if ($env:CONDA_PREFIX) {
    $candidates.Add((Join-Path $env:CONDA_PREFIX 'python.exe'))
}

$condaCmd = Get-Command conda -ErrorAction SilentlyContinue
if ($condaCmd) {
    $envListJson = Invoke-CondaQuiet -Arguments @('env', 'list', '--json')
    try {
        $envs = ($envListJson | ConvertFrom-Json).envs
        foreach ($dir in $envs) {
            $candidates.Add((Join-Path $dir 'python.exe'))
        }
    }
    catch {
        Write-Diag "[resolve-python] 无法解析 conda 环境列表，跳过。"
    }
}

foreach ($item in (Get-Command python -All -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)) {
    if ($item) {
        $candidates.Add($item)
    }
}

$uniqueCandidates = $candidates | Where-Object { $_ } | Select-Object -Unique
$requiredModules = $REQUIRED_MODULES[$Mode]

Write-Diag "[resolve-python] mode=$Mode  preferred-conda=$preferredCondaEnv  candidates=$($uniqueCandidates.Count)"

# ---------------------------------------------------------------- 三轮挑选

# 第 1 轮：模块齐全 且 版本与 requirements 锁定一致
foreach ($candidate in $uniqueCandidates) {
    $verdict = Get-PythonVerdict -Exe $candidate -Modules $requiredModules
    if ($verdict.Modules -and $verdict.Versions) {
        Write-Diag "[resolve-python] selected (pinned match): $candidate"
        Write-Output $candidate
        exit 0
    }
    if ($verdict.Modules) {
        Write-Diag "[resolve-python] modules ok but $($verdict.Detail): $candidate"
    }
}

# 第 2 轮：模块齐全即可（版本不同也能跑，只是可能有 warning）
foreach ($candidate in $uniqueCandidates) {
    $verdict = Get-PythonVerdict -Exe $candidate -Modules $requiredModules
    if ($verdict.Modules) {
        Write-Diag "[resolve-python] selected (modules ok, versions differ): $candidate"
        Write-Output $candidate
        exit 0
    }
}

# 第 3 轮：只要能跑（构建时允许，避免因缺依赖直接失败）
if ($AllowMissingPackages) {
    foreach ($candidate in $uniqueCandidates) {
        if (Test-PythonRuns -Exe $candidate) {
            Write-Diag "[resolve-python] selected (fallback, dependencies missing): $candidate"
            Write-Output $candidate
            exit 0
        }
    }
}

$moduleNames = ($requiredModules -join ', ')
throw @"
未找到满足 $Mode 依赖的 Python 解释器（需要: $moduleNames）。

建议按以下任一方式修复：
  1. 使用本仓库配套的 conda 环境：
       conda activate $DEFAULT_CONDA_ENV
       python -m pip install -r backend\requirements.txt
  2. 创建独立虚拟环境：
       python -m venv backend\.venv
       backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
  3. 显式指定解释器：
       `$env:AITASK_PYTHON = 'C:\path\to\python.exe'
      或设置 AITASK_CONDA_ENV 指向正确的 conda 环境名
"@
