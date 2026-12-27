param(
  [switch]$SkipVirtualDisplay,
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'

function Refresh-SessionPath {
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machinePath;$userPath"
}

function Ensure-WingetPackage {
  param(
    [string]$CommandName,
    [string]$WingetId,
    [string]$DisplayName
  )

  if ($CommandName -and (Get-Command $CommandName -ErrorAction SilentlyContinue)) {
    Write-Host "[OK] $DisplayName ya esta instalado." -ForegroundColor Green
    return
  }

  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "No se encontro 'winget'. Instala App Installer desde Microsoft Store o instala $DisplayName manualmente."
  }

  Write-Host "[+] Instalando $DisplayName ($WingetId)..." -ForegroundColor Cyan
  winget install --id $WingetId --exact --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) {
    throw "Fallo la instalacion de $DisplayName (codigo $LASTEXITCODE)."
  }
  Refresh-SessionPath
}

Write-Host '=== MOUSE FIX - Instalador Windows (sin Git) ===' -ForegroundColor Cyan

# 1. Verificar que el script este dentro de la carpeta del proyecto
$TargetDir = $PSScriptRoot
if (-not (Test-Path (Join-Path $TargetDir 'package.json'))) {
  throw "No se encontro 'package.json' en $TargetDir. Copia este script dentro de la carpeta del proyecto MOUSE FIX y vuelve a ejecutarlo."
}

# 2. Requisito base: Node.js LTS
Ensure-WingetPackage -CommandName 'node' -WingetId 'OpenJS.NodeJS.LTS' -DisplayName 'Node.js LTS'

# 3. Virtual Display Driver (opcional para Escritorio Extendido en Web Deck)
if (-not $SkipVirtualDisplay) {
  $vddAnswer = Read-Host 'Instalar Virtual Display Driver (necesario para Escritorio Extendido en el celular)? [S/n]'
  if ([string]::IsNullOrWhiteSpace($vddAnswer) -or $vddAnswer -match '^[sSyY]') {
    $vddInstalled = winget list --id VirtualDrivers.Virtual-Display-Driver --exact 2>$null | Select-String 'VirtualDrivers.Virtual-Display-Driver'
    if ($vddInstalled) {
      Write-Host '[OK] Virtual Display Driver ya esta instalado.' -ForegroundColor Green
    } else {
      Ensure-WingetPackage -CommandName '' -WingetId 'VirtualDrivers.Virtual-Display-Driver' -DisplayName 'Virtual Display Driver'
      Write-Host '[!] Recuerda abrir "VDD Control" (Win + R -> VDD Control) una vez para instalar el driver de pantalla.' -ForegroundColor Yellow
    }
  }
}

Push-Location $TargetDir
try {
  # 4. Dependencias y build
  Write-Host '[+] Instalando dependencias npm...' -ForegroundColor Cyan
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { throw 'Fallo npm install.' }

  Write-Host '[+] Compilando frontend (vite build)...' -ForegroundColor Cyan
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'Fallo npm run build.' }

  # 5. Regla de Firewall para Web Deck (puerto 38420) si tiene permisos de admin
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if ($isAdmin) {
    $ruleExists = Get-NetFirewallRule -DisplayName 'MOUSE FIX Web Deck' -ErrorAction SilentlyContinue
    if (-not $ruleExists) {
      New-NetFirewallRule -DisplayName 'MOUSE FIX Web Deck' -Direction Inbound -Protocol TCP -LocalPort 38420 -Action Allow | Out-Null
      Write-Host '[OK] Regla de Firewall creada para puerto 38420.' -ForegroundColor Green
    }
  } else {
    Write-Host '[i] Nota: Si usas Web Deck desde el celular, permite el puerto TCP 38420 en el Firewall cuando Windows lo solicite.' -ForegroundColor DarkGray
  }

  # 6. Acceso directo en el Escritorio
  $electronExe = Join-Path $TargetDir 'node_modules\electron\dist\electron.exe'
  $desktopDir = [Environment]::GetFolderPath('Desktop')
  $shortcutPath = Join-Path $desktopDir 'MOUSE FIX.lnk'
  $ws = New-Object -ComObject WScript.Shell
  $sc = $ws.CreateShortcut($shortcutPath)
  if (Test-Path $electronExe) {
    $sc.TargetPath = $electronExe
    $sc.Arguments = "`"$TargetDir`""
    $sc.IconLocation = $electronExe
  } else {
    $sc.TargetPath = 'cmd.exe'
    $sc.Arguments = '/c npx.cmd electron .'
  }
  $sc.WorkingDirectory = $TargetDir
  $sc.Description = 'MOUSE FIX'
  $sc.Save()
  Write-Host "[OK] Acceso directo creado en el Escritorio: $shortcutPath" -ForegroundColor Green

  if (-not $NoLaunch) {
    Write-Host '[+] Iniciando MOUSE FIX...' -ForegroundColor Cyan
    if (Test-Path $electronExe) {
      Start-Process -FilePath $electronExe -ArgumentList "`"$TargetDir`"" -WorkingDirectory $TargetDir
    } else {
      Start-Process -FilePath 'npx.cmd' -ArgumentList 'electron', '.' -WorkingDirectory $TargetDir
    }
  }

  Write-Host '=== Instalacion completada ===' -ForegroundColor Green
} finally {
  Pop-Location
}
