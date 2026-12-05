<#  lt_stop.ps1 - LocalTale pack (MIT). Stops ONLY processes that were started from this install folder
    (KoboldCpp, voice bridge, ComfyUI, image proxy, SillyTavern). Other programs are never touched. #>
param([switch]$Quiet)
$Root = Split-Path -Parent $PSScriptRoot
$rx = [regex]::Escape($Root)
$procs = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -match $rx -and $_.ProcessId -ne $PID -and $_.Name -match '^(koboldcpp|python|node|cmd)(\.exe)?$' -and $_.CommandLine -notmatch 'lt_stop\.ps1|lt_start_local\.ps1' }
foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; if (-not $Quiet) { Write-Host ("stopped {0} ({1})" -f $p.Name, $p.ProcessId) } } catch { Write-Verbose "already gone" } }
$flag = Join-Path $Root 'apps\SillyTavern\data\default-user\user\files\grok_stt.json'
if (Test-Path $flag) { Remove-Item -Force $flag -ErrorAction SilentlyContinue }
if (-not $Quiet) { Write-Host 'LocalTale stopped.' -ForegroundColor Green; Start-Sleep 3 }
