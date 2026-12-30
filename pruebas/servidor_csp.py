# Sirve la carpeta de prueba aplicando las cabeceras de site/_headers (igual que Netlify),
# con connect-src ampliado al simulador local de Apps Script.
import http.server, os, sys, functools

RAIZ = sys.argv[1]
PUERTO = int(sys.argv[2]) if len(sys.argv) > 2 else 8080

def leer_headers(ruta):
    reglas, actual = [], None
    for linea in open(ruta, encoding="utf-8"):
        if not linea.strip():
            continue
        if not linea.startswith(" "):
            actual = (linea.strip(), {})
            reglas.append(actual)
        else:
            k, v = linea.strip().split(":", 1)
            actual[1][k.strip()] = v.strip()
    return reglas

REGLAS = leer_headers(os.path.join(RAIZ, "_headers"))

class Manejador(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        ruta = self.path.split("?")[0]
        for patron, cabeceras in REGLAS:
            if patron == "/*" or patron == ruta:
                for k, v in cabeceras.items():
                    if k == "Strict-Transport-Security":
                        continue
                    if k == "Content-Security-Policy":
                        v = v.replace("connect-src 'self'", "connect-src 'self' http://localhost:8090")
                    self.send_header(k, v)
        super().end_headers()

    def log_message(self, *a):
        pass

http.server.ThreadingHTTPServer(("", PUERTO), functools.partial(Manejador, directory=RAIZ)).serve_forever()
