// Service worker: guarda la app en el dispositivo para que abra sin internet.
// Cambia VERSION cada vez que subas cambios, para que todos los equipos se actualicen.
const VERSION = "bitacora-v11";
self.window = self; // por si config.js usa "window." (versión anterior)
importScripts("config.js", "db.js", "sync-core.js");
const ARCHIVOS = [
  "./", "index.html", "tema.js", "css/app.css", "fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2", "app.js", "db.js", "sync-core.js", "config.js",
  "vendor/jsQR.js", "vendor/zxing.min.js", "novedades.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Responde primero con lo guardado (funciona sin internet) y actualiza en segundo plano.
// Las llamadas a Google Sheets (otro dominio) no pasan por aquí.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  // version.json (qué se publicó y cuándo): primero la red, para ver siempre lo último.
  if (new URL(req.url).pathname.endsWith("/version.json")) {
    e.respondWith(
      caches.open(VERSION).then((cache) =>
        fetch(req, { cache: "no-store" })
          .then((resp) => { if (resp && resp.ok) cache.put("version.json", resp.clone()); return resp; })
          .catch(() => cache.match("version.json"))
      )
    );
    return;
  }
  const clave = req.mode === "navigate" ? "index.html" : req;
  e.respondWith(
    caches.open(VERSION).then((cache) =>
      cache.match(clave, { ignoreSearch: true }).then((guardado) => {
        const red = fetch(req)
          .then((resp) => {
            if (resp && resp.ok) cache.put(clave, resp.clone());
            return resp;
          })
          .catch(() => guardado);
        return guardado || red;
      })
    )
  );
});

// Subida en segundo plano: el navegador la dispara cuando vuelve el internet,
// aunque la app esté cerrada (Chrome y Edge). Si falla, el navegador reintenta después.
self.addEventListener("sync", (e) => {
  if (e.tag !== "subir-registros") return;
  e.waitUntil(
    self.SyncCore.subirPendientes().then(async (r) => {
      const ventanas = await self.clients.matchAll({ includeUncontrolled: true });
      ventanas.forEach((c) => c.postMessage({ tipo: "sincronizado", enviados: r.enviados || 0 }));
    })
  );
});

// Permite pedir una subida desde la página (también sirve para pruebas).
self.addEventListener("message", (e) => {
  if (e.data && e.data.tipo === "subir") {
    e.waitUntil(self.SyncCore.subirPendientes().then((r) => {
      if (e.source) e.source.postMessage({ tipo: "sincronizado", enviados: r.enviados || 0 });
    }).catch(() => {}));
  }
});
