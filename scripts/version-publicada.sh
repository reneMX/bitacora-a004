#!/bin/sh
# Netlify lo ejecuta en cada publicación (ver netlify.toml): escribe version.json con
# el cambio de GitHub que se publicó y la hora. La app lo muestra en el pie de página.
# Uso local: sh scripts/version-publicada.sh [carpeta]   (por omisión, site)
set -eu
carpeta="${1:-site}"
commit="$(printf '%s' "${COMMIT_REF:-}" | tr -cd '0-9a-f' | cut -c1-40)"
fecha="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf '{"commit":"%s","publicado":"%s"}\n' "$commit" "$fecha" > "$carpeta/version.json"
echo "version.json: commit=${commit:-ninguno} publicado=$fecha"
