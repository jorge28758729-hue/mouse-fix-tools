#!/bin/bash
set -e
cd "$(dirname "$0")"

echo "=== MOUSE FIX - Generador de instalador macOS (.dmg) ==="
if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Necesitas tener instalado Node.js (https://nodejs.org)."
  exit 1
fi

npm install
npm run dist:mac

echo ""
echo "Listo! Los instaladores .dmg y .zip quedaron en la carpeta: release/"
open release/
