import json, urllib.request

APP = "http://localhost:8080/"
GAS = "http://localhost:8090/exec"
PIN = "2468"


def crear_codigo(nombre="Equipo de prueba"):
    return json.loads(urllib.request.urlopen("http://localhost:8090/__equipo?nombre=" + urllib.request.quote(nombre)).read())["codigo"]


def api(cuerpo):
    req = urllib.request.Request(GAS, data=json.dumps(cuerpo).encode(), method="POST")
    return json.loads(urllib.request.urlopen(req).read())


def api_crudo(texto):
    req = urllib.request.Request(GAS, data=texto.encode() if isinstance(texto, str) else texto, method="POST")
    return json.loads(urllib.request.urlopen(req).read())


def configurar_equipo(page, nombre, pin=PIN, codigo=None):
    """Da de alta el equipo como lo haría el responsable: código + nombre + PIN."""
    codigo = codigo or crear_codigo(nombre)
    page.click("#btn-vigilante")
    page.wait_for_selector("#bloque-equipo:not([hidden])")
    page.fill("#eq-codigo", codigo)
    if page.is_visible("#eq-url"):
        page.fill("#eq-url", GAS)
    page.fill("#eq-nombre", nombre)
    page.fill("#eq-pin", pin)
    page.fill("#eq-pin2", pin)
    page.click("#form-equipo button[type=submit]")
    try:
        page.wait_for_selector("#p-vigilante:not([hidden])", timeout=15000)
    except Exception:
        raise RuntimeError("No se pudo configurar el equipo: " + page.inner_text("#msg-equipo"))
    page.click("#btn-salir-vig")
    page.wait_for_selector("#p-inicio:not([hidden])")
    return codigo


def entrar_vigilante(page, pin=PIN):
    page.click("#btn-vigilante")
    if page.is_visible("#p-pin") and page.is_visible("#bloque-pin"):
        page.fill("#pin", pin)
        page.click("#form-pin button[type=submit]")
    page.wait_for_selector("#p-vigilante:not([hidden])")


def escanear(page, texto, demora=4):
    """Simula un lector USB: teclea muy rápido y termina con Enter."""
    page.focus("#entrada")
    page.keyboard.type(texto, delay=demora)
    page.keyboard.press("Enter")


def teclear(page, texto):
    """Simula a una persona escribiendo la matrícula."""
    page.fill("#entrada", texto)
    page.press("#entrada", "Enter")
