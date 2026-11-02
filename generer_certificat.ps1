# ============================================================
# Regeneration du certificat HTTPS pour l'adresse IP actuelle
#
# - Reutilise l'autorite locale existante (certs-ca/ca.key +
#   certs/ca.crt) : les postes clients n'ont donc pas besoin de
#   reinstaller le CA quand seule l'IP change.
# - Ajoute automatiquement l'IP actuelle au certificat serveur.
# - Redemarre Nginx.
#
# Usage :  .\generer_certificat.ps1
#
# Prerequis : image sgce-inm/backend:1.0 (fournit OpenSSL).
# ============================================================

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# 1. Adresses IPv4 du reseau local (exclut loopback, APIPA et Docker/WSL 172.16/12)
$ips = @(
    Get-NetIPAddress -AddressFamily IPv4 |
        Where-Object {
            $_.IPAddress -notmatch '^(127\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.)'
        } |
        Select-Object -ExpandProperty IPAddress |
        Sort-Object -Unique
)

if ($ips.Count -eq 0) { throw "Aucune adresse IPv4 locale detectee." }
$nomMachine = $env:COMPUTERNAME
Write-Host ("Adresses IP detectees : " + ($ips -join ", ")) -ForegroundColor Cyan

# Le certificat couvre toutes les interfaces : le site reste valide que les
# postes clients passent par le Wi-Fi ou par le cable Ethernet.
$san = "DNS:localhost,DNS:$nomMachine,IP:127.0.0.1"
foreach ($adresse in $ips) { $san += ",IP:$adresse" }

# 2. Dossier de travail (OpenSSL est fourni par l'image backend)
$work = Join-Path $env:TEMP "sgce_cert"
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Path $work | Out-Null

# 3. Autorite locale : reutilisee si elle existe deja
$caKey = Join-Path $root "certs-ca\ca.key"
$caCrt = Join-Path $root "certs\ca.crt"
$caExiste = (Test-Path $caKey) -and (Test-Path $caCrt)
if ($caExiste) {
    Copy-Item $caKey (Join-Path $work "ca.key") -Force
    Copy-Item $caCrt (Join-Path $work "ca.crt") -Force
    Write-Host "Autorite locale existante reutilisee." -ForegroundColor Green
}

@'
set -e
cd /work
if [ ! -f ca.key ] || [ ! -f ca.crt ]; then
  openssl req -x509 -newkey rsa:4096 -nodes -keyout ca.key -out ca.crt -days 3650 -sha256 \
    -subj "/C=MG/O=Imprimerie Nationale/CN=SGCFC-INM Local CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign"
fi

openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr \
  -subj "/C=MG/O=SGCFC-INM/CN=SGCFC-INM"

cat > ext.cnf <<EOF
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=__SAN__
EOF

openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out server.crt -days 825 -sha256 -extfile ext.cnf

rm -f server.csr ext.cnf ca.srl
'@.Replace('__SAN__', $san) |
    Set-Content -Path (Join-Path $work "gen.sh") -Encoding ASCII

docker run --rm -v "${work}:/work" --entrypoint sh sgce-inm/backend:1.0 /work/gen.sh
if ($LASTEXITCODE -ne 0) { throw "Generation du certificat echouee." }

# 4. Installation des fichiers utilises par Nginx
Copy-Item (Join-Path $work "server.crt") (Join-Path $root "certs\server.crt") -Force
Copy-Item (Join-Path $work "server.key") (Join-Path $root "certs\server.key") -Force
Copy-Item (Join-Path $work "ca.crt") (Join-Path $root "certs\ca.crt") -Force
if (-not $caExiste) {
    New-Item -ItemType Directory -Force -Path (Join-Path $root "certs-ca") | Out-Null
    Copy-Item (Join-Path $work "ca.key") (Join-Path $root "certs-ca\ca.key") -Force
    Write-Host "Nouvelle autorite creee : installez certs\ca.crt sur les postes clients." -ForegroundColor Yellow
}

docker compose restart frontend
Write-Host ("Certificat regenere pour : " + ($ips -join ", ")) -ForegroundColor Green
