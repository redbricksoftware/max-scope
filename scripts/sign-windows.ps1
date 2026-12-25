<#
sign-windows.ps1: Windows code signing for Max-Scope via Azure Artifact Signing (Microsoft Trusted Signing).

Adapted from Barkhausen's BkSign.ps1. Authenticates with Azure CLI OIDC (azure/login) in GitHub Actions so
no signing secret or certificate file is stored in the repository.

Modes:
  -Mode plan    Verify inputs and pinned tools, print targets and exact signtool command; signs nothing.
  -Mode sign    Sign all PE targets with RFC 3161 SHA-256 timestamping, retry transient failures, and verify.
  -Mode verify  Verify signtool /pa, Authenticode validity, timestamp presence, and signer O=/CN= publisher.

Environment variable defaults (SIGNING_* preferred, BK_SIGNING_* accepted as fallback):
  SIGNING_ENDPOINT  | BK_SIGNING_ENDPOINT   e.g. https://eus.codesigning.azure.net/
  SIGNING_ACCOUNT   | BK_SIGNING_ACCOUNT    Artifact Signing account name
  SIGNING_PROFILE   | BK_SIGNING_PROFILE    Certificate profile name
  SIGNING_PUBLISHER | BK_SIGNING_PUBLISHER  Expected signer O= or CN= (default: RedBrick Software, Inc.)
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('plan', 'sign', 'verify')][string]$Mode,
  [Parameter(Mandatory = $true)][string[]]$Path,
  [string]$Endpoint = $(if ($env:SIGNING_ENDPOINT) { $env:SIGNING_ENDPOINT } else { $env:BK_SIGNING_ENDPOINT }),
  [string]$Account = $(if ($env:SIGNING_ACCOUNT) { $env:SIGNING_ACCOUNT } else { $env:BK_SIGNING_ACCOUNT }),
  [string]$CertProfile = $(if ($env:SIGNING_PROFILE) { $env:SIGNING_PROFILE } else { $env:BK_SIGNING_PROFILE }),
  [string]$ExpectPublisher = $(if ($env:SIGNING_PUBLISHER) { $env:SIGNING_PUBLISHER } elseif ($env:BK_SIGNING_PUBLISHER) { $env:BK_SIGNING_PUBLISHER } else { 'RedBrick Software, Inc.' }),
  [string]$TimestampUrl = 'http://timestamp.acs.microsoft.com',
  [int]$SignTimeoutSeconds = 600,
  [ValidateRange(1, 5)][int]$SignAttempts = 3,
  [ValidateRange(0, 600)][int]$SignRetryPauseSeconds = 30,
  [string]$ToolsDir = $(Join-Path $(if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }) 'max-scope-signing-tools'),
  [string]$CorrelationId = $(if ($env:GITHUB_RUN_ID) { "gh-$($env:GITHUB_RUN_ID)-$($env:GITHUB_RUN_ATTEMPT)" } else { 'local' })
)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

trap {
  Write-Host "sign-windows: ERROR: $($_.Exception.Message)"
  if ($_.InvocationInfo) { Write-Host $_.InvocationInfo.PositionMessage }
  exit 1
}

# SHA-256-pinned NuGet packages (matching Barkhausen BkSign.ps1).
$Pins = @{
  BuildTools = @{
    Id      = 'microsoft.windows.sdk.buildtools'
    Version = '10.0.28000.2957'
    Sha256  = 'b7163fc6f636172726d0985963e4f7f11c41afe1c7fdfe78f8051877360ed696'
    File    = 'bin\10.0.28000.0\x64\signtool.exe'
  }
  Dlib = @{
    Id      = 'microsoft.artifactsigning.client'
    Version = '1.0.151'
    Sha256  = '35375a4bc4e1102da729fc3d8d9925f774c3baae6b8b7ff6398d948ca9ab0d8a'
    File    = 'bin\x64\Azure.CodeSigning.Dlib.dll'
  }
}
$MinDotnetMajor = 10

function Say([string]$m) { Write-Host "sign-windows: $m" }
function Fail([string]$m) { throw "sign-windows: $m" }

function Test-PeImage([string]$f) {
  $fs = [System.IO.File]::OpenRead($f)
  try {
    if ($fs.Length -lt 64) { return $false }
    $br = New-Object System.IO.BinaryReader($fs)
    if ($br.ReadUInt16() -ne 0x5A4D) { return $false }          # "MZ"
    $fs.Position = 0x3C
    $off = $br.ReadInt32()
    if ($off -lt 64 -or $off -gt ($fs.Length - 4)) { return $false }
    $fs.Position = $off
    return ($br.ReadUInt32() -eq 0x00004550)                     # "PE\0\0"
  } finally {
    $fs.Dispose()
  }
}

function Resolve-Targets([string[]]$paths) {
  $out = New-Object System.Collections.Generic.List[string]
  foreach ($p in $paths) {
    if (-not $p) { continue }
    if (-not (Test-Path -LiteralPath $p)) { Fail "no such path: $p" }
    $item = Get-Item -LiteralPath $p
    if ($item.PSIsContainer) {
      $found = @(Get-ChildItem -LiteralPath $item.FullName -Recurse -File | Where-Object { Test-PeImage $_.FullName })
      if ($found.Count -eq 0) { Fail "no PE image under $($item.FullName)" }
      foreach ($f in $found) { $out.Add($f.FullName) }
    } else {
      if (-not (Test-PeImage $item.FullName)) { Fail "not a PE image (refused): $($item.FullName)" }
      $out.Add($item.FullName)
    }
  }
  $u = @($out | Sort-Object -Unique)
  if ($u.Count -eq 0) { Fail 'nothing to sign or verify' }
  return $u
}

function Get-PinnedTool([hashtable]$pin) {
  $dir = Join-Path $ToolsDir "$($pin.Id).$($pin.Version)"
  $tool = Join-Path $dir $pin.File
  $stamp = Join-Path $dir '.ms-sha256'
  if ((Test-Path -LiteralPath $tool) -and (Test-Path -LiteralPath $stamp) -and
      ((Get-Content -LiteralPath $stamp -Raw).Trim() -eq $pin.Sha256)) {
    return $tool
  }
  $arch = Join-Path $ToolsDir 'archives'
  New-Item -ItemType Directory -Force -Path $arch | Out-Null
  $zip = Join-Path $arch "$($pin.Id).$($pin.Version).zip"
  $cached = (Test-Path -LiteralPath $zip) -and
    ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant() -eq $pin.Sha256)
  if ($cached) {
    Say "using cached $($pin.Id) $($pin.Version) archive (SHA-256 checked)"
  } else {
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
    $url = "https://api.nuget.org/v3-flatcontainer/$($pin.Id)/$($pin.Version)/$($pin.Id).$($pin.Version).nupkg"
    Say "fetching $($pin.Id) $($pin.Version)"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
    $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
    if ($got -ne $pin.Sha256) {
      Remove-Item -LiteralPath $zip -Force
      Fail "$($pin.Id) $($pin.Version): SHA-256 $got, expected $($pin.Sha256)"
    }
  }
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  Expand-Archive -LiteralPath $zip -DestinationPath $dir
  if (-not (Test-Path -LiteralPath $tool)) { Fail "$($pin.Id) $($pin.Version) has no $($pin.File)" }
  Set-Content -LiteralPath $stamp -Value $pin.Sha256 -NoNewline
  return $tool
}

function Assert-SigningConfig {
  if (-not $Endpoint -or -not $Account -or -not $CertProfile) {
    Fail 'SIGNING_ENDPOINT, SIGNING_ACCOUNT, and SIGNING_PROFILE (or BK_SIGNING_*) must all be set to sign'
  }
  if ($Endpoint -notmatch '^https://[a-z0-9]+\.codesigning\.azure\.net/?$') {
    Fail "endpoint '$Endpoint' is not https://<region>.codesigning.azure.net/"
  }
  if ($Account -notmatch '^[A-Za-z0-9-]{3,24}$') {
    Fail "account '$Account' is not a valid Artifact Signing account name"
  }
  if ($CertProfile -notmatch '^[A-Za-z0-9-]{5,100}$') {
    Fail "profile '$CertProfile' is not a valid certificate profile name"
  }
}

function Assert-Dotnet {
  $dn = Get-Command dotnet -ErrorAction SilentlyContinue
  if (-not $dn) { Fail ".NET $MinDotnetMajor+ runtime not found (required by Azure Artifact Signing dlib)" }
  $majors = @(& $dn.Source --list-runtimes | ForEach-Object {
    if ($_ -match '^Microsoft\.NETCore\.App (\d+)\.') { [int]$Matches[1] }
  })
  if (-not ($majors | Where-Object { $_ -ge $MinDotnetMajor })) {
    Fail "no Microsoft.NETCore.App $MinDotnetMajor+ runtime (found: $($majors -join ', '))"
  }
  if (-not $env:DOTNET_ROOT) { $env:DOTNET_ROOT = Split-Path -Parent $dn.Source }
}

function Invoke-Verify([string]$signtool, [string[]]$files) {
  $bad = 0
  foreach ($f in $files) {
    $log = & $signtool verify /pa /v $f 2>&1 | Out-String
    $ok = ($LASTEXITCODE -eq 0)
    $sig = Get-AuthenticodeSignature -LiteralPath $f
    $subject = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '' }
    $pub = [regex]::Escape($ExpectPublisher)
    $why = @()
    if (-not $ok) { $why += 'signtool verify /pa failed' }
    if ($sig.Status -ne 'Valid') { $why += "Authenticode status $($sig.Status)" }
    if (-not $sig.TimeStamperCertificate -or $log -notmatch 'The signature is timestamped') { $why += 'no timestamp' }
    if ($subject -notmatch "(^|,\s*)(O|CN)=`"?$pub`"?(\s*,|$)") { $why += "signer '$subject' does not match '$ExpectPublisher'" }
    if ($why.Count) {
      $bad++
      Say "FAIL $f : $($why -join '; ')"
      Write-Host $log
    } else {
      Say "verified $f (signer O/CN = $ExpectPublisher, timestamped cert valid through $($sig.TimeStamperCertificate.NotAfter.ToString('yyyy-MM-dd')))"
    }
  }
  if ($bad) { Fail "$bad of $($files.Count) file(s) failed verification" }
  Say "all $($files.Count) file(s) verified"
}

# ---- main ----
$targets = @(Resolve-Targets $Path)
Say "${Mode}: $($targets.Count) PE file(s)"
$targets | ForEach-Object { Say "  $_" }

if ($Mode -eq 'sign') { Assert-SigningConfig }
$signtool = Get-PinnedTool $Pins.BuildTools
Say "signtool $($Pins.BuildTools.Version): $signtool"

switch ($Mode) {
  'plan' {
    $dlib = Get-PinnedTool $Pins.Dlib
    Say "dlib $($Pins.Dlib.Id) $($Pins.Dlib.Version): $dlib"
    $cfg = if ($Endpoint -and $Account -and $CertProfile) {
      Assert-SigningConfig
      "$Endpoint $Account/$CertProfile"
    } else {
      '(not configured: signing is off)'
    }
    Say "would sign with: azure $cfg, publisher '$ExpectPublisher', timestamp $TimestampUrl"
    Say "command: signtool sign /v /fd SHA256 /tr $TimestampUrl /td SHA256 /dlib <dlib> /dmdf <metadata.json> <files>"
  }
  'sign' {
    Assert-Dotnet
    $dlib = Get-PinnedTool $Pins.Dlib
    $meta = Join-Path $ToolsDir "metadata-$PID.json"
    # Exclude every credential source except AzureCliCredential so OIDC login works cleanly with no IMDS hang.
    @{
      Endpoint               = $Endpoint
      CodeSigningAccountName = $Account
      CertificateProfileName = $CertProfile
      CorrelationId          = $CorrelationId
      ExcludeCredentials     = @(
        'EnvironmentCredential',
        'WorkloadIdentityCredential',
        'ManagedIdentityCredential',
        'SharedTokenCacheCredential',
        'VisualStudioCredential',
        'VisualStudioCodeCredential',
        'AzurePowerShellCredential',
        'AzureDeveloperCliCredential',
        'InteractiveBrowserCredential'
      )
    } | ConvertTo-Json | ForEach-Object {
      [System.IO.File]::WriteAllText($meta, $_, (New-Object System.Text.UTF8Encoding $false))
    }

    $so = $null
    $se = $null
    try {
      $q = { param($a) '"' + ($a -replace '"', '\"') + '"' }
      $argv = @('sign', '/v', '/fd', 'SHA256', '/tr', $TimestampUrl, '/td', 'SHA256', '/dlib', $dlib, '/dmdf', $meta) + $targets
      $so = Join-Path $ToolsDir "signtool-$PID.out"
      $se = Join-Path $ToolsDir "signtool-$PID.err"
      for ($attempt = 1; $attempt -le $SignAttempts; $attempt++) {
        Say "signtool sign: attempt $attempt of $SignAttempts"
        $proc = Start-Process -FilePath $signtool -ArgumentList (($argv | ForEach-Object { & $q $_ }) -join ' ') `
          -NoNewWindow -PassThru -RedirectStandardOutput $so -RedirectStandardError $se
        $null = $proc.Handle
        $done = $proc.WaitForExit($SignTimeoutSeconds * 1000)
        if (-not $done) {
          $proc.Kill()
          $proc.WaitForExit()
        }
        foreach ($f in $so, $se) {
          if (Test-Path -LiteralPath $f) {
            Get-Content -LiteralPath $f | ForEach-Object { Write-Host "  signtool: $_" }
          }
        }
        if (-not $done) { Fail "signtool sign did not finish in $SignTimeoutSeconds s (killed)" }
        if ($proc.ExitCode -eq 0) { break }
        if ($attempt -eq $SignAttempts) { Fail "signtool sign exited $($proc.ExitCode) (attempt $attempt of $SignAttempts)" }
        Say "signtool sign exited $($proc.ExitCode); retrying in $SignRetryPauseSeconds s"
        Start-Sleep -Seconds $SignRetryPauseSeconds
      }
    } finally {
      foreach ($f in $meta, $so, $se) {
        if ($f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
      }
    }
    Invoke-Verify $signtool $targets
  }
  'verify' {
    Invoke-Verify $signtool $targets
  }
}
