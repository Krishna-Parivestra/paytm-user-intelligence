$ErrorActionPreference = 'Stop'

Write-Host ''
Write-Host 'Paytm User Intelligence - first-time setup' -ForegroundColor Cyan
Write-Host 'This creates a NEW .env file for this standalone Paytm project.' -ForegroundColor DarkGray
Write-Host ''

if (Test-Path '.env') {
    throw 'A .env file already exists. I will not overwrite it or rotate your existing secrets. If this is a fresh extraction and you do not expect this file, stop and check the folder before continuing.'
}

if (-not (Test-Path '.env.example')) {
    throw 'Cannot find .env.example. Run this script from the extracted project folder.'
}

$email = Read-Host 'Enter the email address you want to use to sign in (press Enter for admin@paytm.local)'
if ([string]::IsNullOrWhiteSpace($email)) { $email = 'admin@paytm.local' }
if ($email -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') {
    throw 'That email address does not look valid. Run the script again and enter a valid email address.'
}

function New-RandomHex {
    param([Parameter(Mandatory = $true)][int]$ByteCount)
    $bytes = New-Object byte[] $ByteCount
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
        return ([BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant())
    }
    finally {
        $rng.Dispose()
    }
}

Copy-Item '.env.example' '.env'
$content = Get-Content '.env' -Raw
$replacements = @{
    'POSTGRES_ADMIN_PASSWORD' = (New-RandomHex 32)
    'POSTGRES_APP_PASSWORD' = (New-RandomHex 32)
    'POSTGRES_WORKER_PASSWORD' = (New-RandomHex 32)
    'APP_ENCRYPTION_KEY' = (New-RandomHex 32)
    'IDENTITY_HMAC_KEY' = (New-RandomHex 32)
    'BOOTSTRAP_ADMIN_EMAIL' = $email
    'BOOTSTRAP_ADMIN_PASSWORD' = (New-RandomHex 24)
}

foreach ($key in $replacements.Keys) {
    $value = [string]$replacements[$key]
    $pattern = '(?m)^' + [regex]::Escape($key) + '=.*$'
    $replacement = $key + '=' + $value
    $content = [regex]::Replace($content, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($match) $replacement })
}

Set-Content -Path '.env' -Value $content -Encoding ASCII

Write-Host ''
Write-Host 'Setup file created successfully.' -ForegroundColor Green
Write-Host 'Dashboard address: http://localhost:8081' -ForegroundColor Cyan
Write-Host 'Campaign filter: parivestra_gold' -ForegroundColor Cyan
Write-Host ''
Write-Host 'SAVE THESE FIRST-TIME LOGIN DETAILS:' -ForegroundColor Yellow
Write-Host ('Email: ' + $email) -ForegroundColor Yellow
Write-Host ('Password: ' + $replacements['BOOTSTRAP_ADMIN_PASSWORD']) -ForegroundColor Yellow
Write-Host ''
Write-Host 'The password is also stored in this folder''s .env file.' -ForegroundColor DarkGray
Write-Host 'Do not share .env or these login details in chat.' -ForegroundColor DarkGray
