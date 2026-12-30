"""Código de barras del frente de la credencial (trae la matrícula) y QR, por lector USB y por cámara.
La cámara se simula con imágenes de prueba (carpeta medios/). Corre con la CSP activa."""
import json, os, time, urllib.request
from playwright.sync_api import sync_playwright
from comun import APP, PIN, configurar_equipo, escanear, teclear

AQUI = os.path.dirname(os.path.abspath(__file__))
MEDIOS = os.path.join(AQUI, "medios")
R = []
def caso(nombre, ok, detalle=""):
    R.append({"grupo": "Código de barras y QR", "nombre": nombre, "ok": bool(ok), "detalle": str(detalle)[:160]})
    print(("OK   " if ok else "FALLA") + f" {nombre} :: {str(detalle)[:120]}")

def seed():
    filas = [["18-003-0123", "Ana López Pérez", "ISW 3A", ""], ["19-003-0456", "Bruno Díaz Mora", "ISW 5B", ""]]
    urllib.request.urlopen(urllib.request.Request("http://localhost:8090/__seed", data=json.dumps(filas).encode(), method="POST")).read()

def inicio(p):
    p.evaluate("sessionStorage.clear()"); p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")

def nombre_en_pantalla(p):
    return p.inner_text("#per-nombre") if p.is_visible("#p-persona") else ""

seed()
with sync_playwright() as pw:
    # ---------- Lector USB ----------
    nav = pw.chromium.launch()
    ctx = nav.new_context(viewport={"width": 1280, "height": 900})   # CSP activa
    p = ctx.new_page()
    errores = []; p.on("pageerror", lambda e: errores.append(str(e)))
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")
    configurar_equipo(p, "Puerta PC")
    p.evaluate("window.__bitacora.sincronizar()"); time.sleep(2)

    for etiqueta, texto, esperado in [
        ("con guiones (18-003-0123)", "18-003-0123", "Ana López Pérez"),
        ("sin guiones (180030123)", "180030123", "Ana López Pérez"),
        ("Code 39 con asteriscos (*19-003-0456*)", "*19-003-0456*", "Bruno Díaz Mora"),
    ]:
        inicio(p); escanear(p, texto); time.sleep(0.8)
        caso(f"Lector USB, código de barras {etiqueta}", esperado in nombre_en_pantalla(p), nombre_en_pantalla(p) or p.inner_text("#msg-inicio"))
    inicio(p); escanear(p, "<script>x</script>"); time.sleep(0.6)
    caso("Lector USB, código de barras malicioso: rechazado", not p.is_visible("#p-persona") and p.evaluate("window.__xss || null") is None,
         p.inner_text("#msg-inicio") or "rechazado")
    inicio(p); escanear(p, "https://registroescolar.uacm.edu.mx/x?datos=OtroQR456789"); time.sleep(0.6)
    caso("Lector USB, el QR sigue funcionando (pide vincular)", p.is_visible("#p-vincular"), "pantalla de vinculación")
    ctx.close()

    # Con PERMITIR_MATRICULA_TECLEADA=false: el código de barras sí, tecleado no
    copia = os.environ.get("BITACORA_COPIA", "/tmp/bitacora-prueba")
    base_cfg = open(os.path.join(copia, "config.js"), encoding="utf-8").read()
    def contexto(cambios):
        txt = base_cfg
        for a, b in cambios: txt = txt.replace(a, b)
        c = nav.new_context(viewport={"width": 1280, "height": 900})
        c.route("**/config.js", lambda ruta: ruta.fulfill(status=200, content_type="application/javascript", body=txt))
        return c
    c2 = contexto([("PERMITIR_MATRICULA_TECLEADA: true", "PERMITIR_MATRICULA_TECLEADA: false")])
    q = c2.new_page(); q.goto(APP); q.wait_for_selector("#p-inicio:not([hidden])")
    configurar_equipo(q, "Puerta PC sin teclear"); q.evaluate("window.__bitacora.sincronizar()"); time.sleep(2)
    inicio(q); teclear(q, "18-003-0123"); time.sleep(0.6)
    caso("Matrícula tecleada a mano con PERMITIR_MATRICULA_TECLEADA=false: rechazada", not q.is_visible("#p-persona"), q.inner_text("#msg-inicio"))
    inicio(q); escanear(q, "18-003-0123"); time.sleep(0.8)
    caso("Código de barras con PERMITIR_MATRICULA_TECLEADA=false: aceptado", "Ana" in nombre_en_pantalla(q), nombre_en_pantalla(q) or q.inner_text("#msg-inicio"))
    c2.close()
    c3 = contexto([("PERMITIR_MATRICULA_TECLEADA: true", "PERMITIR_MATRICULA_TECLEADA: false"), ("PERMITIR_CODIGO_BARRAS: true", "PERMITIR_CODIGO_BARRAS: false")])
    q = c3.new_page(); q.goto(APP); q.wait_for_selector("#p-inicio:not([hidden])")
    configurar_equipo(q, "Puerta PC sin barras"); q.evaluate("window.__bitacora.sincronizar()"); time.sleep(2)
    inicio(q); escanear(q, "18-003-0123"); time.sleep(0.6)
    caso("Código de barras con PERMITIR_CODIGO_BARRAS=false: rechazado", not q.is_visible("#p-persona"), q.inner_text("#msg-inicio"))
    c3.close()

    # Detector nativo de Android (BarcodeDetector), simulado: la app debe usarlo y no cargar ZXing
    c4 = nav.new_context(viewport={"width": 390, "height": 844}, permissions=["camera"])
    c4.add_init_script("""
      window.BarcodeDetector = class {
        static async getSupportedFormats() { return ['qr_code', 'code_128', 'code_39', 'ean_13']; }
        constructor(o) { window.__formatos = o.formats; }
        async detect() { return [{ rawValue: '18-003-0123', format: 'code_128' }]; }
      };
      navigator.mediaDevices.getUserMedia = async () => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; c.getContext('2d').fillRect(0, 0, 64, 48); return c.captureStream(5); };
    """)
    q = c4.new_page(); q.goto(APP); q.wait_for_selector("#p-inicio:not([hidden])")
    configurar_equipo(q, "Celular Android"); q.evaluate("window.__bitacora.sincronizar()"); time.sleep(2)
    inicio(q); q.click("#btn-camara"); q.wait_for_selector("#p-persona:not([hidden])", timeout=8000)
    caso("Android (BarcodeDetector): lee el código de barras con la cámara", "Ana" in nombre_en_pantalla(q),
         f"{nombre_en_pantalla(q)}; formatos pedidos={q.evaluate('window.__formatos')}; ZXing cargado={q.evaluate('!!window.ZXing')}")
    caso("Android: no carga ZXing (usa el detector del navegador)", not q.evaluate("!!window.ZXing"), "")
    c4.close()
    nav.close()

    # ---------- Cámara de PC (sin BarcodeDetector): jsQR + ZXing ----------
    # La "cámara" entrega cuadros con la foto de prueba de la credencial (medios/*.png).
    import base64
    def camara_con(png):
        datos = base64.b64encode(open(os.path.join(MEDIOS, png), "rb").read()).decode()
        return """
          navigator.mediaDevices.getUserMedia = () => new Promise((ok) => {
            const c = document.createElement('canvas'); c.width = 640; c.height = 480;
            const g = c.getContext('2d'); const img = new Image();
            img.onload = () => {
              const pintar = () => {
                g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 480);
                const e = Math.min(560 / img.width, 400 / img.height, 1.6);
                g.drawImage(img, (640 - img.width * e) / 2, (480 - img.height * e) / 2, img.width * e, img.height * e);
              };
              pintar(); setInterval(pintar, 100); ok(c.captureStream(10));
            };
            img.src = 'data:image/png;base64,""" + datos + """';
          });"""
    nav = pw.chromium.launch()
    for png, esperado, etiqueta in [("barras-code128.png", "Ana López Pérez", "Code 128"),
                                    ("barras-code39.png", "Bruno Díaz Mora", "Code 39"),
                                    ("qr-credencial.png", None, "QR")]:
        c = nav.new_context(viewport={"width": 1280, "height": 900}, permissions=["camera"])
        c.add_init_script(camara_con(png))
        q = c.new_page(); errores_cam = []; q.on("pageerror", lambda e: errores_cam.append(str(e)))
        q.goto(APP); q.wait_for_selector("#p-inicio:not([hidden])")
        tiene_nativo = q.evaluate("'BarcodeDetector' in window")
        configurar_equipo(q, "PC camara " + etiqueta.replace(" ", "")); q.evaluate("window.__bitacora.sincronizar()"); time.sleep(2)
        inicio(q); t0 = time.time(); q.click("#btn-camara")
        try:
            q.wait_for_selector("#p-persona:not([hidden]), #p-vincular:not([hidden])", timeout=12000)
        except Exception:
            pass
        seg = f"{time.time() - t0:.1f} s"
        if esperado:
            caso(f"Cámara de PC (ZXing): lee el código de barras {etiqueta}", esperado in nombre_en_pantalla(q),
                 f"{nombre_en_pantalla(q) or 'no leyó'} en {seg}; BarcodeDetector={tiene_nativo}; errores={errores_cam}")
        else:
            caso("Cámara de PC (jsQR): el QR de la credencial sigue funcionando", q.is_visible("#p-vincular"), f"pide vincular, en {seg}; errores={errores_cam}")
        c.close()
    nav.close()

json.dump(R, open(os.path.join(AQUI, "resultados_barras.json"), "w"), ensure_ascii=False, indent=1)
print(f"\n{sum(x['ok'] for x in R)}/{len(R)} pruebas correctas")
