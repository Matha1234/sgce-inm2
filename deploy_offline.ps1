# ============================================================
# Deploiement hors ligne GCFCR-INM
#
# A utiliser quand le reseau est trop lent/instable pour un
# `docker compose build` classique (telechargements pip/npm).
#
# Principe :
#   - backend  : repart de l'image existante (dependances deja
#                installees) et copie le code courant ;
#   - frontend : construit `dist` en local puis le copie dans
#                l'image nginx existante.
#
# Prerequis : les images sgce-inm/backend:1.0 et
# sgce-inm/frontend:1.0 doivent deja exister.
#
# Usage :  .\deploy_offline.ps1
# ============================================================

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

Write-Host "== 1/5 : build du frontend local (npm run build) ==" -ForegroundColor Cyan
Push-Location "$root\sgce_frontend"
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm run build a echoue" }
Pop-Location

Write-Host "== 2/5 : image backend (code courant) ==" -ForegroundColor Cyan
docker build -f "$root\sgce_backend\Dockerfile.offline" -t sgce-inm/backend:1.0 "$root\sgce_backend"
if ($LASTEXITCODE -ne 0) { throw "build backend echoue" }

Write-Host "== 3/5 : image frontend (dist local) ==" -ForegroundColor Cyan
$ctx = Join-Path $env:TEMP "sgce_frontend_ctx"
if (Test-Path $ctx) { Remove-Item $ctx -Recurse -Force }
New-Item -ItemType Directory -Path $ctx | Out-Null
Copy-Item "$root\sgce_frontend\dist" "$ctx\dist" -Recurse -Force
Copy-Item "$root\sgce_frontend\nginx.conf" "$ctx\nginx.conf" -Force
@'
FROM sgce-inm/frontend:1.0
COPY dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
'@ | Set-Content "$ctx\Dockerfile" -Encoding UTF8
docker build -t sgce-inm/frontend:1.0 $ctx
if ($LASTEXITCODE -ne 0) { throw "build frontend echoue" }

Write-Host "== 4/5 : redemarrage des conteneurs ==" -ForegroundColor Cyan
docker compose up -d --force-recreate
if ($LASTEXITCODE -ne 0) { throw "docker compose up a echoue" }

Write-Host "== 5/5 : verification du backend ==" -ForegroundColor Cyan
Start-Sleep -Seconds 5
docker compose ps
Write-Host "--- dernieres lignes du backend ---" -ForegroundColor Cyan
docker compose logs --tail 30 backend

Write-Host ""
Write-Host "Deploiement termine." -ForegroundColor Green
Write-Host "Le backend applique migrate puis rattraper_estimations_ia --appliquer au demarrage." -ForegroundColor Green
Write-Host "Verifier : http://localhost/  et  https://localhost/" -ForegroundColor Green
