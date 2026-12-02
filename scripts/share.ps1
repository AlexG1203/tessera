# Pornește aplicatia (varianta de productie) pe adresa publica pe care o dai, ca oricine sa o poata deschide intr-un browser.
#
#   .\scripts\share.ps1 -PublicUrl https://numele-tau.trycloudflare.com
#
# De ce un script: aplicatia verifica de unde vine fiecare cerere care schimba ceva (login, cumparare, plan) si accepta doar adresele din
# ALLOWED_ORIGINS. Cu o adresa publica noua, paginile s-ar vedea, dar fiecare click ar primi "bad_origin". Scriptul pune adresa in ambele
# locuri potrivite (ALLOWED_ORIGINS si NEXT_PUBLIC_SITE_URL, care face si cookie-urile "secure" pe https).
param(
  [Parameter(Mandatory = $true)][string]$PublicUrl,
  [int]$Port = 3000,
  [switch]$SkipBuild
)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

$PublicUrl = $PublicUrl.Trim().TrimEnd("/")
if ($PublicUrl -notmatch '^https://[a-z0-9.-]+$') { throw "PublicUrl trebuie sa fie de forma https://nume.exemplu (fara cale, fara port). Primit: $PublicUrl" }

# valorile pe care le citeste Next: aceleasi pentru build si pentru server
$env:NEXT_PUBLIC_SITE_URL = $PublicUrl
$env:ALLOWED_ORIGINS = "$PublicUrl,http://localhost:$Port"

if (-not $SkipBuild) {
  Write-Host "1/2  Construiesc aplicatia pentru $PublicUrl ..." -ForegroundColor Cyan
  & npm run build
  if ($LASTEXITCODE -ne 0) { throw "build a esuat" }
}
Write-Host "2/2  Pornesc serverul pe portul $Port. Adresa publica: $PublicUrl" -ForegroundColor Green
Write-Host "     Lasa aceasta fereastra deschisa cat timp se uita oamenii. Ctrl+C opreste totul." -ForegroundColor Yellow
& node --env-file=.env.local node_modules/next/dist/bin/next start -p $Port
