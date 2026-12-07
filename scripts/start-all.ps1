#requires -Version 5.1
<#
    Start the card render service first, wait until it is healthy,
    then launch the QQ bot via the bot bat (discovered by content,
    so this file stays ASCII-only and safe for Windows PowerShell 5.1).

    Usage:
        powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-all.ps1
        powershell ... -File scripts\start-all.ps1 -Watch
#>
[CmdletBinding()]
param(
    [string]$ProjectDir = 'D:\projects\Card Generator',
    [string]$BotDir = 'D:\DSH Workspace\qqbot',
    [int]$HealthTimeoutSeconds = 90,
    [switch]$Watch
)

$ErrorActionPreference = 'Stop'

$renderDir = Join-Path $ProjectDir 'render-service'
$logDir = Join-Path $renderDir 'logs'
$launcherLog = Join-Path $logDir 'launcher.log'
$renderPidFile = Join-Path $logDir 'render.pid'
$healthUrl = 'http://127.0.0.1:8788/health'

function Write-Log {
    param([string]$Message)
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Write-Host $line
    try {
        Add-Content -LiteralPath $launcherLog -Value $line -Encoding ASCII
    } catch {
        # logging failure must not block startup
    }
}

function Test-HttpOk {
    param([string]$Url, [int]$TimeoutSec = 2)
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSec
        return ($response.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Test-Port {
    param([int]$Port, [int]$TimeoutMs = 600)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) {
            return $false
        }
        $client.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Find-BatByContent {
    param([string]$Directory, [string]$Marker)
    if (-not (Test-Path -LiteralPath $Directory)) {
        return $null
    }
    $files = Get-ChildItem -LiteralPath $Directory -Filter '*.bat' -File -ErrorAction SilentlyContinue
    foreach ($file in $files) {
        try {
            if (Select-String -LiteralPath $file.FullName -Pattern $Marker -SimpleMatch -Quiet) {
                return $file.FullName
            }
        } catch {
            # ignore unreadable files
        }
    }
    return $null
}

function Start-RenderService {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
        throw 'node.exe not found in PATH. Install Node.js 20+ first.'
    }
    $nodePath = $node.Source
    if (-not $nodePath) {
        $nodePath = $node.Path
    }
    if (-not $nodePath) {
        throw 'Could not resolve the node.exe path.'
    }

    $playwrightDir = Join-Path $renderDir 'node_modules\playwright'
    if (-not (Test-Path -LiteralPath $playwrightDir)) {
        throw "Playwright is not installed. Run in render-service: npm install; npx playwright install chromium"
    }

    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $stdout = Join-Path $logDir ("render-{0}.out.log" -f $stamp)
    $stderr = Join-Path $logDir ("render-{0}.err.log" -f $stamp)

    $process = Start-Process -FilePath $nodePath `
        -ArgumentList 'server.mjs' `
        -WorkingDirectory $renderDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $stdout `
        -RedirectStandardError $stderr `
        -PassThru

    Set-Content -LiteralPath $renderPidFile -Value $process.Id -Encoding ASCII
    return $process
}

function Wait-RenderHealth {
    param([int]$Seconds)
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-HttpOk -Url $healthUrl -TimeoutSec 2) {
            return $true
        }
        Start-Sleep -Milliseconds 700
    }
    return $false
}

# ---------------------------------------------------------------------------

if (-not (Test-Path -LiteralPath $logDir)) {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}

Write-Log '=== card render launcher ==='
Write-Log ("project: {0}" -f $ProjectDir)
Write-Log ("bot:     {0}" -f $BotDir)

$distPage = Join-Path $ProjectDir 'dist\render.html'
if (-not (Test-Path -LiteralPath $distPage)) {
    Write-Log 'ERROR: dist\render.html not found.'
    Write-Log 'Run "npm run build" in the project root, then try again.'
    exit 1
}

$srcDir = Join-Path $ProjectDir 'src'
$newestSource = Get-ChildItem -LiteralPath $srcDir -Recurse -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
if ($newestSource) {
    $distTime = (Get-Item -LiteralPath $distPage).LastWriteTime
    if ($newestSource.LastWriteTime -gt $distTime) {
        Write-Log ("WARNING: source is newer than dist ({0}). Run npm run build." -f $newestSource.Name)
    }
}

if (Test-HttpOk -Url $healthUrl -TimeoutSec 2) {
    Write-Log 'render service already running on port 8788'
} else {
    try {
        $renderProcess = Start-RenderService
        Write-Log ("render service starting (pid {0})" -f $renderProcess.Id)
    } catch {
        Write-Log ("ERROR: {0}" -f $_.Exception.Message)
        exit 1
    }

    if (-not (Wait-RenderHealth -Seconds $HealthTimeoutSeconds)) {
        Write-Log ("ERROR: render service did not become healthy within {0}s." -f $HealthTimeoutSeconds)
        Write-Log ("Check logs in {0}" -f $logDir)
        Stop-Process -Id $renderProcess.Id -Force -ErrorAction SilentlyContinue
        exit 1
    }
    Write-Log 'render service is healthy'
}

$portAstr = 6185
$portSnow = 5099
$astrUp = Test-Port -Port $portAstr
$snowUp = Test-Port -Port $portSnow

if ($astrUp -or $snowUp) {
    Write-Log ("bot is already running (AstrBot={0}, SnowLuma={1}), skip startup" -f $astrUp, $snowUp)
} else {
    $botBat = Find-BatByContent -Directory $BotDir -Marker 'start-hidden.vbs'
    if (-not $botBat) {
        $fallback = Join-Path $BotDir 'start-bot.bat'
        if (Test-Path -LiteralPath $fallback) {
            $botBat = $fallback
        }
    }
    if (-not $botBat) {
        Write-Log ("ERROR: no bot launcher found in {0}" -f $BotDir)
        exit 1
    }

    Write-Log ("starting bot: {0}" -f $botBat)
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', ('"' + $botBat + '"') -WorkingDirectory $BotDir -WindowStyle Minimized | Out-Null

    for ($i = 0; $i -lt 30; $i++) {
        if ((Test-Port -Port $portAstr) -and (Test-Port -Port $portSnow)) {
            break
        }
        Start-Sleep -Seconds 1
    }
    Write-Log ("bot status: AstrBot={0}, SnowLuma={1}" -f (Test-Port -Port $portAstr), (Test-Port -Port $portSnow))
}

if ($Watch) {
    Write-Log 'watch mode enabled: Ctrl+C to stop supervising (services keep running)'
    while ($true) {
        Start-Sleep -Seconds 15
        if (-not (Test-HttpOk -Url $healthUrl -TimeoutSec 2)) {
            Write-Log 'render service is not responding, restarting...'
            try {
                Start-RenderService | Out-Null
                if (Wait-RenderHealth -Seconds 60) {
                    Write-Log 'render service restarted'
                } else {
                    Write-Log 'render service restart failed'
                }
            } catch {
                Write-Log ("render restart error: {0}" -f $_.Exception.Message)
            }
        }
    }
}

Write-Log 'launcher finished; services keep running in background'
exit 0
