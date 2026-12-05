<#
.SYNOPSIS
  LocalTale one-click installer (Windows 10/11 x64). Installs the FULLY LOCAL stack:
  SillyTavern + KoboldCpp (Gemma 4 + Whisper STT) + Chatterbox (local TTS) + ComfyUI (SDXL base 1.0 + SDXL-Lightning LoRA) + pack extensions.
.DESCRIPTION
  Idempotent and resumable: every step is recorded in <InstallDir>\lt_state.json, every download is sha256-checked and
  resumed with curl -C -. Re-run the same command after an error or a reboot; finished steps are skipped.
  Nothing is uploaded. No keys or tokens are written to disk. Logs: <InstallDir>\logs\install_<time>.log
.EXAMPLE
  .\lt_install.ps1                         # interactive, auto profile, fully local mode
  .\lt_install.ps1 -DryRun                 # shows what would happen, changes nothing
  .\lt_install.ps1 -InstallDir D:\LocalTale -HwProfile p16
#>
[CmdletBinding()]
param(
  [string]$InstallDir = '',
  [ValidateSet('auto','p24','p16','p12','p8','cpu')][string]$HwProfile = 'auto',
  [ValidateSet('en','de')][string]$SttLang = 'en',
  [ValidateSet('local','text')][string]$Mode = 'local',
  [switch]$DryRun,
  [switch]$Yes,
  [switch]$AcceptLicenses,
  [switch]$Force,
  [switch]$NoShortcuts,
  [double]$SimulateVramGB = -1,
  [string[]]$Skip = @()
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Skip = @($Skip | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
$PackDir = Split-Path -Parent $PSScriptRoot
$C = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'lt_components.json') | ConvertFrom-Json
$IsWin = ($env:OS -eq 'Windows_NT')
if (-not $InstallDir) {
  if ($IsWin -and (Test-Path 'D:\')) { $InstallDir = 'D:\LocalTale' } elseif ($IsWin) { $InstallDir = 'C:\LocalTale' } else { $InstallDir = Join-Path ([IO.Path]::GetTempPath()) 'LocalTale_dryrun' }
}
$Root = $InstallDir
$Stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$LogDir = Join-Path $Root 'logs'
if ($DryRun) { $LogDir = Join-Path ([IO.Path]::GetTempPath()) 'lt_dryrun_logs' }
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$LogFile = Join-Path $LogDir ("install_{0}.log" -f $Stamp)
$StateFile = Join-Path $Root 'lt_state.json'
$script:State = @{}
$script:Report = New-Object System.Collections.ArrayList

function Log([string]$m, [string]$lvl = 'INFO') {
  $line = '{0} [{1}] {2}' -f (Get-Date -Format 'HH:mm:ss'), $lvl, $m
  Add-Content -Path $LogFile -Value $line -Encoding UTF8
  $col = @{ INFO = 'Gray'; OK = 'Green'; WARN = 'Yellow'; ERR = 'Red'; STEP = 'Cyan'; DRY = 'Magenta' }[$lvl]
  if (-not $col) { $col = 'Gray' }
  Write-Host $line -ForegroundColor $col
}
function Note([string]$m) { [void]$script:Report.Add($m); Log $m 'OK' }
function Ask([string]$q) {
  if ($Yes) { return $true }
  $a = Read-Host ($q + ' [j/N / y/N]')
  return ($a -match '^(j|ja|y|yes)$')
}
function P([string[]]$parts) { $p = $parts[0]; for ($i = 1; $i -lt $parts.Count; $i++) { $p = Join-Path $p $parts[$i] }; return $p }

# ---------- state (resume) ----------
function Load-State {
  if (Test-Path $StateFile) {
    $o = Get-Content -Raw -Encoding UTF8 $StateFile | ConvertFrom-Json
    foreach ($p in $o.PSObject.Properties) { $script:State[$p.Name] = $p.Value }
  }
}
function Save-State {
  if ($DryRun) { return }
  $tmp = $StateFile + '.tmp'
  ($script:State | ConvertTo-Json -Depth 5) | Set-Content -Path $tmp -Encoding UTF8
  Move-Item -Force $tmp $StateFile
}
function Step([string]$id, [string]$title, [scriptblock]$body) {
  if ($Skip -contains $id) { Log "skip $id (-Skip)" 'WARN'; return }
  if (-not $Force -and $script:State.ContainsKey($id) -and $script:State[$id].done) { Log "$title - already done ($($script:State[$id].at)), skipping" 'OK'; return }
  Log "== $title" 'STEP'
  $script:NoMark = $false
  & $body
  if (-not $DryRun -and -not $script:NoMark) { $script:State[$id] = @{ done = $true; at = (Get-Date -Format s) }; Save-State }
}

# ---------- helpers ----------
function Sha([string]$f) { return (Get-FileHash -Algorithm SHA256 -Path $f).Hash.ToLower() }
function Download([string]$url, [string]$dest, [string]$sha, [string]$label, [hashtable]$headers = @{}) {
  if (Test-Path $dest) {
    if (-not $sha) { Log "$label present (no publisher checksum)" 'OK'; return }
    if ((Sha $dest) -eq $sha.ToLower()) { Log "$label present, sha256 ok" 'OK'; return }
    Log "$label present but sha256 differs - downloading again" 'WARN'
    if (-not $DryRun) { Remove-Item -Force $dest }
  }
  if ($DryRun) { Log "would download $label <- $url" 'DRY'; return }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
  $part = $dest + '.part'
  $ca = @('-L', '--fail', '--retry', '5', '--retry-delay', '5', '-C', '-', '-o', $part)
  foreach ($k in $headers.Keys) { $ca += @('-H', ('{0}: {1}' -f $k, $headers[$k])) }
  $ca += $url
  Log "downloading $label (resumable) ..."
  & curl.exe @ca
  if ($LASTEXITCODE -ne 0) {
    if ($LASTEXITCODE -eq 33 -and (Test-Path $part)) { Log 'server refused resume - restarting download' 'WARN'; Remove-Item -Force $part; & curl.exe @($ca | Where-Object { $_ -ne '-C' -and $_ -ne '-' }) }
    if ($LASTEXITCODE -ne 0) { throw "download failed ($LASTEXITCODE): $label. Re-run the installer to resume." }
  }
  if ($sha) {
    $h = Sha $part
    if ($h -ne $sha.ToLower()) { Remove-Item -Force $part; throw "sha256 mismatch for $label (got $h). File deleted. Re-run; if it repeats, the publisher changed the file - check the pack's MODELS.md." }
    Log "$label sha256 ok" 'OK'
  } else { Log ("$label has no publisher checksum - recorded sha256 {0} (trust on first use)" -f (Sha $part)) 'WARN' }
  Move-Item -Force $part $dest
}
function Run([string]$exe, [string[]]$a, [string]$what) {
  if ($DryRun) { Log ("would run: {0} {1}" -f $exe, ($a -join ' ')) 'DRY'; return }
  Log ("run: {0} {1}" -f (Split-Path -Leaf $exe), ($a -join ' '))
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'   # native stderr must not abort (Windows PowerShell 5.1)
  try { & $exe @a 2>&1 | ForEach-Object { Add-Content -Path $LogFile -Value ("    " + $_) -Encoding UTF8 }; $rc = $LASTEXITCODE } finally { $ErrorActionPreference = $eap }
  if ($rc -ne 0) { throw "$what failed (exit $rc). Details in $LogFile" }
}
function Backup-Dir([string]$dir) {
  if (-not (Test-Path $dir) -or $DryRun) { return }
  $b = P @($Root, 'backups', $Stamp, (Split-Path -Leaf $dir))
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $b) | Out-Null
  Copy-Item -Recurse -Force $dir $b
  Log "backup: $dir -> $b"
}
function Copy-Tree([string]$src, [string]$dst) {
  if ($DryRun) { Log "would copy $src -> $dst" 'DRY'; return }
  Backup-Dir $dst
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item -Recurse -Force (Join-Path $src '*') $dst
}
function Git-Pin([string]$url, [string]$dir, [string]$ref) {
  if (Test-Path (Join-Path $dir '.git')) {
    if ($DryRun) { Log "would update $dir to $ref" 'DRY'; return }
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { $dirty = (& git -C $dir status --porcelain 2>$null) | Where-Object { $_ -notmatch '^\?\?' } } finally { $ErrorActionPreference = $eap }
    if ($dirty) { Log "$dir has local changes - not updating (your changes are kept)" 'WARN'; return }
    Run 'git' @('-C', $dir, 'fetch', '--depth', '1', 'origin', $ref) "git fetch $dir"
    Run 'git' @('-C', $dir, 'checkout', '--force', 'FETCH_HEAD') "git checkout $dir"
  } else {
    if ((Test-Path $dir) -and (Get-ChildItem $dir -Force | Select-Object -First 1)) { Backup-Dir $dir; if (-not $DryRun) { Remove-Item -Recurse -Force $dir } }
    Run 'git' @('init', '-q', $dir) "git init $dir"
    Run 'git' @('-C', $dir, 'remote', 'add', 'origin', $url) "git remote $dir"
    Run 'git' @('-C', $dir, 'fetch', '--depth', '1', 'origin', $ref) "git fetch $dir"
    Run 'git' @('-C', $dir, 'checkout', '--force', 'FETCH_HEAD') "git checkout $dir"
  }
}
function HfUrl($m) { return ('https://huggingface.co/{0}/resolve/{1}/{2}' -f $m.repo, $m.rev, $m.file) }

# ---------- 0. banner ----------
Load-State
Log ("LocalTale installer v{0} | mode={1} | dir={2} | dry-run={3}" -f $C.pack_version, $Mode, $Root, [bool]$DryRun) 'STEP'
if (-not $IsWin -and -not $DryRun) { throw 'This installer is for Windows 10/11. On other systems use AGENTS.md with your AI agent.' }
if ($Root -match '\s' -or $Root.Length -gt 40) { Log 'Install path has spaces or is long - a short path like D:\LocalTale avoids Windows long-path errors.' 'WARN' }

# ---------- 1. preflight ----------
$gpuName = 'none'; $vram = 0.0; $driver = ''
if ($SimulateVramGB -ge 0) { $vram = $SimulateVramGB; $gpuName = 'simulated' }
else {
  $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
  if ($smi) {
    $q = (& nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits | Select-Object -First 1) -split ',\s*'
    $gpuName = $q[0]; $vram = [math]::Round([double]$q[1] / 1024, 1); $driver = $q[2]
  }
}
Log ("GPU: {0} | VRAM {1} GB | driver {2}" -f $gpuName, $vram, $driver)
if ($HwProfile -eq 'auto') {
  $HwProfile = 'cpu'
  foreach ($p in @('p24', 'p16', 'p12', 'p8')) { if ($vram -ge $C.profiles.$p.min_vram_gb) { $HwProfile = $p; break } }
}
$PR = $C.profiles.$HwProfile
Log ("profile {0}: {1}" -f $HwProfile, $PR.label) 'OK'
if ($driver -and $IsWin) { try { if ([double]($driver.Split('.')[0]) -lt 570 -and $gpuName -match 'RTX 50') { Log 'RTX 50 needs NVIDIA driver 570 or newer - update the driver first.' 'WARN' } } catch { Write-Verbose "driver version not parsed" } }
$images = [bool]$PR.images -and $Mode -eq 'local'
$voice = $Mode -eq 'local'
$llmKey = 'llm_{0}' -f $PR.llm
$LlmM = $C.models.$llmKey
$WHI = $C.models.($PR.whisper)
# disk estimate
$need = [double]$LlmM.size + [double]$WHI.size + 2.5e9
if ($voice) { $need += 3.4e9 + 6e9 }
if ($images) { $need += 6.94e9 + 0.4e9 + 6e9 }
$needGB = [math]::Ceiling($need / 1e9)
if ($IsWin) {
  $drive = (Split-Path -Qualifier $Root).TrimEnd(':')
  $free = [math]::Floor((Get-PSDrive $drive).Free / 1e9)
  Log "disk: need about $needGB GB, free $free GB on ${drive}:"
  if ($free -lt $needGB) { throw "Not enough disk space on ${drive}: (need about $needGB GB)." }
} else { Log "disk: need about $needGB GB" }

# ---------- 2. licences ----------
$lic = New-Object System.Collections.ArrayList
[void]$lic.Add(@('SillyTavern', $C.apps.sillytavern.license, $C.apps.sillytavern.home))
[void]$lic.Add(@('KoboldCpp', $C.apps.koboldcpp.license, $C.apps.koboldcpp.home))
[void]$lic.Add(@($LlmM.file, $LlmM.license, ('https://huggingface.co/' + $LlmM.repo)))
[void]$lic.Add(@(('Whisper ' + $WHI.file), $WHI.license, ('https://huggingface.co/' + $WHI.repo)))
if ($voice) { [void]$lic.Add(@('Chatterbox TTS (Resemble AI)', $C.apps.chatterbox.license, $C.apps.chatterbox.home)) }
if ($images) {
  [void]$lic.Add(@('ComfyUI', $C.apps.comfyui.license, $C.apps.comfyui.home))
  foreach ($k in @('sdxl_base', 'sdxl_lightning_lora')) { $m = $C.models.$k; $h = $m.PSObject.Properties['page']; if ($h) { $u = $m.page } else { $u = 'https://huggingface.co/' + $m.repo }; [void]$lic.Add(@($m.file, $m.license, $u)) }
}
Write-Host ''
Write-Host 'Licences of what will be downloaded (from the original publishers):' -ForegroundColor Cyan
foreach ($l in $lic) { Write-Host ('  - {0}: {1}  [{2}]' -f $l[0], $l[1], $l[2]) }
Write-Host '  Read each licence before commercial use. SDXL (CreativeML OpenRAIL++-M) has use restrictions.' -ForegroundColor Yellow
Write-Host '  Your outputs: you are responsible. Do not create content of real people without consent.' -ForegroundColor Yellow
Write-Host ''
if (-not $AcceptLicenses -and -not $DryRun) {
  $a = Read-Host 'Type  YES  to accept these licences and continue'
  if ($a -ne 'YES') { throw 'Licences not accepted - nothing was installed.' }
}
Log 'licences accepted' 'OK'

# ---------- 3. tools ----------
Step 'tools' 'Tools: git, Node.js 20+, 7-Zip, ffmpeg' {
  foreach ($t in @('git', 'node', '7zip', 'ffmpeg')) {
    $info = $C.tools.$t
    $cmd = @{ git = 'git'; node = 'node'; '7zip' = '7z'; ffmpeg = 'ffmpeg' }[$t]
    $found = Get-Command $cmd -ErrorAction SilentlyContinue
    if (-not $found -and $t -eq '7zip' -and (Test-Path 'C:\Program Files\7-Zip\7z.exe')) { $found = $true }
    if ($found) { Log "$t found" 'OK'; continue }
    $opt = [bool]($info.PSObject.Properties['optional'] -and $info.optional)
    if ($DryRun) { Log "would install $t via winget ($($info.winget))" 'DRY'; continue }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { if ($opt) { Log "$t missing and no winget - optional, continuing" 'WARN'; continue } else { throw "$t is missing and winget is not available. Install $t from $($info.url) and re-run." } }
    if (Ask "Install $t with winget ($($info.winget))?") {
      Run 'winget' @('install', '-e', '--id', $info.winget, '--accept-package-agreements', '--accept-source-agreements', '--silent') "winget $t"
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    } elseif (-not $opt) { throw "$t is required." }
  }
  if (-not $DryRun) {
    $nv = (& node --version).TrimStart('v'); if ([version]$nv -lt [version]$C.tools.node.min) { throw "Node.js $nv is too old (need 20+). Update Node.js and re-run." }
  }
}
$SevenZip = 'C:\Program Files\7-Zip\7z.exe'; if (-not (Test-Path $SevenZip)) { $SevenZip = '7z' }

$Apps = Join-Path $Root 'apps'; $Models = Join-Path $Root 'models'; $Stack = Join-Path $Root 'stack'
$ST = Join-Path $Apps 'SillyTavern'; $STU = P @($ST, 'data', 'default-user')
$KD = Join-Path $Apps 'koboldcpp'; $CUI = Join-Path $Apps 'ComfyUI_windows_portable'; $CBV = P @($Apps, 'chatterbox', 'venv')
if (-not $DryRun) { foreach ($d in @($Apps, $Models, $Stack, (Join-Path $Root 'voices'), (P @($Root, 'voices', 'own')))) { New-Item -ItemType Directory -Force -Path $d | Out-Null } }

# ---------- 4. SillyTavern ----------
Step 'sillytavern' ("SillyTavern {0}" -f $C.apps.sillytavern.ref) {
  Git-Pin $C.apps.sillytavern.git $ST $C.apps.sillytavern.ref
  if (-not $DryRun) { Push-Location $ST; try { Run 'npm' @('install', '--no-audit', '--no-fund', '--loglevel=error', '--omit=dev') 'npm install (SillyTavern)' } finally { Pop-Location } }
  else { Log 'would run npm install --omit=dev in SillyTavern' 'DRY' }
}
Step 'st_data' 'SillyTavern: pack extensions, presets, workflows' {
  $S = Join-Path $PackDir 'sillytavern'
  foreach ($d in @('extensions', 'QuickReplies', 'TextGen Settings', 'instruct', 'context', (P @('user', 'workflows')), (P @('user', 'files')))) { if (-not $DryRun) { New-Item -ItemType Directory -Force -Path (Join-Path $STU $d) | Out-Null } }
  foreach ($e in (Get-ChildItem (Join-Path $S 'extensions') -Directory)) { Copy-Tree $e.FullName (P @($STU, 'extensions', $e.Name)) }
  foreach ($d in @('TextGen Settings', 'instruct', 'context')) { if (-not $DryRun) { Copy-Item -Force (P @($S, 'presets', $d, '*')) (Join-Path $STU $d) } }
  if (-not $DryRun) {
    Copy-Item -Force (P @($PackDir, 'comfyui', 'workflows_st', '*.json')) (P @($STU, 'user', 'workflows'))
    Copy-Item -Force (P @($S, 'quick_replies', '*.json')) (Join-Path $STU 'QuickReplies')
    $set = Join-Path $STU 'settings.json'; $def = P @($ST, 'default', 'content', 'settings.json')
    if (-not (Test-Path $set) -and (Test-Path $def)) { Copy-Item $def $set; Log 'created settings.json from SillyTavern defaults' }
  }
  foreach ($x in $C.apps.st_extensions) { Git-Pin $x.git (P @($STU, 'extensions', $x.name)) $x.commit }
}

# ---------- 5. KoboldCpp + LLM + Whisper ----------
Step 'koboldcpp' ("KoboldCpp {0}" -f $C.apps.koboldcpp.version) {
  if ($PR.PSObject.Properties['kobold'] -and $PR.kobold -eq 'nocuda') { Download $C.apps.koboldcpp.url_nocuda (Join-Path $KD 'koboldcpp.exe') $C.apps.koboldcpp.sha256_nocuda 'koboldcpp-nocuda.exe' }
  else { Download $C.apps.koboldcpp.url (Join-Path $KD 'koboldcpp.exe') $C.apps.koboldcpp.sha256 'koboldcpp.exe' }
}
Step ('model_' + $llmKey) ("LLM {0} ({1:N1} GB)" -f $LlmM.file, ($LlmM.size / 1e9)) { Download (HfUrl $LlmM) (P @($Models, 'llm', $LlmM.file)) $LlmM.sha256 $LlmM.file }
Step ('model_' + $PR.whisper) ("Whisper STT {0}" -f $WHI.file) { Download (HfUrl $WHI) (P @($Models, 'whisper', $WHI.file)) $WHI.sha256 $WHI.file }
Step ('kcpps_' + $HwProfile + '_' + $llmKey) 'KoboldCpp config for this profile' {
  $tpl = P @($PackDir, 'local_stack', ('kobold_{0}.kcpps.template' -f $HwProfile))
  $k = Get-Content -Raw -Encoding UTF8 $tpl | ConvertFrom-Json
  $k.model = @((P @($Models, 'llm', $LlmM.file))); $k.model_param = (P @($Models, 'llm', $LlmM.file))
  $k.whispermodel = (P @($Models, 'whisper', $WHI.file)); $k.admindir = (Join-Path $KD 'admin_configs')
  $k.threads = [int][math]::Max(2, [math]::Floor([Environment]::ProcessorCount / 2) - 1)
  if ($DryRun) { Log ("would write {0} (ctx {1})" -f (Join-Path $KD 'lt_local.kcpps'), $k.contextsize) 'DRY'; return }
  New-Item -ItemType Directory -Force -Path (Join-Path $KD 'admin_configs') | Out-Null
  $j = $k | ConvertTo-Json -Depth 5
  Set-Content -Encoding UTF8 -Path (Join-Path $KD 'lt_local.kcpps') -Value $j
  Set-Content -Encoding UTF8 -Path (P @($KD, 'admin_configs', 'lt_local.kcpps')) -Value $j
}

# ---------- 6. Chatterbox (local TTS) ----------
if ($voice) {
  Step 'uv' ("uv {0}" -f $C.apps.uv.version) {
    $z = P @($Apps, 'uv', 'uv.zip')
    Download $C.apps.uv.url $z $C.apps.uv.sha256 'uv'
    if (-not $DryRun) { Expand-Archive -Force $z (Join-Path $Apps 'uv') }
  }
  $UV = P @($Apps, 'uv', 'uv.exe')
  Step 'chatterbox_env' 'Chatterbox Python env (torch cu128 + chatterbox-tts)' {
    $cb = $C.apps.chatterbox
    $env:UV_PYTHON_INSTALL_DIR = P @($Apps, 'uv', 'python')
    Run $UV @('python', 'install', $cb.python) 'uv python install'
    Run $UV @('venv', '--python', $cb.python, $CBV) 'uv venv'
    $py = P @($CBV, 'Scripts', 'python.exe')
    if ($PR.tts_device -eq 'cuda') { Run $UV @('pip', 'install', '--python', $py, ('torch==' + $cb.torch), ('torchaudio==' + $cb.torchaudio), '--index-url', $cb.torch_index) 'torch (CUDA)' }
    else { Run $UV @('pip', 'install', '--python', $py, ('torch==' + $cb.torch), ('torchaudio==' + $cb.torchaudio), '--index-url', 'https://download.pytorch.org/whl/cpu') 'torch (CPU)' }
    Run $UV @('pip', 'install', '--python', $py, '--no-deps', $cb.package) 'chatterbox-tts'
    Run $UV @(@('pip', 'install', '--python', $py) + @($cb.deps)) 'chatterbox dependencies'
  }
  Step 'chatterbox_model' 'Chatterbox multilingual model files' {
    $cb = $C.apps.chatterbox
    foreach ($f in $cb.files) {
      $u = 'https://huggingface.co/{0}/resolve/{1}/{2}' -f $cb.repo, $cb.rev, $f.f
      Download $u (P @($Models, 'chatterbox', $f.f)) $f.sha256 ('chatterbox ' + $f.f)
      if (-not $f.sha256 -and -not $DryRun) { $len = (Get-Item (P @($Models, 'chatterbox', $f.f))).Length; if ($len -ne [long]$f.size) { throw "size mismatch for $($f.f)" } }
    }
  }
}

# ---------- 7. ComfyUI ----------
if ($images) {
  Step 'comfyui' ("ComfyUI portable {0}" -f $C.apps.comfyui.version) {
    $z = P @($Root, 'downloads', 'ComfyUI_windows_portable_nvidia.7z')
    Download $C.apps.comfyui.url $z $C.apps.comfyui.sha256 'ComfyUI portable'
    if ($DryRun) { Log "would extract to $CUI" 'DRY'; return }
    if (Test-Path (P @($CUI, 'ComfyUI', 'main.py'))) { Log 'ComfyUI already extracted - keeping it (your models and nodes stay)' 'OK' }
    else { Run $SevenZip @('x', '-y', ('-o' + $Apps), $z) 'extract ComfyUI' }
  }
  foreach ($k in @('sdxl_base', 'sdxl_lightning_lora')) {
    $m = $C.models.$k
    Step ('model_' + $k) ("image model {0}" -f $m.file) {
      $sub = $m.dir -replace '^comfy/', ''
      $dest = P @($CUI, 'ComfyUI', 'models', ($sub -replace '/', '\'), $m.file)
      Download (HfUrl $m) $dest $m.sha256 $m.file
    }
  }
}

# ---------- 8. local stack scripts + config ----------
Step 'stack' 'Local stack scripts (TTS bridge, image swap proxy, start/stop)' {
  if (Test-Path (Join-Path $Stack 'lt_voices.json')) { if (-not $DryRun) { Copy-Item -Force (Join-Path $Stack 'lt_voices.json') (Join-Path $Stack ('lt_voices.json.bak_' + $Stamp)) } }
  $keepMap = Test-Path (Join-Path $Stack 'lt_voices.json')
  if ($DryRun) { Log "would copy local_stack -> $Stack" 'DRY'; return }
  Get-ChildItem (Join-Path $PackDir 'local_stack') -File | Where-Object { $_.Name -notlike '*.template' -and -not ($keepMap -and $_.Name -eq 'lt_voices.json') } | ForEach-Object { Copy-Item -Force $_.FullName $Stack }
  foreach ($b in @('LT_Start_Local.bat', 'LT_Stop.bat')) { Copy-Item -Force (P @($PackDir, 'local_stack', $b)) $Root }
}
Step 'config' 'Write lt_config.json' {
  $cfg = [ordered]@{
    root = $Root; profile = $HwProfile; mode = $Mode; ctx = [int]$PR.ctx; images = $images; voice = $voice; stt_lang = $SttLang
    st_dir = $ST; st_user = $STU; kobold_exe = (Join-Path $KD 'koboldcpp.exe'); kobold_cfg = (Join-Path $KD 'lt_local.kcpps')
    comfy_dir = $CUI; cb_python = (P @($CBV, 'Scripts', 'python.exe')); cb_model_dir = (Join-Path $Models 'chatterbox'); tts_device = $PR.tts_device
    voices_dir = (Join-Path $Root 'voices'); swap_threshold_gb = $(if ($PR.PSObject.Properties['swap_threshold_gb']) { $PR.swap_threshold_gb } else { 9 })
  }
  $preset = @{ 65536 = 'LT Gemma4 Local 64k'; 32768 = 'LT Gemma4 Local 32k'; 16384 = 'LT Gemma4 Local 16k'; 8192 = 'LT Gemma4 Local 8k' }[[int]$PR.ctx]
  $cfg['st_preset'] = $preset
  if ($DryRun) { Log ('would write lt_config.json: ' + (($cfg | ConvertTo-Json -Compress))) 'DRY'; return }
  ($cfg | ConvertTo-Json) | Set-Content -Encoding UTF8 (Join-Path $Root 'lt_config.json')
}
if (-not $NoShortcuts -and $IsWin) {
  Step 'shortcuts' 'Desktop shortcuts' {
    if ($DryRun) { Log 'would create desktop shortcuts LocalTale Start (local) / LocalTale Stop' 'DRY'; return }
    $ws = New-Object -ComObject WScript.Shell; $desk = [Environment]::GetFolderPath('Desktop')
    foreach ($s in @(@('LocalTale Start (local).lnk', 'LT_Start_Local.bat'), @('LocalTale Stop.lnk', 'LT_Stop.bat'))) {
      $l = $ws.CreateShortcut((Join-Path $desk $s[0])); $l.TargetPath = (Join-Path $Root $s[1]); $l.WorkingDirectory = $Root; $l.Save()
    }
  }
}

# ---------- 9. verify ----------
Log '== Verify' 'STEP'
$bad = 0
function Check([string]$what, [bool]$ok) { if ($ok) { Log "ok   $what" 'OK' } else { Log "FAIL $what" 'ERR'; $script:bad++ } }
if ($DryRun) { Log 'dry-run: verification skipped (nothing was installed)' 'DRY' }
else {
  Check 'SillyTavern server.js' (Test-Path (Join-Path $ST 'server.js'))
  Check 'pack extensions' ((Test-Path (P @($STU, 'extensions', 'VoiceCast', 'index.js'))) -and (Test-Path (P @($STU, 'extensions', 'CallMode', 'index.js'))) -and (Test-Path (P @($STU, 'extensions', 'SceneView', 'index.js'))))
  Check 'koboldcpp.exe' (Test-Path (Join-Path $KD 'koboldcpp.exe'))
  Check ("LLM sha256 " + $LlmM.file) ((Sha (P @($Models, 'llm', $LlmM.file))) -eq $LlmM.sha256)
  Check 'Whisper model' (Test-Path (P @($Models, 'whisper', $WHI.file)))
  if ($voice) {
    $py = P @($CBV, 'Scripts', 'python.exe')
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $out = & $py -c "import torch, chatterbox; print('cuda' if torch.cuda.is_available() else 'cpu')" 2>&1
    $ErrorActionPreference = $eap
    Check ("Chatterbox import ({0})" -f ($out | Select-Object -Last 1)) ($LASTEXITCODE -eq 0)
    if ($PR.tts_device -eq 'cuda' -and ($out | Select-Object -Last 1) -ne 'cuda') { Log 'torch sees no CUDA - voice would run on CPU. Update the NVIDIA driver.' 'WARN' }
  }
  if ($images) {
    Check 'ComfyUI main.py' (Test-Path (P @($CUI, 'ComfyUI', 'main.py')))
    Check 'SDXL checkpoint' (Test-Path (P @($CUI, 'ComfyUI', 'models', 'checkpoints', $C.models.sdxl_base.file)))
  }
  foreach ($p in @(5001, 7861, 8000, 8188, 8190)) { if (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) { Log "port $p is in use by another program - LocalTale Start will stop only its own processes; free the port if start fails" 'WARN' } }
}

Write-Host ''
if ($bad -gt 0) { Log "$bad check(s) failed - read the lines above, fix, then run the installer again (it resumes)." 'ERR'; exit 1 }
Log 'DONE.' 'OK'
Write-Host ''
Write-Host 'Next:' -ForegroundColor Cyan
Write-Host '  1. Double-click "LocalTale Start (local)" on the desktop (first start takes a few minutes).'
Write-Host '  2. In SillyTavern press Ctrl+F5, pick the preset shown in the start window and import the example adventure from sillytavern\example_card (see README).'
Write-Host '  3. Phone/tablet: reach the PC over Tailscale (see README, Mobile).'
Write-Host ("Log: {0}" -f $LogFile)
