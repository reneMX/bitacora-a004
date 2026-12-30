#!/usr/bin/env bash
# Corre todas las pruebas de la bitácora contra un simulador local de Google Sheets.
# No toca tu hoja real ni Netlify. Requisitos: Python 3, Node.js 18+, Playwright para Python.
#   pip install playwright && python -m playwright install chromium
set -u
AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/.." && pwd)"
COPIA="${TMPDIR:-/tmp}/bitacora-prueba"
export BITACORA_SITE="$RAIZ/site" BITACORA_COPIA="$COPIA"

# Copia de la página con URL_SHEETS vacía (los equipos de prueba usan el simulador).
rm -rf "$COPIA" && cp -r "$RAIZ/site" "$COPIA"
python3 - "$COPIA/config.js" <<'EOF'
import re, sys
p = sys.argv[1]; s = open(p, encoding="utf-8").read()
open(p, "w", encoding="utf-8").write(re.sub(r'URL_SHEETS: "[^"]*",', 'URL_SHEETS: "",', s))
EOF
# version.json de prueba, como el que escribe Netlify al publicar.
COMMIT_REF=0123456789abcdef0123456789abcdef01234567 sh "$RAIZ/scripts/version-publicada.sh" "$COPIA" > /dev/null

GAS=""
terminar() { kill "$WEB" 2>/dev/null; [ -n "$GAS" ] && kill "$GAS" 2>/dev/null; }
trap terminar EXIT
python3 "$AQUI/servidor_csp.py" "$COPIA" 8080 > /dev/null 2>&1 & WEB=$!

reiniciar_simulador() {
  [ -n "$GAS" ] && kill "$GAS" 2>/dev/null; sleep 0.3
  node "$AQUI/mock-gas.js" "$RAIZ/apps-script/Codigo.gs" > /dev/null 2>&1 & GAS=$!
  sleep 1.2
}

echo "== Caja blanca del Apps Script"
node "$AQUI/blanca_servidor.js" "$RAIZ/apps-script/Codigo.gs" > "$AQUI/resultados_blanca.json" &&
python3 -c "import json,sys; r=json.load(open(sys.argv[1])); print(sum(x['ok'] for x in r), '/', len(r), 'correctas'); [print('  FALLA:', x['grupo'], '-', x['nombre'], '->', x['detalle']) for x in r if not x['ok']]" "$AQUI/resultados_blanca.json"

fallas=0
for t in prueba prueba2 prueba3 prueba_seguridad prueba_barras prueba_version; do
  reiniciar_simulador
  echo "== $t"
  (cd "$AQUI" && python3 "$t.py" > "$AQUI/$t.log" 2>&1) || fallas=$((fallas + 1))
  grep -E "FALLA|Traceback" "$AQUI/$t.log" && fallas=$((fallas + 1))
  tail -1 "$AQUI/$t.log"
done

echo
if [ "$fallas" -eq 0 ]; then echo "Todas las pruebas pasaron."; else echo "Hubo fallas: revisa los archivos .log de esta carpeta."; exit 1; fi
