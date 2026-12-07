#requires -Version 5.1
<#
    Restart only the card render service (port 8788).
    Called from the QQ bot tray menu; safe to run when the service is stopped.
#>
[CmdletBinding()]
param(
    [string]$ProjectDir = 'D:\projects\Card Generator'
)

$ErrorActionPreference = 'Continue'

$renderDir = Join-Path $ProjectDir 'render-service'
$logDir = Join-Path $renderDir 'logs'
$restartLog = Join-Path $logDir 'restart.log'
$renderPidFile = Join-Path $logDir 'render.pid'
$healthUrl = 'http://127.0.0.1:8788/health'

function Write-Log {
    param([string]$Message)
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    try {
        Add-Content -LiteralPath $restartLog -Value $line -Encoding ASCII
    } catch {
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
    param([int]$Port, [int]$TimeoutMs = 400)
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

function Start-RenderService {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
        throw 'node.exe not found in PATH.'
    }
    $nodePath = $node.Source
    if (-not $nodePath) {
        $nodePath = $node.Path
    }
    if (-not $nodePath) {
        throw 'Could not resolve node.exe.'
    }

    $distPage = Join-Path $ProjectDir 'dist\render.html'
    if (-not (Test-Path -LiteralPath $distPage)) {
        throw 'dist\render.html not found. Run npm run build first.'
    }

    $playwrightDir = Join-Path $renderDir 'node_modules\playwright'
    if (-not (Test-Path -LiteralPath $playwrightDir)) {
        throw 'Playwright is not installed. Run npm install and npx playwright install chromium.'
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
        Start-Sleep -Milliseconds 500
    }
    return $false
}

if (-not (Test-Path -LiteralPath $logDir)) {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
}

Write-Log '=== restart render service ==='

$wasRunning = Test-HttpOk -Url $healthUrl -TimeoutSec 2
if (Stop-RenderService) {
    Write-Log 'old render service stopped'
} elseif ($wasRunning) {
    Write-Log 'render service responded but no stoppable pid was found; continuing'
} else {
    Write-Log 'render service was not running'
}

# Wait for the port to be released before starting a new instance
for ($i = 0; $i -lt 20; $i++) {
    if (-not (Test-Port -Port 8788)) {
        break
    }
    Start-Sleep -Milliseconds 250
}
if (Test-Port -Port 8788) {
    Write-Log 'ERROR: port 8788 is still in use after stopping'
    exit 1
}

$process = $null
try {
    $process = Start-RenderService
    Write-Log ("render service starting (pid {0})" -f $process.Id)
} catch {
    Write-Log ("ERROR: {0}" -f $_.Exception.Message)
    exit 1
}

if (-not (Wait-RenderHealth -Seconds 60)) {
    Write-Log 'ERROR: render service did not become healthy within 60s'
    if ($process) {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
    exit 1
}

Write-Log 'render service restarted and healthy'
exit 0
