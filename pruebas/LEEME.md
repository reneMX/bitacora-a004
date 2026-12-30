# Pruebas automáticas de la bitácora

Estas pruebas no tocan tu hoja de Google ni Netlify. Usan un **simulador de Google Sheets** (`mock-gas.js`), que ejecuta el mismo `apps-script/Codigo.gs`. La página se sirve en local con las mismas cabeceras de seguridad que Netlify (`servidor_csp.py`).

## Requisitos (una vez)

- Python 3.10 o más reciente, y Node.js 18 o más reciente.
- Playwright para Python:
  ```
  pip install playwright
  python -m playwright install chromium
  ```

## Correr todo

Desde esta carpeta, en Linux o macOS (en Windows, usa WSL o Git Bash):

```
./correr_pruebas.sh
```

Si todo está bien, termina con **Todas las pruebas pasaron**. Cada serie deja su `.log` en esta carpeta, y las de seguridad también dejan `resultados_*.json`.

| Archivo | Qué prueba |
|---|---|
| `blanca_servidor.js` | Caja blanca del Apps Script: validación y limpieza con entradas de ataque, y resistencia a ReDoS |
| `prueba.py` | Sin internet, sincronización sin duplicados, QR de credencial, estatus de baja |
| `prueba2.py` | Configurar equipos con código, PIN, recarga en Modo vigilante, mapa, subida en segundo plano |
| `prueba3.py` | Lista pegada mal en la hoja, diagnóstico, matrículas inexistentes, rapidez sin internet |
| `prueba_seguridad.py` | Caja negra de la API, XSS, inyección SQL y de fórmulas, CSP, robo de cuenta, robo de información |
| `prueba_barras.py` | Código de barras del frente y QR: lector USB, cámara de PC (ZXing) y detector de Android; usa las imágenes de `medios/` |
| `prueba_version.py` | Versión visible con fecha de publicación, novedades, aviso de actualización, sin internet y `version.json` alterado |

## Análisis estático (opcional)

```
cd sast
npm init -y
npm install -D eslint@9 eslint-plugin-security eslint-plugin-no-unsanitized globals
mkdir -p src && cp ../../site/*.js src/ && cp ../../apps-script/Codigo.gs src/Codigo.js
npx eslint src
```

El resultado esperado es **0 errores**. Los avisos `detect-object-injection` son genéricos; están revisados en `SEGURIDAD.md`.
