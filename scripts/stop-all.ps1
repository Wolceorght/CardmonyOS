#requires -Version 5.1
<#
    Stop the card render service and the QQ bot.
    The bot is stopped by running the bat whose content references stop-hidden.vbs.
#>
[CmdletBinding()]
param(
    [string]$ProjectDir = 'D:\projects\Card Generator',
    [string]$BotDir = 'D:\DSH Workspace\qqbot'
)

$ErrorActionPreference = 'Continue'

$renderDir = Join-Path $ProjectDir 'render-service'
$logDir = Join-Path $renderDir 'logs'
$launcherLog = Join-Path $logDir 'launcher.log'
$renderPidFile = Join-Path $logDir 'render.pid'

function Write-Log {
    param([string]$Message)
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Write-Host $line
    try {
        Add-Content -LiteralPath $launcherLog -Value $line -Encoding ASCII
    } catch {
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
        }
    }
    return $null
}

function Stop-RenderService {
    $stopped = $false

    if (Test-Path -LiteralPath $renderPidFile) {
        $raw = Get-Content -LiteralPath $renderPidFile -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($raw -match '^\d+$') {
            if (Get-Process -Id ([int]$raw) -ErrorAction SilentlyContinue) {
                Stop-Process -Id ([int]$raw) -Force -ErrorAction SilentlyContinue
                $stopped = $true
            }
        }
        Remove-Item -LiteralPath $renderPidFile -Force -ErrorAction SilentlyContinue
    }

    # fallback: find the process listening on the port
    try {
        $listeners = Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue
        foreach ($listener in $listeners) {
            if ($listener.OwningProcess) {
                Stop-Process -Id $listener.OwningProcess -Force -ErrorAction SilentlyContinue
                $stopped = $true
            }
        }
    } catch {
    }

    return $stopped
}

if (-not (Test-Path -LiteralPath $logDir)) {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}

Write-Log '=== card render stopper ==='

if (Stop-RenderService) {
    Write-Log 'render service stopped'
} else {
    Write-Log 'render service was not running'
}

$stopBat = Find-BatByContent -Directory $BotDir -Marker 'stop-hidden.vbs'
if (-not $stopBat) {
    $fallback = Join-Path $BotDir 'stop-bot.bat'
    if (Test-Path -LiteralPath $fallback) {
        $stopBat = $fallback
    }
}

if ($stopBat) {
    Write-Log ("stopping bot: {0}" -f $stopBat)
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', ('"' + $stopBat + '"') -WorkingDirectory $BotDir -WindowStyle Minimized | Out-Null
    Start-Sleep -Seconds 2
    Write-Log 'bot stop requested'
} else {
    Write-Log ("no bot stopper found in {0}" -f $BotDir)
}

Write-Log 'done'
exit 0
