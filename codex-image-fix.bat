<# : ============================================================
@echo off
setlocal
rem  Codex image generation config fix (Windows)
rem  Ref: https://github.com/Wei-Shaw/sub2api/issues/4438
rem  Edits %USERPROFILE%\.codex\config.toml via the PowerShell
rem  code embedded below, kills codex if it is running.
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex (Get-Content -Raw '%~f0')"
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
============================================================ #>

$ErrorActionPreference = 'Stop'

$codexDir = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$config = Join-Path $codexDir 'config.toml'
$headerLine = 'http_headers = { "x-openai-actor-authorization" = "local-image-extension" }'

# ---------- 1. Stop ChatGPT desktop / codex if running ----------
# New ChatGPT desktop bundles codex as its backend. Close the app window
# gracefully first so it does not show a crash dialog, then kill leftovers.
$relaunchChatGPT = $false
$appProcs = Get-Process -Name 'ChatGPT*' -ErrorAction SilentlyContinue
if ($appProcs) {
    Write-Host '[!] ChatGPT desktop is running, closing it...'
    $relaunchChatGPT = $true
    $appProcs | ForEach-Object { $null = $_.CloseMainWindow() }
    Start-Sleep -Seconds 3
    Get-Process -Name 'ChatGPT*' -ErrorAction SilentlyContinue |
        Stop-Process -Force -ErrorAction SilentlyContinue
    Write-Host '[+] ChatGPT desktop closed.'
}
$procs = Get-Process -Name 'codex*' -ErrorAction SilentlyContinue
if ($procs) {
    Write-Host '[!] Codex process is running, killing it...'
    $procs | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
    Write-Host '[+] Codex process terminated.'
} else {
    Write-Host '[i] No leftover codex process.'
}

# ---------- 2. Check config file ----------
if (-not (Test-Path -LiteralPath $config)) {
    Write-Host "[x] ERROR: config file not found: $config"
    exit 1
}
# Read/write via .NET so UTF-8 content is preserved on Windows PowerShell 5.1
$lines = [System.IO.File]::ReadAllLines($config)

# ---------- 3. Find the provider in use ----------
$provider = $null
foreach ($line in $lines) {
    if ($line -match '^\s*\[') { break }
    if ($line -match '^\s*model_provider\s*=\s*"([^"]*)"') { $provider = $Matches[1]; break }
}
if (-not $provider) {
    foreach ($line in $lines) {
        if ($line -match '^\[model_providers\.("?)([^\]"]+)\1\]\s*$') {
            $provider = $Matches[2]
            Write-Host "[i] No top-level model_provider set, using first provider found: $provider"
            break
        }
    }
}
if (-not $provider) {
    Write-Host '[x] ERROR: no custom provider ([model_providers.xxx] section) found in config.'
    exit 1
}

$hdr1 = "[model_providers.$provider]"
$hdr2 = "[model_providers.`"$provider`"]"
$provFound = $false
foreach ($line in $lines) {
    $t = $line.Trim()
    if ($t -eq $hdr1 -or $t -eq $hdr2) { $provFound = $true; break }
}
if (-not $provFound) {
    Write-Host "[x] ERROR: model_provider = `"$provider`" but section [model_providers.$provider] was not found."
    exit 1
}
Write-Host "[i] Provider in use: $provider"

# ---------- 4. Rewrite config ----------
$out = New-Object System.Collections.Generic.List[string]
$inProv = $false; $inFeat = $false; $featFound = $false
$seenAuth = $false; $seenHdr = $false; $seenImg = $false
$changed = $false
$nblank = 0

function Add-Blanks {
    while ($script:nblank -gt 0) { $script:out.Add(''); $script:nblank-- }
}

function Add-ProvMissing {
    if (-not $script:seenAuth) {
        $script:out.Add('requires_openai_auth = false')
        $script:changed = $true
        Write-Host '    [+] Added requires_openai_auth = false'
    }
    if (-not $script:seenHdr) {
        $script:out.Add($script:headerLine)
        $script:changed = $true
        Write-Host '    [+] Added x-openai-actor-authorization header'
    }
}
function Add-FeatMissing {
    if (-not $script:seenImg) {
        $script:out.Add('image_generation = true')
        $script:changed = $true
        Write-Host '    [+] Added image_generation = true under [features]'
    }
}

foreach ($line in $lines) {
    $t = $line.Trim()
    if ($t -match '^\[') {
        if ($inProv) { Add-ProvMissing; $inProv = $false }
        if ($inFeat) { Add-FeatMissing; $inFeat = $false }
        Add-Blanks
        if ($t -eq $hdr1 -or $t -eq $hdr2) { $inProv = $true }
        elseif ($t -eq '[features]') { $inFeat = $true; $featFound = $true }
        $out.Add($line)
        continue
    }
    if (($inProv -or $inFeat) -and $t -eq '') { $nblank++; continue }
    Add-Blanks
    if ($inProv) {
        if ($line -match '^\s*requires_openai_auth\s*=') {
            $seenAuth = $true
            if ($line -match '=\s*false') {
                $out.Add($line)
                Write-Host '    [=] requires_openai_auth = false already set, skipping'
            } else {
                $out.Add('requires_openai_auth = false')
                $changed = $true
                Write-Host '    [~] Changed requires_openai_auth to false'
            }
            continue
        }
        if ($line -match '^\s*http_headers\s*=') {
            $seenHdr = $true
            if ($line -match 'x-openai-actor-authorization') {
                $out.Add($line)
                Write-Host '    [=] x-openai-actor-authorization header already set, skipping'
            } elseif ($line -match '\{\s*\}') {
                $out.Add($headerLine)
                $changed = $true
                Write-Host '    [+] Added x-openai-actor-authorization header'
            } else {
                $out.Add(($line -replace '\}[^}]*$', ', "x-openai-actor-authorization" = "local-image-extension" }'))
                $changed = $true
                Write-Host '    [~] Merged x-openai-actor-authorization into existing http_headers'
            }
            continue
        }
    }
    if ($inFeat -and $line -match '^\s*image_generation\s*=') {
        $seenImg = $true
        if ($line -match '=\s*true') {
            $out.Add($line)
            Write-Host '    [=] image_generation = true already set, skipping'
        } else {
            $out.Add('image_generation = true')
            $changed = $true
            Write-Host '    [~] Changed image_generation to true'
        }
        continue
    }
    $out.Add($line)
}
if ($inProv) { Add-ProvMissing }
if ($inFeat) { Add-FeatMissing }
Add-Blanks
if (-not $featFound) {
    $out.Add('')
    $out.Add('[features]')
    $out.Add('image_generation = true')
    $changed = $true
    Write-Host '    [+] Added [features] section with image_generation = true'
}

# ---------- 5. Save ----------
if (-not $changed) {
    Write-Host '[OK] All settings already present, nothing to change.'
} else {
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $backup = "$config.bak.$stamp"
    Copy-Item -LiteralPath $config -Destination $backup -Force
    [System.IO.File]::WriteAllLines($config, $out)
    Write-Host "[OK] Config updated. Backup saved to: $backup"
}

# ---------- 6. Relaunch ChatGPT if we closed it ----------
if ($relaunchChatGPT) {
    $exe = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Filter 'ChatGPT.exe' -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($exe) {
        Start-Process $exe.FullName
        Write-Host '[OK] ChatGPT desktop relaunched.'
    } else {
        Write-Host '[i] Please reopen the ChatGPT app manually.'
    }
}
Write-Host '[OK] Done. Notes:'
Write-Host '     - You MUST start a NEW task/session; old sessions do not reload the image tool'
Write-Host '     - Restart any Codex sessions in VS Code / JetBrains manually'
Write-Host '     - In the sub2api console choose "API Key Mode", not the old compat mode'
exit 0
