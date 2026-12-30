import json, time, urllib.request
from playwright.sync_api import sync_playwright
from comun import configurar_equipo, entrar_vigilante, escanear

APP = "http://localhost:8080/"
GAS = "http://localhost:8090/exec"
import os
AQUI = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(AQUI, "capturas") + os.sep
os.makedirs(SHOTS, exist_ok=True)
QR = "https://registroescolar.uacm.edu.mx/app/inicio/index/consultarInformacion?datos=Zx9PruebaFalsa0Credencial1+Qw3rtyUiop0Asd/U="
# El mismo QR leído por un lector USB con distribución de teclado distinta (símbolos alterados)
QR_MANGLED = "httpsÑ--registroescolar.uacm.edu.mx-app-inicio-index-consultarInformacion_datos¿Zx9PruebaFalsa0Credencial1]Qw3rtyUiop0Asd-U¿"

def post(path, data):
    req = urllib.request.Request("http://localhost:8090" + path, data=json.dumps(data).encode(), method="POST")
    urllib.request.urlopen(req).read()

def dump():
    return json.loads(urllib.request.urlopen("http://localhost:8090/__dump").read())

def registros():
    return [f for f in dump()["hojas"]["Registros"][1:] if f]

post("/__seed", [["18-003-0123", "Ana López Pérez", "ISW 3A", "validado"],
                 ["19-003-0456", "Bruno Díaz Mora", "ISW 5B", ""],
                 ["20-003-0789", "Carla Ruiz Soto", "ISW 1A", "baja"]])

errores = []
def vigilar(page, nombre):
    page.on("console", lambda m: errores.append(f"[{nombre}] {m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errores.append(f"[{nombre}] pageerror: {e}"))

def esperar(cond, seg=15, msg=""):
    t = time.time()
    while time.time() - t < seg:
        if cond(): return True
        time.sleep(0.3)
    raise AssertionError("Tiempo agotado: " + msg)

def configurar(page, nombre):
    configurar_equipo(page, nombre)

def escribir(page, texto):
    page.fill("#entrada", texto); page.press("#entrada", "Enter")

with sync_playwright() as pw:
    nav = pw.chromium.launch()
    # ---------------- PC de la puerta ----------------
    pc = nav.new_context(bypass_csp=True, viewport={"width": 1280, "height": 900})
    p = pc.new_page(); vigilar(p, "PC")
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")
    p.screenshot(path=SHOTS + "01_inicio_primer_uso.png")

    # SHA-256 de respaldo igual al nativo
    iguales = p.evaluate("""async () => { const t=['', 'abc', 'Zx9PruebaFalsa0Credencial1Qw3rtyUiop0AsdU', 'ñandú'.repeat(40)];
      const r=[]; for (const x of t) r.push((await window.__bitacora.sha256(x)) === window.__sha256js(x)); return r; }""")
    assert all(iguales), iguales
    print("sha256 respaldo OK")

    # interpretar: QR limpio y QR alterado por teclado dan el mismo código
    a = p.evaluate(f"window.__bitacora.interpretar({json.dumps(QR)})")
    b = p.evaluate(f"window.__bitacora.interpretar({json.dumps(QR_MANGLED)})")
    m = p.evaluate("window.__bitacora.interpretar(' 18-003-0123 ')")
    assert a["tipo"] == "qr" and a["token"] == b["token"], (a, b)
    assert m == {"tipo": "matricula", "clave": "180030123", "texto": "18-003-0123"}, m
    print("interpretar OK:", a["token"])

    configurar(p, "Puerta PC")
    esperar(lambda: p.evaluate("document.querySelector('#estado-sync').textContent").startswith("Al día"), msg="primer pull")
    print("pill:", p.inner_text("#estado-sync"))

    # 1) Ana entra con matrícula tecleada
    escribir(p, "18-003-0123")
    p.wait_for_selector("#p-persona:not([hidden])")
    assert "Ana" in p.inner_text("#per-nombre") and "lista oficial" in p.inner_text("#per-insignia")
    p.click(".estacion:text('E07')")
    p.screenshot(path=SHOTS + "02_persona_elegir_pc.png")
    p.click("#btn-entrada")
    p.wait_for_selector("#p-ok:not([hidden])")
    p.screenshot(path=SHOTS + "03_confirmacion.png")
    esperar(lambda: len(registros()) == 1, msg="entrada Ana en Sheets")
    print("Ana entrada en Sheets:", registros()[0][:6])

    # 2) Bruno pasa su credencial (lector USB con símbolos alterados) por primera vez
    p.wait_for_selector("#p-inicio:not([hidden])", timeout=10000)
    escanear(p, QR_MANGLED)
    p.wait_for_selector("#p-vincular:not([hidden])")
    p.screenshot(path=SHOTS + "04_vincular_credencial.png")
    p.fill("#vin-matricula", "19-003-0456"); p.click("#form-vincular button[type=submit]")
    p.wait_for_selector("#p-persona:not([hidden])")
    # E07 debe aparecer ocupada por Ana
    assert p.get_attribute(".estacion:text('E07')", "disabled") is not None
    p.click(".estacion:text('E03')"); p.click("#btn-entrada")
    p.wait_for_selector("#p-ok:not([hidden])")

    # 3) Bruno vuelve a pasar la credencial (QR limpio, desde cámara): lo reconoce y ofrece salida
    p.evaluate("document.querySelectorAll('.pantalla').forEach(x=>x.hidden=x.id!=='p-inicio')")
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")
    escanear(p, QR)
    p.wait_for_selector("#p-persona:not([hidden])")
    estado = p.inner_text("#per-estado")
    assert "Dentro" in estado and "E03" in estado, estado
    p.click("#btn-salida"); p.wait_for_selector("#p-ok:not([hidden])")
    print("Bruno reconocido por QR:", estado)

    # 4) Carla está dada de baja: no entra
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")
    esperar(lambda: p.evaluate("document.querySelector('#estado-sync').textContent").startswith("Al día"), msg="sync antes de baja")
    escribir(p, "20-003-0789")
    p.wait_for_function("document.querySelector('#msg-inicio').textContent.includes('baja')")
    print("Carla (baja) bloqueada")

    # ---------------- Sin internet ----------------
    pc.set_offline(True)
    p.reload(); p.wait_for_selector("#p-inicio:not([hidden])")
    print("Recarga sin internet OK (service worker)")
    escribir(p, "21-003-1111")
    p.wait_for_selector("#p-alta:not([hidden])")
    p.fill("#alta-nombre", "Diego Fernández"); p.fill("#alta-grupo", "ISW 1B"); p.check("#alta-aviso")
    p.screenshot(path=SHOTS + "05_alta_sin_internet.png")
    p.click("#form-alta button[type=submit]")
    p.wait_for_selector("#p-persona:not([hidden])")
    assert "Pendiente" in p.inner_text("#per-insignia")
    p.click(".estacion:text('E10')"); p.click("#btn-entrada")
    p.wait_for_selector("#p-ok:not([hidden])")
    p.wait_for_function("document.querySelector('#estado-sync').textContent.includes('por subir')")
    pill_off = p.inner_text("#estado-sync")
    p.screenshot(path=SHOTS + "06_confirmacion_sin_internet.png")
    antes = len(registros())
    print("Sin internet:", pill_off, "| filas en Sheets:", antes)

    pc.set_offline(False)
    esperar(lambda: len(registros()) == antes + 2, msg="subida al volver internet")
    hojas = dump()["hojas"]
    print("Al volver internet, filas:", len(registros()), "| Altas:", [f[:3] for f in hojas["Altas"][1:] if f])
    p.wait_for_function("document.querySelector('#estado-sync').textContent.startsWith('Al día')", timeout=15000)

    # ---------------- Celular del vigilante ----------------
    cel = nav.new_context(bypass_csp=True, viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    c = cel.new_page(); vigilar(c, "CEL")
    c.goto(APP); c.wait_for_selector("#p-inicio:not([hidden])")
    configurar(c, "Celular vigilante")
    esperar(lambda: c.evaluate("document.querySelector('#estado-sync').textContent").startswith("Al día"), msg="pull celular")
    c.screenshot(path=SHOTS + "07_celular_inicio.png", full_page=True)
    # Bruno pasa su credencial en el celular: el vínculo ya bajó de Sheets
    escanear(c, QR)
    c.wait_for_selector("#p-persona:not([hidden])")
    assert "Bruno" in c.inner_text("#per-nombre"), c.inner_text("#per-nombre")
    print("Celular reconoce credencial vinculada en la PC")
    c.click("#btn-cancelar-persona")
    c.click("#btn-vigilante"); c.fill("#pin", "2468"); c.click("#form-pin button[type=submit]")
    c.wait_for_selector("#p-vigilante:not([hidden])")
    nombres = c.inner_text("#vig-dentro")
    assert "Ana" in nombres and "Diego" in nombres and "Bruno" not in nombres, nombres
    c.screenshot(path=SHOTS + "08_celular_vigilante.png", full_page=True)
    print("Celular ve dentro:", c.inner_text("#vig-cuantos"))
    # El vigilante registra la salida de Ana desde el celular
    c.click(".fila-dentro:has-text('Ana') button")
    esperar(lambda: any(f[1] == "salida" and "Ana" in f[3] and f[7] == "Celular vigilante" for f in registros()), msg="salida Ana desde celular")

    # La PC se entera tras sincronizar
    time.sleep(31)  # caché del Apps Script (30 s)
    p.evaluate("window.__bitacora.sincronizar()")
    esperar(lambda: [d["nombre"] for d in p.evaluate("window.__bitacora.calcularDentro()")] == ["Diego Fernández"], seg=20, msg="PC ve salida de Ana")
    print("PC ve dentro:", [d["nombre"] for d in p.evaluate("window.__bitacora.calcularDentro()")])

    # ---------------- Cierre y exportación en la PC ----------------
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")
    p.click("#btn-vigilante"); p.fill("#pin", "2468"); p.click("#form-pin button[type=submit]")
    p.wait_for_selector("#p-vigilante:not([hidden])")
    p.screenshot(path=SHOTS + "09_pc_vigilante.png", full_page=True)
    p.once("dialog", lambda d: d.accept())
    p.click("#btn-cierre")
    p.wait_for_function("document.querySelector('#vig-cuantos').textContent === '0'")
    with p.expect_download() as dl:
        p.click("#btn-exportar")
    ruta = SHOTS + "export.csv"; dl.value.save_as(ruta)
    print("CSV:", open(ruta, encoding="utf-8-sig").read().splitlines()[0], "| líneas:", len(open(ruta, encoding="utf-8-sig").read().splitlines()))
    esperar(lambda: any(f[1] == "cierre" for f in registros()), msg="cierre en Sheets")

    # PIN incorrecto
    p.click("#btn-salir-vig"); p.click("#btn-vigilante"); p.fill("#pin", "1111"); p.click("#form-pin button[type=submit]")
    p.wait_for_function("document.querySelector('#msg-pin').textContent.includes('incorrecto')")

    # Reenvío idempotente: forzar que todo se marque pendiente y reenviar no duplica
    n = len(registros())
    p.evaluate("""async () => { const r = await DB.all('registros'); await DB.putMany('registros', r.map(x => ({...x, sync: 0}))); await window.__bitacora.sincronizar(); }""")
    time.sleep(2)
    assert len(registros()) == n, (len(registros()), n)
    print("Reenvío sin duplicados OK, filas:", n)

    print("\nRegistros en Sheets:")
    for f in registros(): print("  ", f[1], "|", f[2], "|", f[3], "|", f[4], "|", f[7], "|", f[8])
    print("Vinculos:", [f[1] for f in dump()["hojas"]["Vinculos"][1:] if f])
    print("\nErrores de consola:", errores or "ninguno")
    nav.close()
