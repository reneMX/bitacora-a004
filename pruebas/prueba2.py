import json, time, urllib.request
from playwright.sync_api import sync_playwright
from comun import APP, GAS, PIN, crear_codigo, configurar_equipo, entrar_vigilante

import os
AQUI = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(AQUI, "capturas") + os.sep
os.makedirs(SHOTS, exist_ok=True)

def dump():
    return json.loads(urllib.request.urlopen("http://localhost:8090/__dump").read())
def registros():
    return [f for f in dump()["hojas"]["Registros"][1:] if f]
def esperar(cond, seg=20, msg=""):
    t = time.time()
    while time.time() - t < seg:
        if cond(): return True
        time.sleep(0.3)
    raise AssertionError("Tiempo agotado: " + msg)

errores = []
def vigilar(page, n):
    page.on("pageerror", lambda e: errores.append(f"[{n}] {e}"))

with sync_playwright() as pw:
    nav = pw.chromium.launch()

    # ---------- 1. Equipo nuevo: sin URL ni código, debe avisar y pedir configuración ----------
    pc = nav.new_context(bypass_csp=True, viewport={"width": 1280, "height": 900})
    p = pc.new_page(); vigilar(p, "PC")
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")
    p.wait_for_function("document.querySelector('#estado-sync').textContent.includes('Sin conectar')")
    print("1) Pill sin URL:", p.inner_text("#estado-sync"))
    p.click("#btn-vigilante")
    p.wait_for_selector("#bloque-equipo:not([hidden])")
    print("   Sin PIN configurado -> pide configurar el equipo (no hay PIN de fábrica)")

    # ---------- 2. Código falso y luego código real ----------
    p.fill("#eq-codigo", "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF"); p.fill("#eq-url", GAS)
    p.fill("#eq-nombre", "Laptop"); p.fill("#eq-pin", PIN); p.fill("#eq-pin2", PIN)
    p.click("#form-equipo button[type=submit]")
    p.wait_for_function("document.querySelector('#msg-equipo').textContent.includes('no es válido')")
    print("2) Código falso:", p.inner_text("#msg-equipo"))
    p.fill("#eq-pin", "1111"); p.fill("#eq-pin2", "1111"); p.fill("#eq-codigo", crear_codigo("Laptop"))
    p.click("#form-equipo button[type=submit]")
    p.wait_for_function("document.querySelector('#msg-equipo').textContent.includes('obvio')")
    print("   PIN obvio rechazado:", p.inner_text("#msg-equipo"))
    p.fill("#eq-pin", PIN); p.fill("#eq-pin2", PIN)
    p.click("#form-equipo button[type=submit]")
    p.wait_for_selector("#p-vigilante:not([hidden])", timeout=15000)
    esperar(lambda: p.evaluate("document.querySelector('#vig-alerta').hidden"), msg="alerta desaparece")
    print("   Código real -> equipo configurado, alerta oculta")
    p.fill("#cfg-codigo", "1234-1234-1234-1234-1234-1234"); p.click("#btn-probar")
    p.wait_for_function("document.querySelector('#msg-config').textContent.includes('no autorizado')")
    print("   Probar conexión con código falso:", p.inner_text("#msg-config"))
    p.fill("#cfg-codigo", ""); p.click("#btn-probar")
    p.wait_for_function("document.querySelector('#msg-config').textContent.includes('Conexión correcta')")
    assert "La lista oficial tiene" in p.inner_text("#msg-config"), p.inner_text("#msg-config")
    print("   Probar conexión con el código guardado:", p.inner_text("#msg-config"))
    p.select_option("#cfg-vigilante", "480")
    p.click("#form-config button[type=submit]")
    p.wait_for_function("document.querySelector('#msg-config').textContent.includes('guardada')")

    # ---------- 3. Recargar en modo vigilante: NO pide PIN ----------
    p.reload(); p.wait_for_selector("#p-vigilante:not([hidden])", timeout=8000)
    print("3) Recarga en vigilante -> sigue en vigilante sin PIN")
    assert p.input_value("#cfg-nombre") == "Laptop" and p.input_value("#cfg-vigilante") == "480"
    p.fill("#cfg-nombre", "Laptop escribiendo")
    p.evaluate("window.__bitacora.sincronizar()"); time.sleep(1.5)
    assert p.input_value("#cfg-nombre") == "Laptop escribiendo", "el repintado borró lo escrito"
    print("   Lo que se escribe en el formulario no se borra al sincronizar")
    p.click("#btn-salir-vig")
    p.click("#btn-vigilante")
    p.wait_for_selector("#bloque-pin:not([hidden])")
    print("   Tras 'Salir', vuelve a pedir PIN")
    p.fill("#pin", PIN); p.click("#form-pin button[type=submit]"); p.wait_for_selector("#p-vigilante:not([hidden])")

    # ---------- 4. Recargar a mitad del registro de un alumno ----------
    p.click("#btn-salir-vig")
    p.fill("#entrada", "55-555-5555"); p.press("#entrada", "Enter")
    p.wait_for_selector("#p-alta:not([hidden])")
    p.reload(); p.wait_for_selector("#p-alta:not([hidden])", timeout=8000)
    assert p.input_value("#alta-matricula") == "55-555-5555"
    print("4) Recarga en el registro del alumno -> conserva pantalla y matrícula")
    p.click("#p-alta .js-inicio")

    # ---------- 5. Celular sin internet registra alumno nuevo ----------
    cel = nav.new_context(bypass_csp=True, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    c = cel.new_page(); vigilar(c, "CEL")
    c.goto(APP); c.wait_for_selector("#p-inicio:not([hidden])")
    configurar_equipo(c, "Celular René")
    esperar(lambda: c.evaluate("document.querySelector('#estado-sync').textContent").startswith("Al día"), msg="cel al día")
    c.wait_for_timeout(1000)

    cel.set_offline(True)
    c.fill("#entrada", "22-003-2222"); c.press("#entrada", "Enter")
    c.wait_for_selector("#p-alta:not([hidden])")
    c.fill("#alta-nombre", "Elena Prueba Offline"); c.fill("#alta-grupo", "ISW 2A"); c.check("#alta-aviso")
    c.click("#form-alta button[type=submit]")
    c.wait_for_selector("#p-persona:not([hidden])")
    c.click(".estacion:text-is('E12')"); c.click("#btn-entrada")
    c.wait_for_selector("#p-ok:not([hidden])")
    c.wait_for_function("document.querySelector('#estado-sync').textContent.includes('por subir')")
    print("5) Celular sin internet:", c.inner_text("#estado-sync"))
    antes = len(registros())
    cel.set_offline(False)
    esperar(lambda: len(registros()) >= antes + 2, msg="subida al volver internet")
    print("   Al volver el internet subió:", [f[1] + " " + f[3] + " desde " + f[7] for f in registros()[antes:]])

    time.sleep(31)
    p.evaluate("window.__bitacora.sincronizar()")
    esperar(lambda: any(d["nombre"] == "Elena Prueba Offline" for d in p.evaluate("window.__bitacora.calcularDentro()")), msg="laptop ve a Elena")
    p.wait_for_selector("#p-inicio:not([hidden])"); p.wait_for_timeout(500)
    print("   Laptop:", p.inner_text("#resumen-dentro"))

    # ---------- 6. Subida en segundo plano por el service worker ----------
    c.evaluate("window.__bitacora.pausar(true)")
    cel.set_offline(True)
    c.goto(APP); c.wait_for_selector("#p-inicio:not([hidden])")
    c.evaluate("window.__bitacora.pausar(true)")
    c.fill("#entrada", "22-003-2222"); c.press("#entrada", "Enter")
    c.wait_for_selector("#p-persona:not([hidden])")
    c.click("#btn-salida"); c.wait_for_selector("#p-ok:not([hidden])")
    antes = len(registros())
    cel.set_offline(False)
    c.evaluate("navigator.serviceWorker.controller.postMessage({tipo: 'subir'})")
    esperar(lambda: len(registros()) == antes + 1, msg="service worker sube")
    print("6) Service worker subió la salida por su cuenta (con el código del equipo).")

    print("\nErrores JS:", errores or "ninguno")
    nav.close()
