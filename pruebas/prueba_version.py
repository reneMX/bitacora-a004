"""Versión visible, novedades y aviso de actualización. Corre con la CSP activa."""
import json, os, re, time
from playwright.sync_api import sync_playwright
from comun import APP

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(AQUI)
R = []
def caso(nombre, ok, detalle=""):
    R.append({"grupo": "Versión y novedades", "nombre": nombre, "ok": bool(ok), "detalle": str(detalle)[:160]})
    print(("OK   " if ok else "FALLA") + f" {nombre} :: {str(detalle)[:120]}")

# Las tres marcas de versión deben coincidir
app = open(os.path.join(RAIZ, "site/app.js"), encoding="utf-8").read()
sw = open(os.path.join(RAIZ, "site/sw.js"), encoding="utf-8").read()
nov = open(os.path.join(RAIZ, "site/novedades.js"), encoding="utf-8").read()
v_app = re.search(r'const VERSION_APP = "(\d+)"', app).group(1)
v_sw = re.search(r'const VERSION = "bitacora-v(\d+)"', sw).group(1)
v_nov = re.search(r'version: "(\d+)"', nov).group(1)
caso("La versión coincide en app.js, sw.js y novedades.js", v_app == v_sw == v_nov, f"app={v_app} sw={v_sw} novedades={v_nov}")

with sync_playwright() as pw:
    nav = pw.chromium.launch()
    ctx = nav.new_context(viewport={"width": 1280, "height": 900})
    p = ctx.new_page()
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])"); time.sleep(0.8)
    pie = p.inner_text("#btn-version")
    caso("El pie de página muestra la versión y cuándo se publicó", f"Versión {v_app}" in pie and "publicada" in pie, pie.replace("\n", " "))
    p.click("#btn-version"); p.wait_for_selector("#dlg-novedades[open]")
    texto = p.inner_text("#nov-publicada")
    secciones = p.locator("#nov-lista section").count()
    caso("Al tocarla se abren las novedades con el cambio de GitHub", "cambio 0123456" in texto and secciones >= 3, f"{texto} · {secciones} versiones")
    p.click("#btn-cerrar-novedades"); time.sleep(0.2)
    caso("La ventana de novedades se cierra", not p.evaluate("document.getElementById('dlg-novedades').open"), "")

    # Aviso de actualización: el equipo tenía abierta una versión anterior
    p.evaluate("localStorage.setItem('bitacora.versionVista', '1')")
    p.reload(); p.wait_for_selector("#p-inicio:not([hidden])"); time.sleep(0.5)
    caso("Al actualizarse, avisa a qué versión cambió", p.is_visible("#aviso-version") and f"versión {v_app}" in p.inner_text("#aviso-version"),
         p.inner_text("#aviso-version") if p.is_visible("#aviso-version") else "sin aviso")
    p.click("#btn-aviso-novedades"); time.sleep(0.3)
    caso("Desde el aviso se abren las novedades", p.evaluate("document.getElementById('dlg-novedades').open") and not p.is_visible("#aviso-version"), "")
    p.click("#btn-cerrar-novedades")
    p.reload(); p.wait_for_selector("#p-inicio:not([hidden])"); time.sleep(0.4)
    caso("El aviso sale solo una vez", not p.is_visible("#aviso-version"), "")

    # Sin internet: la fecha de publicación sale de la copia guardada
    time.sleep(1)
    ctx.set_offline(True)
    p.reload(); p.wait_for_selector("#p-inicio:not([hidden])"); time.sleep(0.8)
    caso("Sin internet sigue mostrando versión y fecha", "publicada" in p.inner_text("#btn-version"), p.inner_text("#btn-version").replace("\n", " "))
    ctx.set_offline(False)
    ctx.close()

    # version.json alterado: no se muestra ni se ejecuta nada raro
    c2 = nav.new_context(viewport={"width": 1280, "height": 900})
    c2.route("**/version.json", lambda r: r.fulfill(status=200, content_type="application/json",
             body=json.dumps({"commit": '<img src=x onerror="window.__xss=1">', "publicado": "<b>mañana</b>"})))
    q = c2.new_page(); q.goto(APP); q.wait_for_selector("#p-inicio:not([hidden])"); time.sleep(0.6)
    q.click("#btn-version"); q.wait_for_selector("#dlg-novedades[open]")
    caso("version.json alterado: se ignora sin ejecutar nada", q.evaluate("window.__xss || null") is None and "publicada" not in q.inner_text("#btn-version")
         and "cambio" not in q.inner_text("#nov-publicada"), q.inner_text("#nov-publicada"))
    c2.close()
    nav.close()

json.dump(R, open(os.path.join(AQUI, "resultados_version.json"), "w"), ensure_ascii=False, indent=1)
print(f"\n{sum(x['ok'] for x in R)}/{len(R)} pruebas correctas")
