<#
Run from PowerShell as the normal Windows user. The optional -Setup switch
adds one hosts entry and trusts a newly generated local TLS leaf certificate.
Only the hosts-file operation requests Windows administrator privileges.
#>
[CmdletBinding()]
param([switch]$Setup, [switch]$AddHostOnly, [switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
$hostnameForZoom = 'zoom.hireflow.test'
$hostsFile = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'

function Test-HireFlowHostMapping {
    $found = $false
    foreach ($line in (Get-Content -LiteralPath $hostsFile)) {
        $tokens = ($line.Split('#')[0].Trim() -split '\s+')
        if ($tokens -contains $hostnameForZoom) {
            if ($tokens[0] -ne '127.0.0.1') {
                throw 'A conflicting zoom.hireflow.test entry exists. Review the Windows hosts file.'
            }
            $found = $true
        }
    }
    return $found
}

if ($AddHostOnly) {
    if (-not (Test-HireFlowHostMapping)) {
        Add-Content -LiteralPath $hostsFile -Encoding Ascii -Value ([Environment]::NewLine + '127.0.0.1 zoom.hireflow.test # HireFlow local Zoom callback')
        Clear-DnsClientCache
    }
    exit 0
}

$project = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$python = Join-Path $project '.venv\Scripts\python.exe'
$helper = Join-Path $PSScriptRoot 'zoom_callback.py'
$certFolder = Join-Path $env:LOCALAPPDATA 'HireFlow\certs'
$certPath = Join-Path $certFolder 'zoom.pem'
$keyPath = Join-Path $certFolder 'zoom-key.pem'
if (-not (Test-Path -LiteralPath $python)) { throw "Missing project Python at $python" }

if (-not (Test-HireFlowHostMapping)) {
    if (-not $Setup) { throw 'Missing zoom.hireflow.test hosts entry. Run Start-ZoomCallback.ps1 -Setup first.' }
    Write-Host 'Windows will request permission to add the local hostname.'
    $shell = Join-Path $PSHOME 'powershell.exe'
    if ($PSVersionTable.PSEdition -eq 'Core') { $shell = Join-Path $PSHOME 'pwsh.exe' }
    $elevated = Start-Process -FilePath $shell -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @(
        '-NoProfile', '-File', ('"' + $PSCommandPath + '"'), '-AddHostOnly'
    )
    if ($elevated.ExitCode -ne 0 -or -not (Test-HireFlowHostMapping)) {
        throw 'Could not add the hostname. See backend/INTERVIEW_SETUP.md for the manual step.'
    }
}

$addresses = @([Net.Dns]::GetHostAddresses($hostnameForZoom))
if ($addresses.Count -ne 1 -or $addresses[0].IPAddressToString -ne '127.0.0.1') {
    throw 'Windows must resolve zoom.hireflow.test only to 127.0.0.1.'
}
Write-Host 'Verified zoom.hireflow.test resolves to 127.0.0.1.'

if (-not (Test-Path -LiteralPath $certPath) -or -not (Test-Path -LiteralPath $keyPath)) {
    if (-not $Setup) { throw 'Missing certificate files. Run Start-ZoomCallback.ps1 -Setup first.' }
    $pin = & $python -B $helper --create-certificate
    if ($LASTEXITCODE -ne 0) { throw 'Unable to create the certificate. Existing files were left untouched.' }
    $leaf = [Security.Cryptography.X509Certificates.X509Certificate2]::new($certPath)
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($hash.ComputeHash($leaf.RawData)).Replace('-','') }
    finally { $hash.Dispose() }
    if ($pin -ne $digest -or $leaf.Subject -ne 'CN=zoom.hireflow.test') { throw 'Unexpected certificate. Stopping.' }
    Write-Host "Windows will ask to trust the new local server certificate. Thumbprint $($leaf.Thumbprint)"
    $store = [Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
    try {
        $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
        $store.Add($leaf)
    } finally { $store.Close() }
}

$certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new($certPath)
if ($certificate.NotAfter -lt (Get-Date)) { throw 'The local Zoom certificate has expired. See INTERVIEW_SETUP.md.' }
Write-Host "Local certificate expires $($certificate.NotAfter)."
if ($CheckOnly) { return }

$listener = Get-NetTCPConnection -State Listen -LocalPort 8443 -ErrorAction SilentlyContinue
if ($listener) {
    $status = Invoke-RestMethod -Uri 'https://zoom.hireflow.test:8443/health' -TimeoutSec 5
    if ($status.service -ne 'hireflow-zoom-callback') { throw 'Another process is using port 8443.' }
    Write-Host 'HireFlow Zoom callback is already running.'
    return
}
Write-Host 'Keep this terminal open while connecting Zoom. Press Ctrl+C when finished.'
& $python -B $helper
if ($LASTEXITCODE -ne 0) { throw 'The local callback stopped with an error.' }
