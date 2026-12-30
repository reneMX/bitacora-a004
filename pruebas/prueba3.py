import json, time, urllib.request
from playwright.sync_api import sync_playwright
from comun import configurar_equipo, crear_codigo, api

APP = "http://localhost:8080/"
GAS = "http://localhost:8090/exec"

def post(path, data):
    req = urllib.request.Request("http://localhost:8090" + path, data=json.dumps(data).encode(), method="POST")
    urllib.request.urlopen(req).read()
def get(q):
    return json.loads(urllib.request.urlopen(GAS + "?" + q).read())

errores = []
with sync_playwright() as pw:
    nav = pw.chromium.launch()
    ctx = nav.new_context(bypass_csp=True, viewport={"width": 1280, "height": 900})
    p = ctx.new_page(); p.on("pageerror", lambda e: errores.append(str(e)))
    p.goto(APP); p.wait_for_selector("#p-inicio:not([hidden])")
    codigo = configurar_equipo(p, "Laptop")
    p.wait_for_function("document.querySelector('#estado-sync').textContent.startsWith('Al día')", timeout=15000)
    print("Equipo al día con la hoja Alumnos vacía (la respuesta queda en caché 30 s)")

    # a) Lista pegada desde la fila 1, sin encabezados (encima de ellos)
    post("/__raw", {"hoja": "Alumnos", "desde": 1, "filas": [
        ["18-003-0123", "Ana López Pérez", "ISW 3A", ""],
        ["19-003-0456", "Bruno Díaz Mora", "ISW 5B", ""]]})
    p.fill("#entrada", "18-003-0123"); p.press("#entrada", "Enter")
    p.wait_for_selector("#p-persona:not([hidden])", timeout=10000)
    print("a) Pegada en fila 1 ->", p.inner_text("#per-nombre"), "|", p.inner_text("#per-insignia"))
    assert "Ana" in p.inner_text("#per-nombre") and "lista oficial" in p.inner_text("#per-insignia")
    p.click("#btn-cancelar-persona")

    # b) Toda la línea en una sola celda, con encabezado también en una celda
    post("/__raw", {"hoja": "Alumnos", "desde": 1, "filas": [
        ["matricula,nombre,grupo,estatus"],
        ["20-003-0789,Carla Ruiz Soto,ISW 1A,"],
        ["21-003-1111;Diego Fernández;ISW 1B;baja"]]})
    p.fill("#entrada", "20 003 0789"); p.press("#entrada", "Enter")
    p.wait_for_selector("#p-persona:not([hidden])", timeout=10000)
    print("b) Línea en una celda ->", p.inner_text("#per-nombre"), "|", p.inner_text("#per-datos"))
    assert "Carla" in p.inner_text("#per-nombre")
    p.click("#btn-cancelar-persona")
    p.fill("#entrada", "21-003-1111"); p.press("#entrada", "Enter")
    p.wait_for_function("document.querySelector('#msg-inicio').textContent.includes('baja')", timeout=10000)
    print("   Estatus 'baja' en celda con ';' -> bloqueado")

    # c) Diagnóstico
    d = api({"accion": "diagnostico", "codigo": codigo})
    print("c) Diagnóstico (sin datos personales):", d["alumnos_en_lista"], "alumnos |", [h["nombre"] for h in d["hojas"]], "| campos:", sorted(d.keys()))
    assert "primeras_matriculas" not in d

    # d) Matrícula que no existe en ningún lado -> registro nuevo (sin trabarse)
    p.fill("#entrada", "99-999-9999"); p.press("#entrada", "Enter")
    p.wait_for_selector("#p-alta:not([hidden])", timeout=10000)
    print("d) Matrícula inexistente -> formulario de alumno nuevo")
    p.click("#p-alta .js-inicio")

    # e) Sin internet y matrícula desconocida: no espera a la red, va directo al registro
    ctx.set_offline(True)
    t = time.time()
    p.fill("#entrada", "88-888-8888"); p.press("#entrada", "Enter")
    p.wait_for_selector("#p-alta:not([hidden])", timeout=10000)
    print(f"e) Sin internet -> registro nuevo en {time.time() - t:.1f} s")
    ctx.set_offline(False)

    print("Errores JS:", errores or "ninguno")
    nav.close()
