<#
.SYNOPSIS
    AItask / PathWise Android APK 一键同步与打包脚本（基于 Capacitor）。

.DESCRIPTION
    自动完成：
    1. 探测 JAVA_HOME（优先环境变量，自动回退到 Android Studio 内置 JBR）与 ANDROID_HOME；
    2. 按传入的 -ServerUrl 设置 CAPACITOR_SERVER_URL（可选；留空时构建内置工作台）；
    3. 执行 npx cap sync android；
    4. 执行 android\gradlew.bat assembleDebug（或 assembleRelease）生成 APK。

.EXAMPLE
    .\scripts\build-android.ps1 -ServerUrl "https://your-app.vercel.app/m"
    生成直接连接云端移动版工作台的 Debug APK。

.EXAMPLE
    .\scripts\build-android.ps1 -SyncOnly
    仅同步 Capacitor 配置与插件，不运行 Gradle。

.EXAMPLE
    .\scripts\build-android.ps1 -VersionName '1.2.0' -VersionCode 12
    同步安装包与内置工作台的版本号后构建 Debug APK。
#>
param(
    [string]$ServerUrl = '',

    [ValidateSet('debug', 'release')]
    [string]$BuildType = 'debug',

    [switch]$SyncOnly,

    [ValidatePattern('^[0-9]+(\.[0-9]+){0,2}(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$')]
    [string]$VersionName,

    [ValidateRange(1, 2147483647)]
    [int]$VersionCode,

    [ValidatePattern('^https://[A-Za-z0-9.-]+(?::[0-9]+)?/[^?#\s]+$')]
    [string]$ReleaseManifestUrl
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$frontendDir = Join-Path $projectRoot 'nextjs-app'
$androidDir  = Join-Path $frontendDir 'android'
$gradleFile = Join-Path $androidDir 'app\build.gradle'

function Sync-AppBuildVersion([string]$NameOverride = $VersionName, [int]$CodeOverride = $VersionCode) {
    # Android 工程尚未初始化时，先用待写入的版本构建前端。
    if (-not (Test-Path -LiteralPath $gradleFile)) {
        $env:NEXT_PUBLIC_APP_VERSION = if ($NameOverride) { $NameOverride } else { '1.0.0' }
        $env:NEXT_PUBLIC_APP_VERSION_CODE = if ($CodeOverride) { "$CodeOverride" } else { '1' }
        return
    }

    $gradleContent = [System.IO.File]::ReadAllText($gradleFile)
    $namePattern = [regex]'(?m)^([ \t]*versionName[ \t]+)"([^"]+)"'
    $codePattern = [regex]'(?m)^([ \t]*versionCode[ \t]+)([0-9]+)'
    $nameMatch = $namePattern.Match($gradleContent)
    $codeMatch = $codePattern.Match($gradleContent)
    if (-not $nameMatch.Success -or -not $codeMatch.Success) {
        throw "无法从 $gradleFile 读取 versionName 或 versionCode。"
    }

    $name = if ($NameOverride) { $NameOverride } else { $nameMatch.Groups[2].Value }
    $code = if ($CodeOverride) { "$CodeOverride" } else { $codeMatch.Groups[2].Value }
    if (($name -cne $nameMatch.Groups[2].Value) -or ($code -ne $codeMatch.Groups[2].Value)) {
        $gradleContent = $namePattern.Replace($gradleContent, ('${1}"' + $name + '"'), 1)
        $gradleContent = $codePattern.Replace($gradleContent, ('${1}' + $code), 1)
        [System.IO.File]::WriteAllText($gradleFile, $gradleContent)
    }

    $env:NEXT_PUBLIC_APP_VERSION = $name
    $env:NEXT_PUBLIC_APP_VERSION_CODE = $code
}

function Resolve-JavaHome {
    if ($env:JAVA_HOME -and (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
        return $env:JAVA_HOME
    }

    $candidates = @(
        'F:\Android\android-studio\jbr',
        'C:\Program Files\Android\Android Studio\jbr',
        'D:\Android\android-studio\jbr',
        'D:\Android\Android Studio\jbr'
    )

    foreach ($dir in $candidates) {
        if (Test-Path -LiteralPath (Join-Path $dir 'bin\java.exe')) {
            return $dir
        }
    }

    $javaCmd = Get-Command java -ErrorAction SilentlyContinue
    if ($javaCmd) {
        return Split-Path -Parent (Split-Path -Parent $javaCmd.Source)
    }

    throw '未找到 JDK / Android Studio JBR，请安装 Android Studio 或设置 JAVA_HOME。'
}

function Resolve-AndroidSdk {
    foreach ($candidate in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, 'F:\Android\Sdk', "$env:LOCALAPPDATA\Android\Sdk")) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return $candidate
        }
    }
    throw '未找到 Android SDK，请安装 Android SDK 或设置 ANDROID_HOME。'
}

$normalizedUrl = $ServerUrl.Trim()
if ($normalizedUrl) {
    if ($normalizedUrl -notmatch '^https?://') {
        $normalizedUrl = "https://$normalizedUrl"
    }
    $normalizedUrl = $normalizedUrl.TrimEnd('/')
    if ($normalizedUrl -notmatch '/m$') {
        $normalizedUrl = "$normalizedUrl/m"
    }
    $env:CAPACITOR_SERVER_URL = $normalizedUrl
    Write-Host "[INFO] 绑定云端移动入口: $normalizedUrl" -ForegroundColor Cyan
}
else {
    Remove-Item Env:CAPACITOR_SERVER_URL -ErrorAction SilentlyContinue
    Write-Host '[INFO] 打包内置本机工作台。' -ForegroundColor Cyan
}

Push-Location $frontendDir
try {
    if ($ReleaseManifestUrl) {
        $env:NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL = $ReleaseManifestUrl
    }
    Sync-AppBuildVersion
    if (-not $normalizedUrl) {
        npm run build:mobile
        if ($LASTEXITCODE -ne 0) { throw '本机工作台构建失败。' }
    }
    if (-not (Test-Path -LiteralPath $androidDir)) {
        Write-Host '[1/3] 未检测到 android 工程，正在初始化 Capacitor Android...' -ForegroundColor Yellow
        npx cap add android
        if ($LASTEXITCODE -ne 0) { throw 'npx cap add android 失败。' }
        Sync-AppBuildVersion $env:NEXT_PUBLIC_APP_VERSION ([int]$env:NEXT_PUBLIC_APP_VERSION_CODE)
    }

    Write-Host '[2/3] 同步 Capacitor 配置与原生插件...' -ForegroundColor Yellow
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw 'npx cap sync android 失败。' }
}
finally {
    Pop-Location
}

if ($SyncOnly) {
    Write-Host '[OK] 已完成 Capacitor 同步（-SyncOnly）。' -ForegroundColor Green
    exit 0
}

$javaHome   = Resolve-JavaHome
$androidSdk = Resolve-AndroidSdk
$env:JAVA_HOME        = $javaHome
$env:ANDROID_HOME     = $androidSdk
$env:ANDROID_SDK_ROOT = $androidSdk
$env:PATH             = "$(Join-Path $javaHome 'bin');$env:PATH"

Write-Host "[3/3] 开始 Gradle 构建（BuildType=$BuildType）..." -ForegroundColor Yellow
Write-Host "      JAVA_HOME=$javaHome"
Write-Host "      ANDROID_HOME=$androidSdk"

$localProps = Join-Path $androidDir 'local.properties'
$escapedSdk = $androidSdk.Replace('\', '\\').Replace(':', '\:')
Set-Content -LiteralPath $localProps -Value "sdk.dir=$escapedSdk" -Encoding ASCII

$gradleTask = if ($BuildType -eq 'release') { 'assembleRelease' } else { 'assembleDebug' }

Push-Location $androidDir
try {
    & .\gradlew.bat $gradleTask
    if ($LASTEXITCODE -ne 0) { throw "Gradle $gradleTask 构建失败。" }
}
finally {
    Pop-Location
}

$apkDir = Join-Path $androidDir "app\build\outputs\apk\$BuildType"
$apkFile = Get-ChildItem -Path $apkDir -Filter '*.apk' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($apkFile) {
    Write-Host ''
    Write-Host "[OK] Android APK 构建成功: $($apkFile.FullName)" -ForegroundColor Green
}
else {
    Write-Host "[WARN] Gradle 已完成，但未在 $apkDir 找到 APK 文件。" -ForegroundColor Yellow
}
